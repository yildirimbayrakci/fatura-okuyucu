// UBL-TR (e-Fatura / e-Arşiv XML) ayrıştırıcı.
// XML, karekoddan çok daha zengindir: unvanlar, kalemler, tevkifat ve diğer vergiler dahil gelir.

import { XMLParser } from 'fast-xml-parser'
import { parseMachineNumber, round2 } from './money'
import { collapseSpaces } from './text'
import type { InvoiceLine, Party, VatLine } from './types'

export interface UblInvoiceData {
  ettn?: string
  no: string
  date: string
  scenario?: string
  type?: string
  currency: string
  seller: Party
  buyer: Party
  lineTotal: number
  discountTotal?: number
  vat: VatLine[]
  taxInclusive: number
  payable: number
  withholding?: number
  /** G.V. / K.V. stopajı (vergi kodu 0003 / 0011) */
  incomeTaxWithholding?: number
  otherTaxes?: number
  lines: InvoiceLine[]
  notes: string[]
}

/** 0003: gelir vergisi stopajı, 0011: kurumlar vergisi stopajı */
const STOPAJ_CODES = new Set(['0003', '0011'])

const ARRAY_TAGS = new Set([
  'InvoiceLine',
  'TaxTotal',
  'TaxSubtotal',
  'WithholdingTaxTotal',
  'PartyIdentification',
  'Note',
  'AllowanceCharge',
  'Invoice',
])

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@_',
  removeNSPrefix: true,
  parseTagValue: false,
  parseAttributeValue: false,
  trimValues: true,
  isArray: (name) => ARRAY_TAGS.has(name),
})

type Node = Record<string, any>

function val(x: unknown): string | undefined {
  if (x === undefined || x === null) return undefined
  if (typeof x === 'object') {
    const t = (x as Node)['#text']
    return t === undefined ? undefined : String(t).trim()
  }
  return String(x).trim()
}

function num(x: unknown): number | undefined {
  const v = val(x)
  return v === undefined ? undefined : parseMachineNumber(v)
}

function arr<T = Node>(x: unknown): T[] {
  if (x === undefined || x === null) return []
  return Array.isArray(x) ? (x as T[]) : [x as T]
}

function partyOf(partyWrapper: Node | undefined): Party {
  const party: Node | undefined = partyWrapper?.Party
  if (!party) return { id: '' }
  let id = ''
  for (const pid of arr(party.PartyIdentification)) {
    const idNode = pid.ID
    const scheme = typeof idNode === 'object' ? String(idNode['@_schemeID'] ?? '').toUpperCase() : ''
    const v = (val(idNode) ?? '').replace(/\D/g, '')
    if ((scheme === 'VKN' || scheme === 'TCKN') && (v.length === 10 || v.length === 11)) {
      id = v
      break
    }
    if (!id && (v.length === 10 || v.length === 11) && !scheme) id = v
  }
  const orgName = val(party.PartyName?.Name)
  const person = party.Person
  const personName = person
    ? collapseSpaces([val(person.FirstName), val(person.MiddleName), val(person.FamilyName)].filter(Boolean).join(' '))
    : undefined
  const name = orgName || personName || undefined
  return { id, name }
}

/** XML içindeki (zarf içindekiler dahil) tüm Invoice düğümlerini bulur. */
function findInvoices(node: unknown, out: Node[] = [], depth = 0): Node[] {
  if (!node || typeof node !== 'object' || depth > 12) return out
  for (const [k, v] of Object.entries(node as Node)) {
    if (k === 'Invoice') {
      for (const inv of arr(v)) out.push(inv)
    } else if (typeof v === 'object') {
      findInvoices(v, out, depth + 1)
    }
  }
  return out
}

function mapInvoice(inv: Node): UblInvoiceData | undefined {
  const no = val(inv.ID)
  const date = val(inv.IssueDate)
  if (!no || !date) return undefined

  const vatMap = new Map<number, VatLine>()
  let otherTaxes = 0
  let stopaj = 0
  for (const tt of arr(inv.TaxTotal)) {
    for (const st of arr(tt.TaxSubtotal)) {
      const code = val(st.TaxCategory?.TaxScheme?.TaxTypeCode)
      const amount = num(st.TaxAmount) ?? 0
      if (code === '0015' || (!code && st.Percent !== undefined)) {
        const rate = round2(num(st.Percent) ?? 0)
        const base = num(st.TaxableAmount) ?? 0
        const cur = vatMap.get(rate) ?? { rate, base: 0, amount: 0 }
        cur.base = round2(cur.base + base)
        cur.amount = round2(cur.amount + amount)
        vatMap.set(rate, cur)
      } else if (code && STOPAJ_CODES.has(code)) {
        stopaj += amount
      } else {
        otherTaxes += amount
      }
    }
  }

  // KDV tevkifatı; stopaj kodlu alt toplamlar (G.V. / K.V. stopajı) ayrı tutulur
  let withholding = 0
  for (const wt of arr(inv.WithholdingTaxTotal)) {
    const subs = arr(wt.TaxSubtotal)
    if (!subs.length) {
      withholding += num(wt.TaxAmount) ?? 0
      continue
    }
    for (const st of subs) {
      const code = val(st.TaxCategory?.TaxScheme?.TaxTypeCode)
      if (code && STOPAJ_CODES.has(code)) stopaj += num(st.TaxAmount) ?? 0
      else withholding += num(st.TaxAmount) ?? 0
    }
  }

  const lmt: Node = inv.LegalMonetaryTotal ?? {}
  const lines: InvoiceLine[] = arr(inv.InvoiceLine).map((l) => {
    const kdv = arr(l.TaxTotal)
      .flatMap((t) => arr(t.TaxSubtotal))
      .find((s) => val(s.TaxCategory?.TaxScheme?.TaxTypeCode) === '0015' || s.Percent !== undefined)
    const qtyNode = l.InvoicedQuantity
    return {
      name: collapseSpaces([val(l.Item?.Name), val(l.Item?.Description)].filter(Boolean).join(' - ')),
      quantity: num(qtyNode),
      unit: typeof qtyNode === 'object' ? qtyNode['@_unitCode'] : undefined,
      unitPrice: num(l.Price?.PriceAmount),
      amount: num(l.LineExtensionAmount),
      vatRate: kdv ? num(kdv.Percent) : undefined,
      vatAmount: kdv ? num(kdv.TaxAmount) : undefined,
    }
  })

  return {
    ettn: val(inv.UUID)?.toLowerCase(),
    no: no.toUpperCase(),
    date: date.slice(0, 10),
    scenario: val(inv.ProfileID)?.toUpperCase(),
    type: val(inv.InvoiceTypeCode)?.toUpperCase(),
    currency: (val(inv.DocumentCurrencyCode) ?? 'TRY').toUpperCase(),
    seller: partyOf(inv.AccountingSupplierParty),
    buyer: partyOf(inv.AccountingCustomerParty),
    lineTotal: num(lmt.LineExtensionAmount) ?? 0,
    discountTotal: num(lmt.AllowanceTotalAmount),
    vat: [...vatMap.values()].sort((a, b) => b.rate - a.rate),
    taxInclusive: num(lmt.TaxInclusiveAmount) ?? 0,
    payable: num(lmt.PayableAmount) ?? 0,
    withholding: withholding ? round2(withholding) : undefined,
    incomeTaxWithholding: stopaj ? round2(stopaj) : undefined,
    otherTaxes: otherTaxes ? round2(otherTaxes) : undefined,
    lines,
    notes: arr(inv.Note)
      .map((n) => val(n))
      .filter((n): n is string => !!n),
  }
}

export function parseUblXml(xml: string): UblInvoiceData[] {
  const doc = parser.parse(xml)
  return findInvoices(doc)
    .map(mapInvoice)
    .filter((x): x is UblInvoiceData => !!x)
}
