// UBL-TR XML'in okunur görünümü için veri: taraflar (adres, vergi dairesi, iletişim), belge bilgileri, referanslar, kalemler,
// vergiler (tevkifat ve muafiyet gerekçeleri dahil), toplamlar, ödeme bilgileri ve notlar. Ayrıca faturanın içine gömülü XSLT
// şablonu (entegratörün / GİB'in fatura görünümü). Saf: DOM yok, testte örnek XML'lerle denenir.

import { XMLParser } from 'fast-xml-parser'
import { parseMachineNumber } from './money'
import { collapseSpaces } from './text'
import type { Invoice } from './types'

export interface ViewParty {
  name?: string
  ids: { scheme: string; value: string }[]
  taxOffice?: string
  address?: string
  phone?: string
  email?: string
  web?: string
}

export interface ViewLine {
  no?: string
  name: string
  description?: string
  quantity?: number
  unit?: string
  unitPrice?: number
  /** Satır iskontosu (tutar) ve oranı (%) */
  discount?: number
  discountRate?: number
  vatRate?: number
  vatAmount?: number
  amount?: number
  notes: string[]
}

export interface ViewTax {
  name: string
  code?: string
  rate?: number
  base?: number
  amount: number
  /** Tevkifat (WithholdingTaxTotal) */
  withholding?: boolean
  /** Muafiyet / istisna gerekçesi */
  reason?: string
}

export interface ViewField {
  label: string
  value: string
}

export interface ViewAmount {
  label: string
  value: number
  strong?: boolean
}

export interface UblView {
  no: string
  date: string
  time?: string
  scenario?: string
  type?: string
  ettn?: string
  currency: string
  exchangeRate?: number
  supplier: ViewParty
  customer: ViewParty
  references: ViewField[]
  lines: ViewLine[]
  taxes: ViewTax[]
  totals: ViewAmount[]
  payment: ViewField[]
  notes: string[]
}

const ARRAY_TAGS = new Set([
  'Invoice',
  'InvoiceLine',
  'TaxTotal',
  'TaxSubtotal',
  'WithholdingTaxTotal',
  'PartyIdentification',
  'Note',
  'AllowanceCharge',
  'AdditionalDocumentReference',
  'DespatchDocumentReference',
  'BillingReference',
  'PaymentMeans',
  'PaymentTerms',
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
    return t === undefined || String(t).trim() === '' ? undefined : String(t).trim()
  }
  const s = String(x).trim()
  return s || undefined
}

function num(x: unknown): number | undefined {
  const v = val(x)
  return v === undefined ? undefined : parseMachineNumber(v)
}

function arr<T = Node>(x: unknown): T[] {
  if (x === undefined || x === null) return []
  return Array.isArray(x) ? (x as T[]) : [x as T]
}

const attr = (x: unknown, name: string): string | undefined => (x && typeof x === 'object' ? val((x as Node)[`@_${name}`]) : undefined)

/** UN/ECE birim kodları → Türkçe kısaltma (bilinmeyen kod olduğu gibi) */
const UNITS: Record<string, string> = {
  C62: 'adet',
  NIU: 'adet',
  H87: 'adet',
  EA: 'adet',
  KGM: 'kg',
  GRM: 'g',
  TNE: 'ton',
  LTR: 'lt',
  MLT: 'ml',
  MTR: 'm',
  CMT: 'cm',
  MTK: 'm²',
  MTQ: 'm³',
  KWH: 'kWh',
  MWH: 'MWh',
  DAY: 'gün',
  MON: 'ay',
  ANN: 'yıl',
  HUR: 'saat',
  MIN: 'dk',
  PR: 'çift',
  SET: 'set',
  BX: 'kutu',
  PA: 'paket',
  PK: 'paket',
  KMT: 'km',
}

export const unitLabel = (code?: string) => (code ? (UNITS[code.toUpperCase()] ?? code) : undefined)

/** Ödeme şekli kodları (UN/ECE 4461) */
const PAYMENT_MEANS: Record<string, string> = {
  '1': 'Belirtilmemiş',
  '10': 'Nakit',
  '20': 'Çek',
  '23': 'Banka çeki',
  '30': 'Havale',
  '31': 'Havale / EFT',
  '42': 'Banka hesabına ödeme',
  '48': 'Kredi / banka kartı',
  '49': 'Otomatik ödeme',
  '97': 'Hesaptan mahsup',
  ZZZ: 'Diğer',
}

function party(wrapper: Node | undefined): ViewParty {
  const p: Node | undefined = wrapper?.Party
  if (!p) return { ids: [] }
  const ids = arr(p.PartyIdentification)
    .map((pid) => ({ scheme: (attr(pid.ID, 'schemeID') ?? '').toUpperCase(), value: val(pid.ID) ?? '' }))
    .filter((i) => i.value)
  const person = p.Person
  const personName = person ? collapseSpaces([val(person.Title), val(person.FirstName), val(person.MiddleName), val(person.FamilyName)].filter(Boolean).join(' ')) : ''
  const a: Node = p.PostalAddress ?? {}
  const street = collapseSpaces(
    [val(a.StreetName), val(a.BuildingName), val(a.BuildingNumber) && `No: ${val(a.BuildingNumber)}`, val(a.Room) && `D: ${val(a.Room)}`]
      .filter(Boolean)
      .join(' '),
  )
  const place = [val(a.PostalZone), val(a.CitySubdivisionName), val(a.CityName)].filter(Boolean).join(' ')
  const country = val(a.Country?.Name)
  const address = [street, place, country && !/^t(ü|u)rk/i.test(country) ? country : undefined].filter(Boolean).join(', ')
  const c: Node = p.Contact ?? {}
  return {
    name: val(p.PartyName?.Name) || personName || undefined,
    ids,
    taxOffice: val(p.PartyTaxScheme?.TaxScheme?.Name),
    address: address || undefined,
    phone: val(c.Telephone),
    email: val(c.ElectronicMail),
    web: val(p.WebsiteURI),
  }
}

function taxesOf(totals: Node[], withholding: boolean): ViewTax[] {
  const out: ViewTax[] = []
  for (const tt of totals) {
    for (const st of arr(tt.TaxSubtotal)) {
      const scheme: Node = st.TaxCategory?.TaxScheme ?? {}
      out.push({
        name: val(scheme.Name) ?? (withholding ? 'KDV tevkifatı' : 'Vergi'),
        code: val(scheme.TaxTypeCode),
        rate: num(st.Percent),
        base: num(st.TaxableAmount),
        amount: num(st.TaxAmount) ?? 0,
        withholding: withholding || undefined,
        reason: val(st.TaxCategory?.TaxExemptionReason) ?? val(st.TaxCategory?.TaxExemptionReasonCode),
      })
    }
  }
  return out
}

function line(l: Node): ViewLine {
  const kdv = arr(l.TaxTotal)
    .flatMap((t) => arr(t.TaxSubtotal))
    .find((s) => val(s.TaxCategory?.TaxScheme?.TaxTypeCode) === '0015' || s.Percent !== undefined)
  const discounts = arr(l.AllowanceCharge).filter((a) => val(a.ChargeIndicator) !== 'true')
  const discount = discounts.reduce((s, a) => s + (num(a.Amount) ?? 0), 0)
  const rate = discounts.length === 1 ? num(discounts[0].MultiplierFactorNumeric) : undefined
  const item: Node = l.Item ?? {}
  const extras = [val(item.BrandName) && `Marka: ${val(item.BrandName)}`, val(item.ModelName) && `Model: ${val(item.ModelName)}`]
  const code = val(item.SellersItemIdentification?.ID)
  return {
    no: val(l.ID),
    name: val(item.Name) ?? val(item.Description) ?? '—',
    description: [val(item.Name) && val(item.Description), code && `Kod: ${code}`, ...extras].filter(Boolean).join(' · ') || undefined,
    quantity: num(l.InvoicedQuantity),
    unit: unitLabel(attr(l.InvoicedQuantity, 'unitCode')),
    unitPrice: num(l.Price?.PriceAmount),
    discount: discount || undefined,
    // Oran 0,1 gibi ondalık da, 10 gibi yüzde de yazılabiliyor
    discountRate: rate === undefined ? undefined : rate <= 1 ? rate * 100 : rate,
    vatRate: kdv ? num(kdv.Percent) : undefined,
    vatAmount: kdv ? num(kdv.TaxAmount) : undefined,
    amount: num(l.LineExtensionAmount),
    notes: arr(l.Note)
      .map(val)
      .filter((n): n is string => !!n),
  }
}

function findInvoice(node: unknown, depth = 0): Node | undefined {
  if (!node || typeof node !== 'object' || depth > 12) return undefined
  for (const [k, v] of Object.entries(node as Node)) {
    if (k === 'Invoice') return arr(v)[0]
    if (typeof v === 'object') {
      const found = findInvoice(v, depth + 1)
      if (found) return found
    }
  }
  return undefined
}

const isXsltRef = (ref: Node) => {
  const obj = ref.Attachment?.EmbeddedDocumentBinaryObject
  return /^xslt?$/i.test(val(ref.DocumentType) ?? '') || /\.xslt?$/i.test(attr(obj, 'filename') ?? '')
}

/** UBL-TR faturanın okunur görünüm verisi (ilk fatura); fatura değilse null. */
export function ublView(xml: string): UblView | null {
  let doc: unknown
  try {
    doc = parser.parse(xml)
  } catch {
    return null
  }
  const inv = findInvoice(doc)
  const no = inv && val(inv.ID)
  if (!inv || !no) return null

  const references: ViewField[] = []
  const ref = (label: string, r: Node | undefined) => {
    const id = val(r?.ID)
    if (id) references.push({ label, value: [id, val(r?.IssueDate)].filter(Boolean).join(' · ') })
  }
  ref('Sipariş', inv.OrderReference)
  for (const d of arr(inv.DespatchDocumentReference)) ref('İrsaliye', d)
  for (const b of arr(inv.BillingReference)) ref('İlgili fatura', b.InvoiceDocumentReference)
  for (const a of arr(inv.AdditionalDocumentReference)) {
    if (isXsltRef(a)) continue
    const type = val(a.DocumentType) ?? val(a.DocumentTypeCode)
    ref(type ? `Ek belge (${type})` : 'Ek belge', a)
  }

  const lmt: Node = inv.LegalMonetaryTotal ?? {}
  const totals: ViewAmount[] = []
  const total = (label: string, x: unknown, strong?: boolean, keepZero = false) => {
    const v = num(x)
    if (v !== undefined && (v !== 0 || keepZero)) totals.push({ label, value: v, strong })
  }
  total('Mal / hizmet toplam tutarı', lmt.LineExtensionAmount, false, true)
  total('Toplam iskonto', lmt.AllowanceTotalAmount)
  total('Toplam artırım', lmt.ChargeTotalAmount)
  total('Vergiler hariç tutar', lmt.TaxExclusiveAmount)
  total('Vergiler dahil tutar', lmt.TaxInclusiveAmount, true, true)
  total('Yuvarlama', lmt.PayableRoundingAmount)
  total('Ödenecek tutar', lmt.PayableAmount, true, true)

  const payment: ViewField[] = []
  for (const pm of arr(inv.PaymentMeans)) {
    const code = val(pm.PaymentMeansCode)
    if (code) payment.push({ label: 'Ödeme şekli', value: PAYMENT_MEANS[code] ?? code })
    const due = val(pm.PaymentDueDate)
    if (due) payment.push({ label: 'Son ödeme tarihi', value: due })
    const iban = val(pm.PayeeFinancialAccount?.ID)
    if (iban) {
      const bank = val(pm.PayeeFinancialAccount?.FinancialInstitutionBranch?.FinancialInstitution?.Name) ?? val(pm.PayeeFinancialAccount?.FinancialInstitutionBranch?.Name)
      payment.push({ label: 'Hesap (IBAN)', value: [iban, bank].filter(Boolean).join(' · ') })
    }
    const channel = val(pm.PaymentChannelCode)
    if (channel) payment.push({ label: 'Ödeme kanalı', value: channel })
  }
  for (const pt of arr(inv.PaymentTerms)) {
    const note = val(pt.Note)
    if (note) payment.push({ label: 'Ödeme koşulu', value: note })
    const due = val(pt.PaymentDueDate)
    if (due) payment.push({ label: 'Vade', value: due })
  }

  return {
    no: no.toUpperCase(),
    date: (val(inv.IssueDate) ?? '').slice(0, 10),
    time: val(inv.IssueTime)?.slice(0, 5),
    scenario: val(inv.ProfileID)?.toUpperCase(),
    type: val(inv.InvoiceTypeCode)?.toUpperCase(),
    ettn: val(inv.UUID),
    currency: (val(inv.DocumentCurrencyCode) ?? 'TRY').toUpperCase(),
    exchangeRate: num(inv.PricingExchangeRate?.CalculationRate),
    supplier: party(inv.AccountingSupplierParty),
    customer: party(inv.AccountingCustomerParty),
    references,
    lines: arr(inv.InvoiceLine).map(line),
    taxes: [...taxesOf(arr(inv.TaxTotal), false), ...taxesOf(arr(inv.WithholdingTaxTotal), true)],
    totals,
    payment,
    notes: arr(inv.Note)
      .map(val)
      .filter((n): n is string => !!n),
  }
}

/** base64 → UTF-8 metin (tarayıcıda ve Node'da) */
function decodeBase64(b64: string): string {
  const bin = atob(b64.replace(/\s+/g, ''))
  const bytes = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
  return new TextDecoder('utf-8').decode(bytes).replace(/^﻿/, '')
}

/** Faturaya gömülü XSLT şablonu (entegratörün fatura görünümü); yoksa ya da çözülemezse null. */
export function embeddedXslt(xml: string): string | null {
  let doc: unknown
  try {
    doc = parser.parse(xml)
  } catch {
    return null
  }
  const inv = findInvoice(doc)
  if (!inv) return null
  for (const ref of arr(inv.AdditionalDocumentReference)) {
    if (!isXsltRef(ref)) continue
    const b64 = val(ref.Attachment?.EmbeddedDocumentBinaryObject)
    if (!b64) continue
    try {
      const text = decodeBase64(b64)
      if (/<xsl:stylesheet|<xsl:transform/.test(text)) return text
    } catch {
      // bozuk base64: sonraki eke bak
    }
  }
  return null
}

/** XML'i UBL olarak okunamayan belge (ör. e-SMM) için kayıtlı fatura bilgilerinden aynı görünüm. */
export function viewFromInvoice(inv: Invoice): UblView {
  return {
    no: inv.no,
    date: inv.date,
    scenario: inv.scenario,
    type: inv.type,
    ettn: inv.ettn,
    currency: inv.currency,
    supplier: { name: inv.seller.name, ids: inv.seller.id ? [{ scheme: inv.seller.id.length === 11 ? 'TCKN' : 'VKN', value: inv.seller.id }] : [] },
    customer: { name: inv.buyer.name, ids: inv.buyer.id ? [{ scheme: inv.buyer.id.length === 11 ? 'TCKN' : 'VKN', value: inv.buyer.id }] : [] },
    references: [],
    lines: (inv.lines ?? []).map((l) => ({ ...l, unit: unitLabel(l.unit), notes: [] })),
    taxes: [
      ...inv.vat.map((v) => ({ name: 'KDV', code: '0015', rate: v.rate, base: v.base, amount: v.amount })),
      ...(inv.withholding ? [{ name: 'KDV tevkifatı', amount: inv.withholding, withholding: true }] : []),
      ...(inv.incomeTaxWithholding ? [{ name: 'G.V. stopajı', code: '0003', amount: inv.incomeTaxWithholding, withholding: true }] : []),
      ...(inv.otherTaxes ? [{ name: 'Diğer vergiler', amount: inv.otherTaxes }] : []),
    ],
    totals: [
      { label: 'Mal / hizmet toplam tutarı', value: inv.lineTotal },
      ...(inv.discountTotal ? [{ label: 'Toplam iskonto', value: inv.discountTotal }] : []),
      { label: 'Vergiler dahil tutar', value: inv.taxInclusive, strong: true },
      ...(inv.rounding ? [{ label: 'Yuvarlama', value: inv.rounding }] : []),
      { label: 'Ödenecek tutar', value: inv.payable, strong: true },
    ],
    payment: [],
    notes: inv.note ? [inv.note] : [],
  }
}
