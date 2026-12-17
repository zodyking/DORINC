// In-process IMAP inbox sync for the worker container (no TS subprocess).
import { ImapFlow } from 'imapflow'
import { simpleParser } from 'mailparser'
import nodemailer from 'nodemailer'
import { ensureEmailInboxSchema } from '../../lib/ensure-email-inbox-schema.mjs'
import { loadImapConfig, loadSmtpConfig } from './app-config.mjs'
import { loadImapFilters } from './imap-filters.mjs'
import {
  buildReplyThreadHeaders,
  extractEmailAddresses,
  generateInternetMessageId,
  messageIdDomain,
  normalizeEmailAddress,
} from './email-thread.mjs'
import { buildCustomerAutoResponderEmail } from '../../mail/templates/system.mjs'
import { loadActiveEmailTemplateContent } from '../../mail/email-template-override.mjs'
import { embedInlineLogoInHtml } from '../../mail/inline-logo.mjs'
import { persistInboundAttachments, repairInboundEmailMedia } from './imap-attachments.mjs'
import { normalizeInboundBody } from '../../../shared/email-css-artifact.mjs'
import {
  stripQuotedEmailHtml,
  stripQuotedPlainEmailText,
} from '../../../shared/email-quote-stripping.mjs'
import { suppressesInboundEmail } from './email-ingest-suppression.mjs'
import { notifyCustomerEmailReceivedStaff } from './customer-email-staff-notify.mjs'
import { drainMailQueue } from '../handlers/mail-drain.mjs'
import {
  STAPLES_PRINTME_IMAP_POLL_MS,
  isPrintMeSender,
} from '../../../shared/staples-printme.mjs'
import { matchStaplesPrintMeReply } from './staples-printme-match.mjs'
import {
  deleteImapUids,
  shouldDeleteUnmatchedPrintMeReply,
} from './staples-printme-imap-delete.mjs'
import { ensureStaplesPrintJobsSchema } from '../../lib/ensure-staples-print-jobs-schema.mjs'

const DEFAULT_SYNC_INTERVAL_MS = 15_000

/** @param {import('pg').Pool} pool */
async function hasAwaitingStaplesPrintJobs(pool) {
  try {
    await ensureStaplesPrintJobsSchema(pool)
    const { rows } = await pool.query(
      `SELECT 1
       FROM staples_print_jobs
       WHERE dismissed_at IS NULL
         AND status IN ('queued', 'emailed', 'awaiting_reply')
       LIMIT 1`,
    )
    return Boolean(rows[0])
  }
  catch {
    return false
  }
}

/**
 * Re-read recent PrintMe confirmations (subject/body correlation) for open jobs.
 * @param {import('pg').Pool} pool
 * @param {import('imapflow').ImapFlow} client
 */
async function rescanRecentPrintMeReplies(pool, client) {
  const out = { matched: 0, deleted: 0, errors: 0 }
  try {
    const since = new Date(Date.now() - 3 * 24 * 60 * 60 * 1000)
    /** @type {number[]} */
    let uids = []
    try {
      const found = await client.search({ from: 'printme.com', since }, { uid: true })
      uids = Array.isArray(found) ? found.map(Number).filter(Boolean) : []
    }
    catch {
      const found = await client.search({ from: 'no-reply@printme.com', since }, { uid: true })
      uids = Array.isArray(found) ? found.map(Number).filter(Boolean) : []
    }
    if (!uids.length) return out

    // Newest first, cap work per sync tick.
    uids = [...new Set(uids)].sort((a, b) => b - a).slice(0, 40)
    /** @type {number[]} */
    const deleteUids = []
    for await (const msg of client.fetch(uids, {
      uid: true,
      source: true,
      envelope: true,
    })) {
      try {
        const parsed = await simpleParser(msg.source)
        const from = parsed.from?.value?.[0]?.address ?? msg.envelope?.from?.[0]?.address ?? ''
        if (!isPrintMeSender(from)) continue
        const internetMessageId = String(parsed.messageId ?? msg.envelope?.messageId ?? '').trim()
        if (!internetMessageId) continue
        const subject = parsed.subject ?? msg.envelope?.subject ?? ''
        const text = parsed.text ?? parsed.textAsHtml ?? ''
        const html = typeof parsed.html === 'string' ? parsed.html : null
        const inReplyTo = parsed.inReplyTo ?? null
        const references = Array.isArray(parsed.references)
          ? parsed.references.join(' ')
          : (parsed.references ?? null)
        const matched = await matchStaplesPrintMeReply(pool, {
          from,
          subject,
          text,
          html,
          internetMessageId,
          inReplyTo,
          references,
          attachments: parsed.attachments,
        })
        if (matched.matched) out.matched++
        else if (shouldDeleteUnmatchedPrintMeReply(matched) && msg.uid) {
          // Collect UIDs — never delete inside fetch().
          deleteUids.push(msg.uid)
        }
      }
      catch (err) {
        out.errors++
        console.error('[imap-sync] printme rescan message failed', err)
      }
    }

    if (deleteUids.length) {
      try {
        out.deleted = await deleteImapUids(client, deleteUids)
        console.info('[imap-sync] deleted unmatched PrintMe confirmations', {
          deleted: out.deleted,
        })
      }
      catch (err) {
        out.errors++
        console.error('[imap-sync] printme unmatched delete failed', err)
      }
    }
  }
  catch (err) {
    out.errors++
    console.error('[imap-sync] printme rescan failed', err)
  }
  return out
}

let syncInProgress = false
let cachedTransport
let cachedTransportKey

function headerValue(parsed, name) {
  const raw = parsed.headers?.get(name)
  return raw == null ? null : String(raw)
}

function buildCompanyInboxAddresses(filters, smtp) {
  const inboxes = new Set()
  if (filters.companyEmail) inboxes.add(filters.companyEmail.toLowerCase())
  for (const addr of filters.additionalEmails) inboxes.add(addr.toLowerCase())
  if (smtp?.from) {
    for (const addr of extractEmailAddresses(smtp.from)) inboxes.add(addr)
  }
  if (smtp?.user) inboxes.add(smtp.user.toLowerCase())
  return inboxes
}

async function buildCustomerEmailAddresses(pool, includeCustomerEmails) {
  const emails = new Set()
  if (!includeCustomerEmails) return emails

  const { rows: customers } = await pool.query(
    `SELECT email FROM customers WHERE archived_at IS NULL AND email IS NOT NULL`,
  )
  for (const row of customers) {
    if (row.email) emails.add(String(row.email).toLowerCase())
  }

  const { rows: contacts } = await pool.query(
    `SELECT email FROM customer_contacts WHERE archived_at IS NULL AND email IS NOT NULL`,
  )
  for (const row of contacts) {
    if (row.email) emails.add(String(row.email).toLowerCase())
  }

  return emails
}

function messageMatchesCompanyInboxFilter(companyInboxes, from, to, cc = []) {
  if (!companyInboxes.size) return false
  const fromAddr = normalizeEmailAddress(from)
  if (!fromAddr || companyInboxes.has(fromAddr)) return false
  const recipients = [...to, ...cc].map(normalizeEmailAddress)
  return recipients.some(addr => companyInboxes.has(addr))
}

function messageMatchesCustomerInboxFilter(companyInboxes, customerEmails, from, to, cc = []) {
  if (!companyInboxes.size || !customerEmails.size) return false
  const fromAddr = normalizeEmailAddress(from)
  if (!customerEmails.has(fromAddr)) return false
  return messageMatchesCompanyInboxFilter(companyInboxes, from, to, cc)
}

const CHECK_KEYWORD = /\bcheques?\b|\bchecks?\b|payment enclosed/i

function messageLooksLikeCheck(subject, text, attachments) {
  if (!CHECK_KEYWORD.test(`${subject ?? ''}\n${text ?? ''}`)) return false
  return (attachments ?? []).some((attachment) => {
    const mime = String(attachment.contentType || '').toLowerCase()
    return mime.startsWith('image/') || mime === 'application/pdf'
  })
}

async function enqueueCheckExtract(pool, messageId, subject, text, attachments) {
  if (!messageId || !messageLooksLikeCheck(subject, text, attachments)) return
  await pool.query(
    `INSERT INTO worker_jobs (job_type, payload, status, attempts, max_attempts, run_after)
     SELECT 'check_extract', $1::jsonb, 'queued', 0, 3, now()
     WHERE EXISTS (
       SELECT 1 FROM app_settings
       WHERE key = 'workspace.payment_settings'
         AND coalesce(value->>'checkExtractionEnabled', 'false') = 'true'
     )
     AND NOT EXISTS (
       SELECT 1 FROM worker_jobs
       WHERE job_type = 'check_extract'
         AND status IN ('queued', 'processing')
         AND payload->>'messageId' = $2
     )`,
    [JSON.stringify({ messageId }), messageId],
  )
}

function shouldIngestInboundEmail(companyInboxes, customerEmails, from, to, cc, filters) {
  if (!messageMatchesCompanyInboxFilter(companyInboxes, from, to, cc)) return false
  if (messageMatchesCustomerInboxFilter(companyInboxes, customerEmails, from, to, cc)) return true
  return filters.autoResponder.enabled && filters.autoResponder.scope === 'all'
}

function shouldAutoRespondToInbound(customer, filters) {
  if (!filters.autoResponder.enabled) return false
  if (filters.autoResponder.scope === 'all') return true
  return !!customer
}

function shouldIngestCompanyOutboundEmail(companyInboxes, from, to) {
  const fromAddr = normalizeEmailAddress(from)
  return !!fromAddr && companyInboxes.has(fromAddr) && to.length > 0
}

async function resolveConversationIdFromThreadHeaders(pool, inReplyTo, references) {
  if (inReplyTo) {
    const { rows } = await pool.query(
      `SELECT m.conversation_id
       FROM email_message_meta em
       INNER JOIN messages m ON m.id = em.message_id
       WHERE em.internet_message_id = $1
       LIMIT 1`,
      [inReplyTo],
    )
    if (rows[0]?.conversation_id) return rows[0].conversation_id
  }

  if (references) {
    for (const ref of String(references).split(/\s+/).filter(Boolean)) {
      const { rows } = await pool.query(
        `SELECT m.conversation_id
         FROM email_message_meta em
         INNER JOIN messages m ON m.id = em.message_id
         WHERE em.internet_message_id = $1
         LIMIT 1`,
        [ref],
      )
      if (rows[0]?.conversation_id) return rows[0].conversation_id
    }
  }

  return null
}

function shouldSkipAutoResponder(input) {
  if (input.autoSubmitted && !/^no$/i.test(String(input.autoSubmitted).trim())) return true
  if (input.precedence && /bulk|junk|list/i.test(String(input.precedence))) return true
  if (isPrintMeSender(input.from)) return true
  const subject = String(input.subject ?? '').toLowerCase()
  return subject.includes('automatic reply')
    || subject.includes('auto-reply')
    || subject.includes('out of office')
    || subject.includes('printme')
    || subject.includes('release code')
}

async function resolveCustomerByEmail(pool, email) {
  const normalized = normalizeEmailAddress(email)
  const { rows: customers } = await pool.query(
    `SELECT id, display_name, email
     FROM customers
     WHERE archived_at IS NULL AND lower(email) = $1
     LIMIT 1`,
    [normalized],
  )
  if (customers[0]) {
    return {
      id: customers[0].id,
      displayName: customers[0].display_name,
      email: customers[0].email,
    }
  }

  const { rows: contacts } = await pool.query(
    `SELECT cc.customer_id, c.display_name, cc.email
     FROM customer_contacts cc
     INNER JOIN customers c ON c.id = cc.customer_id
     WHERE cc.archived_at IS NULL AND lower(cc.email) = $1
     LIMIT 1`,
    [normalized],
  )
  if (contacts[0]) {
    return {
      id: contacts[0].customer_id,
      displayName: contacts[0].display_name,
      email: contacts[0].email,
    }
  }
  return null
}

async function loadEmailBrand(pool) {
  const appUrl = process.env.APP_URL?.trim()?.replace(/\/$/, '') || 'http://localhost:3000'
  const { rows } = await pool.query(
    `SELECT value FROM app_settings WHERE key = 'workspace.business_profile' LIMIT 1`,
  )
  const profile = rows[0]?.value || {}
  const brandName = String(profile.businessName ?? profile.tradeName ?? profile.legalName ?? 'Devon On Site Repairs').trim()
    || 'Devon On Site Repairs'
  return {
    brandName,
    brandLegal: brandName,
    brandTagline: String(profile.tagline ?? '').trim(),
    logoUrl: `${appUrl}/images/dorinc-icon-trans.png`,
    logoInitial: (brandName.charAt(0) || 'D').toUpperCase(),
    appUrl,
  }
}

async function getSmtpTransport(pool) {
  const config = await loadSmtpConfig(pool)
  if (!config?.host || !config.from) throw new Error('SMTP is not configured')
  const key = `${config.host}:${config.port}:${config.user}:${config.from}`
  if (!cachedTransport || cachedTransportKey !== key) {
    cachedTransport = nodemailer.createTransport({
      host: config.host,
      port: config.port,
      secure: config.port === 465,
      auth: config.user ? { user: config.user, pass: config.pass } : undefined,
      connectionTimeout: 30_000,
      greetingTimeout: 30_000,
      socketTimeout: 60_000,
    })
    cachedTransportKey = key
  }
  return { transport: cachedTransport, from: config.from, config }
}

async function sendAutoResponder(pool, input) {
  const filters = await loadImapFilters(pool)
  const auto = filters.autoResponder
  if (!auto.enabled || !auto.message.trim()) return { sent: false }

  const to = normalizeEmailAddress(input.toEmail)
  if (!to) return { sent: false }

  const brand = await loadEmailBrand(pool)
  const autoSubject = auto.subject.trim() || 'We received your message'
  const { subject: replySubject, inReplyTo, references } = buildReplyThreadHeaders({
    subject: input.inboundSubject,
    fallbackSubject: autoSubject,
    parentMessageId: input.inboundMessageId,
    existingReferences: input.inboundReferences,
  })
  const templateOverride = await loadActiveEmailTemplateContent(pool, 'customer_auto_responder')
  const mail = buildCustomerAutoResponderEmail({
    recipientName: input.recipientName,
    subject: replySubject,
    message: auto.message.trim(),
    appUrl: brand.appUrl,
    brand,
    templateOverride,
  })

  const { transport, from, config } = await getSmtpTransport(pool)
  const internetMessageId = generateInternetMessageId(messageIdDomain(from))
  const prepared = await embedInlineLogoInHtml(mail.html)

  try {
    await transport.sendMail({
      from,
      to,
      subject: mail.subject,
      text: mail.text,
      html: prepared.html,
      messageId: internetMessageId,
      inReplyTo: inReplyTo ?? undefined,
      references: references ?? undefined,
      attachments: prepared.attachments,
    })
  }
  catch (err) {
    if (process.env.NODE_ENV === 'production') throw err
    console.warn('[imap-sync] auto-responder delivery failed (dev):', err instanceof Error ? err.message : err)
  }

  const { rows: messageRows } = await pool.query(
    `INSERT INTO messages (conversation_id, sender_user_id, body)
     VALUES ($1, NULL, $2)
     RETURNING id`,
    [input.conversationId, mail.text],
  )
  const messageId = messageRows[0].id

  await pool.query(
    `INSERT INTO email_message_meta (
       message_id, direction, internet_message_id, in_reply_to, email_references,
       from_address, to_addresses, cc_addresses, html_body, sent_by_user_id
     ) VALUES ($1, 'outbound', $2, $3, $4, $5, $6::jsonb, '[]'::jsonb, $7, NULL)`,
    [
      messageId,
      internetMessageId,
      inReplyTo,
      references,
      normalizeEmailAddress(config.from),
      JSON.stringify([to]),
      mail.html,
    ],
  )

  await pool.query(`UPDATE conversations SET updated_at = now() WHERE id = $1`, [input.conversationId])
  await pool.query(`UPDATE email_threads SET updated_at = now() WHERE conversation_id = $1`, [input.conversationId])

  console.info('[imap-sync] auto-responder sent to', to)
  return { sent: true }
}

async function ingestInboundEmail(pool, input, filters) {
  const normalizedId = String(input.internetMessageId ?? '').trim()
  if (!normalizedId) return { skipped: true, reason: 'missing_message_id' }

  if (await suppressesInboundEmail(pool, {
    internetMessageId: normalizedId,
    inReplyTo: input.inReplyTo,
    references: input.references,
  })) {
    return { skipped: true, reason: 'suppressed' }
  }

  const { rows: existing } = await pool.query(
    `SELECT message_id FROM email_message_meta WHERE internet_message_id = $1 LIMIT 1`,
    [normalizedId],
  )
  if (existing[0]) {
    const repaired = await repairInboundEmailMedia(pool, existing[0].message_id, input)
    return { skipped: true, reason: 'duplicate', repaired }
  }

  const from = normalizeEmailAddress(input.from)
  const smtp = await loadSmtpConfig(pool)
  const companyInboxes = buildCompanyInboxAddresses(filters, smtp)
  const customerEmails = await buildCustomerEmailAddresses(pool, filters.includeCustomerEmails)
  const ingestInbound = input.forceCheckIngest === true
    || shouldIngestInboundEmail(companyInboxes, customerEmails, from, input.to, input.cc ?? [], filters)

  if (ingestInbound) {
    let conversationId = await resolveConversationIdFromThreadHeaders(pool, input.inReplyTo, input.references)
    let isNewThread = false
    const customer = await resolveCustomerByEmail(pool, from)

    if (!conversationId) {
      isNewThread = true
      const { rows: convRows } = await pool.query(
        `INSERT INTO conversations (type) VALUES ('email') RETURNING id`,
      )
      conversationId = convRows[0].id
      await pool.query(
        `INSERT INTO email_threads (
           conversation_id, customer_id, counterpart_email, counterpart_name, subject, root_message_id
         ) VALUES ($1, $2, $3, $4, $5, $6)`,
        [
          conversationId,
          customer?.id ?? null,
          from,
          customer?.displayName ?? null,
          String(input.subject ?? '').trim() || '(No subject)',
          normalizedId,
        ],
      )
    }

    const body = stripQuotedPlainEmailText(normalizeInboundBody(input.text, input.html))
    const { rows: messageRows } = await pool.query(
      `INSERT INTO messages (conversation_id, sender_user_id, body, created_at)
       VALUES ($1, NULL, $2, $3)
       RETURNING id`,
      [conversationId, body, input.receivedAt ?? new Date()],
    )
    const messageId = messageRows[0].id

    const attachmentCount = await persistInboundAttachments(pool, messageId, input.attachments)

    await pool.query(
      `INSERT INTO email_message_meta (
         message_id, direction, internet_message_id, in_reply_to, email_references,
         from_address, to_addresses, cc_addresses, html_body
       ) VALUES ($1, 'inbound', $2, $3, $4, $5, $6::jsonb, $7::jsonb, $8)`,
      [
        messageId,
        normalizedId,
        input.inReplyTo ?? null,
        input.references ?? null,
        from,
        JSON.stringify(input.to),
        JSON.stringify(input.cc ?? []),
        input.html ? stripQuotedEmailHtml(input.html) : null,
      ],
    )

    await pool.query(`UPDATE conversations SET updated_at = now() WHERE id = $1`, [conversationId])
    await pool.query(`UPDATE email_threads SET updated_at = now() WHERE conversation_id = $1`, [conversationId])

    try {
      await notifyCustomerEmailReceivedStaff(pool, {
        conversationId,
        customerName: customer?.displayName ?? from,
        customerEmail: from,
        subject: String(input.subject ?? '').trim() || '(No subject)',
        messageBody: body,
        htmlBody: input.html ?? null,
      })
    }
    catch (err) {
      console.warn('[imap-sync] customer email staff notify failed', err)
    }

    if (
      isNewThread
      && shouldAutoRespondToInbound(customer, filters)
      && !shouldSkipAutoResponder({
        from: input.from,
        subject: input.subject,
        autoSubmitted: input.autoSubmitted,
        precedence: input.precedence,
      })
    ) {
      try {
        await sendAutoResponder(pool, {
          conversationId,
          toEmail: from,
          recipientName: customer?.displayName ?? null,
          inboundMessageId: normalizedId,
          inboundSubject: input.subject,
          inboundReferences: input.references,
        })
      }
      catch (err) {
        console.warn('[imap-sync] auto-responder failed', err)
      }
    }

    await enqueueCheckExtract(pool, messageId, input.subject, body, input.attachments)
    return { skipped: false, conversationId, isNewThread, attachmentCount, messageId }
  }

  if (!shouldIngestCompanyOutboundEmail(companyInboxes, from, input.to)) {
    return { skipped: true, reason: 'filtered' }
  }

  const conversationId = await resolveConversationIdFromThreadHeaders(pool, input.inReplyTo, input.references)
  if (!conversationId) return { skipped: true, reason: 'filtered' }

  const { rows: threadRows } = await pool.query(
    `SELECT counterpart_email FROM email_threads WHERE conversation_id = $1 LIMIT 1`,
    [conversationId],
  )
  const counterpartEmail = String(threadRows[0]?.counterpart_email ?? '').toLowerCase()
  const recipients = [...input.to, ...(input.cc ?? [])].map(addr => normalizeEmailAddress(addr))
  if (!counterpartEmail || !recipients.includes(counterpartEmail)) {
    return { skipped: true, reason: 'filtered' }
  }

  const body = stripQuotedPlainEmailText(normalizeInboundBody(input.text, input.html))
  const { rows: messageRows } = await pool.query(
    `INSERT INTO messages (conversation_id, sender_user_id, body, created_at)
     VALUES ($1, NULL, $2, $3)
     RETURNING id`,
    [conversationId, body, input.receivedAt ?? new Date()],
  )
  const messageId = messageRows[0].id
  const attachmentCount = await persistInboundAttachments(pool, messageId, input.attachments)

  await pool.query(
    `INSERT INTO email_message_meta (
       message_id, direction, internet_message_id, in_reply_to, email_references,
       from_address, to_addresses, cc_addresses, html_body, sent_by_user_id
     ) VALUES ($1, 'outbound', $2, $3, $4, $5, $6::jsonb, '[]'::jsonb, $7, NULL)`,
    [
      messageId,
      normalizedId,
      input.inReplyTo ?? null,
      input.references ?? null,
      from,
      JSON.stringify(input.to),
      input.html ? stripQuotedEmailHtml(input.html) : null,
    ],
  )

  await pool.query(`UPDATE conversations SET updated_at = now() WHERE id = $1`, [conversationId])
  await pool.query(`UPDATE email_threads SET updated_at = now() WHERE conversation_id = $1`, [conversationId])

  return { skipped: false, conversationId, isNewThread: false, attachmentCount }
}

/**
 * @param {import('pg').Pool} pool
 * @param {{ full?: boolean }} [opts]
 */
export async function runImapInboxSync(pool, opts = {}) {
  if (syncInProgress) {
    return { fetched: 0, ingested: 0, skipped: 0, errors: 0, attachments: 0, repaired: 0, busy: true }
  }

  const config = await loadImapConfig(pool)
  if (!config?.host || !config?.user) {
    throw new Error('IMAP is not configured')
  }

  syncInProgress = true
  try {
    await ensureEmailInboxSchema(pool)
    const filters = await loadImapFilters(pool)

    const { rows: stateRows } = await pool.query(
      `SELECT last_uid FROM imap_sync_state WHERE id = 'default' LIMIT 1`,
    )
    const lastUid = opts.full ? 0 : Number(stateRows[0]?.last_uid ?? 0)

    const client = new ImapFlow({
      host: config.host,
      port: config.port,
      secure: config.useTls,
      auth: { user: config.user, pass: config.pass },
      logger: false,
    })

    const result = {
      fetched: 0,
      ingested: 0,
      skipped: 0,
      errors: 0,
      attachments: 0,
      repaired: 0,
      deleted: 0,
      busy: false,
    }
    let maxUid = lastUid
    /** @type {number[]} PrintMe UIDs to delete after the fetch loop (never inside fetch). */
    const printMeDeleteUids = []

    await client.connect()
    try {
      const lock = await client.getMailboxLock(config.mailbox)
      try {
        const range = lastUid > 0 ? `${lastUid + 1}:*` : '1:*'
        for await (const msg of client.fetch(range, {
          uid: true,
          source: true,
          envelope: true,
          internalDate: true,
        })) {
          result.fetched++
          if (msg.uid) maxUid = Math.max(maxUid, msg.uid)

          try {
            const parsed = await simpleParser(msg.source)
            const from = parsed.from?.value?.[0]?.address ?? msg.envelope?.from?.[0]?.address ?? ''
            const to = extractEmailAddresses(
              parsed.to?.value?.map(v => v.address ?? '') ?? msg.envelope?.to?.map(v => v.address ?? '') ?? [],
            )
            const cc = extractEmailAddresses(
              parsed.cc?.value?.map(v => v.address ?? '') ?? msg.envelope?.cc?.map(v => v.address ?? '') ?? [],
            )

            const smtp = await loadSmtpConfig(pool)
            const companyInboxes = buildCompanyInboxAddresses(filters, smtp)
            const customerEmails = await buildCustomerEmailAddresses(pool, filters.includeCustomerEmails)
            const ingestInbound = shouldIngestInboundEmail(companyInboxes, customerEmails, from, to, cc, filters)
            const ingestCompanyOutbound = shouldIngestCompanyOutboundEmail(companyInboxes, from, to)
            const printMe = isPrintMeSender(from)
            if (!ingestInbound && !ingestCompanyOutbound && !printMe) {
              result.skipped++
              continue
            }

            const internetMessageId = String(parsed.messageId ?? msg.envelope?.messageId ?? '').trim()
            if (!internetMessageId) {
              result.skipped++
              continue
            }

            const subject = parsed.subject ?? msg.envelope?.subject ?? ''
            const text = parsed.text ?? parsed.textAsHtml ?? ''
            const html = typeof parsed.html === 'string' ? parsed.html : null
            const inReplyTo = parsed.inReplyTo ?? null
            const references = Array.isArray(parsed.references)
              ? parsed.references.join(' ')
              : (parsed.references ?? null)

            // Staples PrintMe release-code replies: match jobs without requiring customer inbox filters.
            if (printMe) {
              let printMeMatched = false
              try {
                const matched = await matchStaplesPrintMeReply(pool, {
                  from,
                  subject,
                  text,
                  html,
                  internetMessageId,
                  inReplyTo,
                  references,
                  attachments: parsed.attachments,
                })
                printMeMatched = Boolean(matched.matched)
                if (shouldDeleteUnmatchedPrintMeReply(matched) && msg.uid) {
                  printMeDeleteUids.push(msg.uid)
                }
              }
              catch (err) {
                result.errors++
                console.error('[imap-sync] staples printme match failed', err)
              }
              // Keep PrintMe out of the customer inbox / auto-responder path.
              if (!ingestInbound && !ingestCompanyOutbound) {
                if (printMeMatched) result.ingested++
                else result.skipped++
                continue
              }
            }

            const ingest = await ingestInboundEmail(pool, {
              from,
              to,
              cc,
              subject,
              text,
              html,
              internetMessageId,
              inReplyTo,
              references,
              receivedAt: msg.internalDate ?? parsed.date ?? new Date(),
              autoSubmitted: headerValue(parsed, 'auto-submitted'),
              precedence: headerValue(parsed, 'precedence'),
              attachments: parsed.attachments,
            }, filters)

            if (ingest.skipped) {
              result.skipped++
              if (ingest.repaired) result.repaired += ingest.repaired
            }
            else {
              result.ingested++
              result.attachments += ingest.attachmentCount ?? 0
            }
          }
          catch (err) {
            result.errors++
            console.error('[imap-sync] message ingest failed', err)
          }
        }

        // Delete PrintMe confirmations that did not match an open order.
        if (printMeDeleteUids.length) {
          try {
            const deleted = await deleteImapUids(client, printMeDeleteUids)
            result.deleted += deleted
            if (deleted) {
              console.info('[imap-sync] deleted unmatched PrintMe confirmations', { deleted })
            }
          }
          catch (err) {
            result.errors++
            console.error('[imap-sync] printme unmatched delete failed', err)
          }
        }

        // Re-scan recent PrintMe mail:
        // - match confirmations for open awaiting jobs (may be below last_uid)
        // - delete confirmations that do not match any open order
        if (opts.checkLookbackSince) {
          const sinceDate = new Date(`${opts.checkLookbackSince}T00:00:00.000Z`)
          let lookbackUids = []
          try {
            lookbackUids = await client.search({ since: sinceDate }, { uid: true })
          }
          catch (err) {
            result.errors++
            console.error('[imap-sync] check lookback search failed', err)
          }
          const uidList = Array.isArray(lookbackUids) ? lookbackUids : []
          if (uidList.length) {
            for await (const msg of client.fetch(uidList, {
              uid: true,
              source: true,
              envelope: true,
              internalDate: true,
            })) {
              try {
                const parsed = await simpleParser(msg.source)
                const subject = parsed.subject ?? msg.envelope?.subject ?? ''
                const text = parsed.text ?? parsed.textAsHtml ?? ''
                if (!messageLooksLikeCheck(subject, text, parsed.attachments)) continue
                const from = parsed.from?.value?.[0]?.address ?? msg.envelope?.from?.[0]?.address ?? ''
                const to = extractEmailAddresses(
                  parsed.to?.value?.map(v => v.address ?? '') ?? msg.envelope?.to?.map(v => v.address ?? '') ?? [],
                )
                const cc = extractEmailAddresses(
                  parsed.cc?.value?.map(v => v.address ?? '') ?? msg.envelope?.cc?.map(v => v.address ?? '') ?? [],
                )
                const internetMessageId = String(parsed.messageId ?? msg.envelope?.messageId ?? '').trim()
                if (!internetMessageId) continue
                const ingest = await ingestInboundEmail(pool, {
                  from,
                  to,
                  cc,
                  subject,
                  text,
                  html: typeof parsed.html === 'string' ? parsed.html : null,
                  internetMessageId,
                  inReplyTo: parsed.inReplyTo ?? null,
                  references: Array.isArray(parsed.references)
                    ? parsed.references.join(' ')
                    : (parsed.references ?? null),
                  receivedAt: msg.internalDate ?? parsed.date ?? new Date(),
                  autoSubmitted: headerValue(parsed, 'auto-submitted'),
                  precedence: headerValue(parsed, 'precedence'),
                  attachments: parsed.attachments,
                  forceCheckIngest: true,
                }, filters)
                if (!ingest.skipped) {
                  result.ingested++
                  result.attachments += ingest.attachmentCount ?? 0
                }
              }
              catch (err) {
                result.errors++
                console.error('[imap-sync] check lookback ingest failed', err)
              }
            }
          }
        }

        const rescanned = await rescanRecentPrintMeReplies(pool, client)
        result.ingested += rescanned.matched
        result.deleted += rescanned.deleted
        result.errors += rescanned.errors
        if (rescanned.matched || rescanned.deleted || rescanned.errors) {
          console.log(
            `[imap-sync] printme rescan matched=${rescanned.matched} deleted=${rescanned.deleted} errors=${rescanned.errors}`,
          )
        }
      }
      finally {
        lock.release()
      }
    }
    finally {
      await client.logout()
    }

    const now = new Date()
    const { rows: existingState } = await pool.query(
      `SELECT id FROM imap_sync_state WHERE id = 'default' LIMIT 1`,
    )
    if (existingState[0]) {
      await pool.query(
        `UPDATE imap_sync_state
         SET mailbox = $1, last_uid = $2, last_sync_at = $3, last_error = $4
         WHERE id = 'default'`,
        [
          config.mailbox,
          maxUid,
          now,
          result.errors ? `${result.errors} message(s) failed` : null,
        ],
      )
    }
    else {
      await pool.query(
        `INSERT INTO imap_sync_state (id, mailbox, last_uid, last_sync_at, last_error)
         VALUES ('default', $1, $2, $3, $4)`,
        [config.mailbox, maxUid, now, result.errors ? `${result.errors} message(s) failed` : null],
      )
    }

    if (result.ingested > 0) {
      console.log(`[imap-sync] ingested=${result.ingested} attachments=${result.attachments} skipped=${result.skipped} errors=${result.errors}`)
      const mail = await drainMailQueue(pool, 20, 5)
      if (mail.processed || mail.failed) {
        console.log(`[imap-sync] notification mail processed=${mail.processed} failed=${mail.failed}`)
      }
    }

    return result
  }
  finally {
    syncInProgress = false
  }
}

export function defaultSyncIntervalMs() {
  return Number(process.env.IMAP_SYNC_INTERVAL_MS ?? DEFAULT_SYNC_INTERVAL_MS)
}

/**
 * Prefer ~5s IMAP cadence while any Staples PrintMe job is waiting on a reply.
 * @param {import('pg').Pool} pool
 */
export async function effectiveImapSyncIntervalMs(pool) {
  if (await hasAwaitingStaplesPrintJobs(pool)) {
    return Math.min(defaultSyncIntervalMs(), STAPLES_PRINTME_IMAP_POLL_MS)
  }
  return defaultSyncIntervalMs()
}

/**
 * Run sync inline when the interval has elapsed (fast path for auto-responder).
 * @param {import('pg').Pool} pool
 */
export async function maybeRunImapInboxSync(pool) {
  const config = await loadImapConfig(pool)
  if (!config?.host || !config?.user) return null

  const intervalMs = await effectiveImapSyncIntervalMs(pool)
  const { rows } = await pool.query(
    `SELECT last_sync_at FROM imap_sync_state WHERE id = 'default' LIMIT 1`,
  )
  const lastSync = rows[0]?.last_sync_at
  if (lastSync) {
    const elapsed = Date.now() - new Date(lastSync).getTime()
    if (elapsed < intervalMs) return null
  }

  return runImapInboxSync(pool)
}
