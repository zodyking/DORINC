import { addMoney, compareMoney, subtractMoney } from './money'

const CHECK_KEYWORD = /\bcheques?\b|\bchecks?\b|payment enclosed/i

export interface OpenInvoiceForMatch {
  id: string
  number: string
  balanceDue: string
  dueDate?: string | null
  invoiceDate?: string | null
}

export interface CheckApplication {
  invoiceId: string
  amount: string
}

/** Subject or body mentions a check and is worth opening the attachment. */
export function checkEmailLooksLikePayment(subject: string, body: string): boolean {
  return CHECK_KEYWORD.test(`${subject}\n${body}`)
}

export function normalizePartyName(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()
}

/**
 * True when the name written on the check is the same customer.
 * Requires a shared significant word so a blank payer never matches everyone.
 */
export function payerMatchesCustomer(
  payer: string,
  customer: { displayName: string, email?: string | null },
): boolean {
  const left = normalizePartyName(payer)
  if (!left) return false
  const email = (customer.email ?? '').trim().toLowerCase()
  if (email && left.includes(normalizePartyName(email))) return true
  const right = normalizePartyName(customer.displayName)
  if (!right) return false
  if (left.includes(right) || right.includes(left)) return true
  const leftWords = new Set(left.split(' ').filter(word => word.length > 2))
  const rightWords = right.split(' ').filter(word => word.length > 2)
  return rightWords.some(word => leftWords.has(word))
}

function invoiceNumberKeys(number: string): string[] {
  const formatted = number.trim().toUpperCase()
  const digits = formatted.replace(/\D/g, '').replace(/^0+/, '')
  return digits ? [formatted, digits] : [formatted]
}

/** Invoice numbers named in a check memo: INV-000762 and a bare 762. */
export function invoiceNumbersInMemo(memo: string): string[] {
  const found: string[] = []
  const seen = new Set<string>()
  const re = /\bINV[-\s]?0*(\d+)\b|\b(\d{3,})\b/gi
  for (const match of memo.matchAll(re)) {
    const digits = (match[1] || match[2] || '').replace(/^0+/, '')
    if (!digits || seen.has(digits)) continue
    seen.add(digits)
    found.push(digits)
  }
  return found
}

function findInvoice(invoices: OpenInvoiceForMatch[], token: string): OpenInvoiceForMatch | undefined {
  return invoices.find((invoice) => {
    const keys = invoiceNumberKeys(invoice.number)
    return keys.includes(token) || keys.includes(`INV-${token.padStart(6, '0')}`)
  })
}

/**
 * Apply a check only to invoices named in the memo.
 * Confident when the check is fully used and the last named invoice may be partial.
 */
export function matchCheckApplications(input: {
  amount: string
  memo: string
  invoices: OpenInvoiceForMatch[]
}): { applications: CheckApplication[], confident: boolean } {
  const named = invoiceNumbersInMemo(input.memo)
    .map(token => findInvoice(input.invoices, token))
    .filter((invoice): invoice is OpenInvoiceForMatch => !!invoice)

  const unique: OpenInvoiceForMatch[] = []
  for (const invoice of named) {
    if (!unique.some(row => row.id === invoice.id)) unique.push(invoice)
  }

  if (!unique.length || compareMoney(input.amount, '0') <= 0) {
    return { applications: suggestOldestFirst(input.amount, input.invoices), confident: false }
  }

  let remaining = input.amount
  const applications: CheckApplication[] = []
  for (const invoice of unique) {
    if (compareMoney(remaining, '0') <= 0) break
    const slice = compareMoney(remaining, invoice.balanceDue) >= 0 ? invoice.balanceDue : remaining
    if (compareMoney(slice, '0') <= 0) continue
    applications.push({ invoiceId: invoice.id, amount: slice })
    remaining = subtractMoney(remaining, slice)
  }

  const confident = applications.length > 0 && compareMoney(remaining, '0') === 0
  return {
    applications: confident ? applications : applications.length ? applications : suggestOldestFirst(input.amount, input.invoices),
    confident,
  }
}

export function suggestOldestFirst(amount: string, invoices: OpenInvoiceForMatch[]): CheckApplication[] {
  const sorted = [...invoices].sort((a, b) => {
    const left = a.dueDate || a.invoiceDate || ''
    const right = b.dueDate || b.invoiceDate || ''
    return left.localeCompare(right)
  })
  let remaining = amount
  const applications: CheckApplication[] = []
  for (const invoice of sorted) {
    if (compareMoney(remaining, '0') <= 0) break
    const slice = compareMoney(remaining, invoice.balanceDue) >= 0 ? invoice.balanceDue : remaining
    if (compareMoney(slice, '0') <= 0) continue
    applications.push({ invoiceId: invoice.id, amount: slice })
    remaining = subtractMoney(remaining, slice)
  }
  return applications
}

export function sumApplications(applications: Array<{ amount: string }>): string {
  return applications.reduce((total, row) => addMoney(total, row.amount || '0'), '0.00')
}

/** Drop routing and account numbers if a model returns them anyway. */
export function publicCheckExtraction(raw: Record<string, unknown>): {
  amount: string
  checkDate: string
  checkNumber: string
  payer: string
  memo: string
} {
  const amount = String(raw.amount ?? raw.checkAmount ?? '').replace(/[^0-9.]/g, '')
  const normalized = amount.includes('.')
    ? `${amount.split('.')[0]}.${(amount.split('.')[1] ?? '').slice(0, 2).padEnd(2, '0')}`
    : (amount ? `${amount}.00` : '')
  return {
    amount: normalized,
    checkDate: String(raw.checkDate ?? raw.date ?? '').slice(0, 10),
    checkNumber: String(raw.checkNumber ?? raw.number ?? '').replace(/\D/g, '').slice(0, 20),
    payer: String(raw.payer ?? raw.payerName ?? '').slice(0, 200),
    memo: String(raw.memo ?? raw.note ?? '').slice(0, 500),
  }
}
