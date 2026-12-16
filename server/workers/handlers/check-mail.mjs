/**
 * Check mail jobs call back into the Nitro app, which owns the payment ledger.
 */

function appBaseUrl() {
  return (process.env.APP_URL || process.env.NUXT_PUBLIC_APP_URL || 'http://127.0.0.1:3000')
    .trim()
    .replace(/\/$/, '')
}

function workerToken() {
  return (process.env.INTERNAL_WORKER_TOKEN || process.env.ENCRYPTION_MASTER_KEY || '').trim()
}

async function postApp(path, body) {
  const token = workerToken()
  if (!token) throw new Error('INTERNAL_WORKER_TOKEN is not set')
  const response = await fetch(`${appBaseUrl()}${path}`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-worker-token': token,
    },
    body: JSON.stringify(body),
  })
  if (!response.ok) {
    const text = await response.text()
    throw new Error(text.slice(0, 300) || `Check mail request failed (${response.status})`)
  }
  return response.json()
}

/**
 * @param {import('pg').Pool} pool
 */
export async function processCheckMailJobs(pool) {
  const { rows } = await pool.query(
    `UPDATE worker_jobs
     SET status = 'processing', started_at = now(), attempts = attempts + 1
     WHERE id IN (
       SELECT id FROM worker_jobs
       WHERE job_type IN ('check_extract', 'check_lookback')
         AND status = 'queued'
         AND run_after <= now()
       ORDER BY created_at
       FOR UPDATE SKIP LOCKED
       LIMIT 5
     )
     RETURNING id, job_type, payload, attempts, max_attempts`,
  )

  let processed = 0
  let failed = 0
  for (const job of rows) {
    try {
      if (job.job_type === 'check_lookback') {
        const { runImapInboxSync } = await import('../lib/imap-inbox-sync.mjs')
        const since = String(job.payload?.since || '')
        if (since) {
          try {
            await runImapInboxSync(pool, { checkLookbackSince: since })
          }
          catch (err) {
            console.warn('[check-mail] imap lookback failed', err)
          }
          await postApp('/api/internal/checks/lookback', { since })
        }
      }
      else {
        const messageId = String(job.payload?.messageId || '')
        if (messageId) await postApp('/api/internal/checks/process', { messageId })
      }
      await pool.query(
        `UPDATE worker_jobs SET status = 'done', finished_at = now(), last_error = NULL WHERE id = $1`,
        [job.id],
      )
      processed++
    }
    catch (err) {
      failed++
      const message = err instanceof Error ? err.message : 'Check mail job failed'
      const giveUp = job.attempts >= job.max_attempts
      await pool.query(
        `UPDATE worker_jobs
         SET status = $2, last_error = $3, finished_at = CASE WHEN $2 = 'failed' THEN now() ELSE NULL END,
             run_after = now() + interval '2 minutes'
         WHERE id = $1`,
        [job.id, giveUp ? 'failed' : 'queued', message.slice(0, 500)],
      )
    }
  }
  return { processed, failed }
}
