// e-Serbest Meslek Makbuzu (e-SMM). Kaynaklar, en zengininden:
//  1. GİB e-SMM XML'i ("eArsivVeri" > "serbestMeslekMakbuz"): portaldan tek başına iner ya da PDF'in içine gömülüdür.
//  2. Karekod: GİB standardı (brutucret, gvstopaj, kdvtevkifat…) ya da bazı entegratörlerin kısa biçimi ("tur":"e-SMM", net, tahsilat).
//  3. PDF metin katmanı ("Brüt Ücret Tutarı", "G.V Stopaj Tutarı", "KDV Tevkifatı Tutarı", "Net Tutar"…).
// Tutarlar: brüt ücret (KDV hariç) + KDV = vergiler dahil; tahsil edilen = vergiler dahil − G.V. stopajı − KDV tevkifatı.
// Stopaj da KDV tevkifatı da olabilir ya da olmayabilir. Satıcı: makbuzu düzenleyen serbest meslek erbabı; alıcı: hizmeti alan.

import { XMLParser } from 'fast-xml-parser'
import { finalizeInvoice, invoiceKey } from './build'
import { SMM_SCENARIO, SMM_TYPE } from './docTypes'
import { isValidTaxId } from './ids'
import { formatTr, parseMachineNumber, parseTrAmount, round2 } from './money'
import { extractPairs, normalizeDate, normalizeKey } from './qr'
import { collapseSpaces } from './text'
import type { Invoice, InvoiceLine, InvoiceSource, Issue, Party, VatLine } from './types'

export interface SmmData {
  no?: string
  ettn?: string
  /** YYYY-MM-DD */
  date?: string
  currency?: string
  seller: Party
  buyer: Party
  /** Brüt ücret (KDV hariç hizmet bedeli) */
  gross?: number
  /** KDV oranlara göre; boşsa vatTotal kullanılır */
  vat: VatLine[]
  vatTotal?: number
  /** G.V. stopajı */
  stopaj?: number
  /** KDV tevkifatı */
  withholding?: number
  /** Net ücret (brüt − stopaj); yalnız kontrol için */
  netFee?: number
  /** Tahsil edilen (net) tutar */
  payable?: number
  lines: InvoiceLine[]
  notes: string[]
}

const KDV = '0015'
const GV_STOPAJ = '0003'
const KDV_TEVKIFAT = '9015'

const emptySmm = (): SmmData => ({ seller: { id: '' }, buyer: { id: '' }, vat: [], lines: [], notes: [] })

/** Tutardan oran: belgedeki oran yoksa (ya da 0 yazıyorsa) KDV / matrah; tama yakınsa tam sayıya yuvarlar. */
function rateFrom(rate: number | undefined, base: number, amount: number): number {
  if (rate && rate > 0) return round2(rate)
  if (!(base > 0) || !(amount > 0)) return 0
  const r = (amount * 100) / base
  return Math.abs(r - Math.round(r)) < 0.05 ? Math.round(r) : round2(r)
}

function groupVat(items: { rate: number; base: number; amount: number }[]): VatLine[] {
  const map = new Map<number, VatLine>()
  for (const it of items) {
    const cur = map.get(it.rate) ?? { rate: it.rate, base: 0, amount: 0 }
    cur.base = round2(cur.base + it.base)
    cur.amount = round2(cur.amount + it.amount)
    map.set(it.rate, cur)
  }
  return [...map.values()].sort((a, b) => b.rate - a.rate)
}

// ---------------------------------------------------------------- XML

type Node = Record<string, any>

const ARRAY_TAGS = new Set(['serbestMeslekMakbuz', 'malHizmet', 'vergi', 'notlar', 'not'])

const parser = new XMLParser({
  ignoreAttributes: true,
  removeNSPrefix: true,
  parseTagValue: false,
  trimValues: true,
  isArray: (name) => ARRAY_TAGS.has(name),
})

function val(x: unknown): string | undefined {
  if (x === undefined || x === null) return undefined
  if (typeof x === 'object') {
    const t = (x as Node)['#text']
    return t === undefined ? undefined : String(t).trim() || undefined
  }
  return String(x).trim() || undefined
}

function num(x: unknown): number | undefined {
  const v = val(x)
  return v === undefined ? undefined : parseMachineNumber(v)
}

function arr(x: unknown): Node[] {
  if (x === undefined || x === null) return []
  return Array.isArray(x) ? x : [x as Node]
}

/** Ağaçtaki tüm "key" düğümleri (zarf / rapor içindekiler dahil). */
function findAll(node: unknown, key: string, out: Node[] = [], depth = 0): Node[] {
  if (!node || typeof node !== 'object' || depth > 12) return out
  for (const [k, v] of Object.entries(node as Node)) {
    if (k === key) out.push(...arr(v))
    else if (typeof v === 'object') findAll(v, key, out, depth + 1)
  }
  return out
}

/** Tek başına ya da PDF'e gömülü XML bir e-SMM mi? (İptal / itiraz kayıtları değil.) */
export function isSmmXml(xml: string): boolean {
  return /<(?:[\w-]+:)?serbestMeslekMakbuz[\s>]/.test(xml)
}

function idOf(n: Node | undefined): string {
  return (val(n?.vkn) ?? val(n?.tckn) ?? val(n?.VKN) ?? val(n?.TCKN) ?? '').replace(/\D/g, '')
}

function taxes(vergiBilgisi: Node | undefined) {
  return arr(vergiBilgisi?.vergi).map((v) => ({
    code: val(v.vergiKodu) ?? '',
    base: num(v.matrah) ?? 0,
    amount: num(v.vergiTutari) ?? 0,
    rate: num(v.vergiOrani),
  }))
}

function sumCode(list: ReturnType<typeof taxes>, code: string): number | undefined {
  const found = list.filter((t) => t.code === code)
  return found.length ? round2(found.reduce((s, t) => s + t.amount, 0)) : undefined
}

function mapMakbuz(m: Node, mukellef: Node | undefined): SmmData {
  const d = emptySmm()
  d.no = val(m.makbuzNo)?.toUpperCase()
  d.ettn = val(m.ETTN ?? m.ettn)?.toLowerCase()
  d.date = val(m.belgeTarihi)?.slice(0, 10)
  d.currency = val(m.paraBirimi)?.toUpperCase()
  const sellerName = val(mukellef?.Name) ?? val(mukellef?.unvan) ?? collapseSpaces([val(mukellef?.adi), val(mukellef?.soyadi)].filter(Boolean).join(' '))
  d.seller = { id: idOf(mukellef), name: sellerName || undefined }

  const alici: Node | undefined = m.aliciBilgileri
  const person: Node | undefined = alici?.gercekKisi
  const company: Node | undefined = alici?.tuzelKisi
  const buyer = company ?? person
  const buyerName = val(company?.unvan) ?? val(person?.adiSoyadi) ?? collapseSpaces([val(person?.adi), val(person?.soyadi)].filter(Boolean).join(' '))
  d.buyer = { id: idOf(buyer), name: buyerName || undefined }

  const head = taxes(m.vergiBilgisi)
  const items = arr(m.malHizmetBilgisi?.malHizmet)
  const lineVat: { rate: number; base: number; amount: number }[] = []
  let lineStopaj = 0
  let lineWithholding = 0
  for (const it of items) {
    const t = taxes(it.vergiBilgisi)
    const amount = num(it.burutUcret ?? it.brutUcret)
    const kdv = t.find((x) => x.code === KDV)
    const rate = kdv ? rateFrom(kdv.rate, kdv.base || amount || 0, kdv.amount) : undefined
    if (kdv) lineVat.push({ rate: rate!, base: kdv.base || amount || 0, amount: kdv.amount })
    lineStopaj += sumCode(t, GV_STOPAJ) ?? 0
    lineWithholding += sumCode(t, KDV_TEVKIFAT) ?? 0
    d.lines.push({ name: collapseSpaces(val(it.ad) ?? ''), amount, vatRate: rate, vatAmount: kdv?.amount })
  }
  // Oranlar kalemlerde yazar (başlıktaki oran çoğu zaman 0.0); kalem yoksa başlıktan hesaplanır
  d.vat = lineVat.length
    ? groupVat(lineVat)
    : groupVat(head.filter((t) => t.code === KDV).map((t) => ({ rate: rateFrom(t.rate, t.base, t.amount), base: t.base, amount: t.amount })))
  d.stopaj = sumCode(head, GV_STOPAJ) ?? (round2(lineStopaj) || undefined)
  d.withholding = sumCode(head, KDV_TEVKIFAT) ?? (round2(lineWithholding) || undefined)
  d.gross = num(m.toplamTutar) ?? (d.lines.length ? round2(d.lines.reduce((s, l) => s + (l.amount ?? 0), 0)) : undefined)
  d.payable = num(m.odenecekTutar)
  d.notes = findAll(m.notlar, 'not')
    .map((n) => val(n))
    .filter((n): n is string => !!n)
  return d
}

/** e-SMM XML'indeki tüm makbuzlar (rapor biçiminde birden çok olabilir). */
export function parseSmmXml(xml: string): SmmData[] {
  const doc = parser.parse(xml)
  const mukellef = findAll(doc, 'mukellef')[0]
  return findAll(doc, 'serbestMeslekMakbuz')
    .map((m) => mapMakbuz(m, mukellef))
    .filter((d) => !!(d.no || d.ettn))
}

// ---------------------------------------------------------------- Karekod

export interface SmmQr {
  sellerId?: string
  buyerId?: string
  no?: string
  ettn?: string
  date?: string
  currency?: string
  gross?: number
  vatTotal?: number
  withholding?: number
  stopaj?: number
  netFee?: number
  payable?: number
}

/** e-SMM karekodu (GİB standardı ya da kısa biçim); başka bir karekodsa undefined. */
export function parseSmmQr(raw: string): SmmQr | undefined {
  const pairs = extractPairs(raw)
  if (!pairs) return undefined
  const q: SmmQr = {}
  let smm = false
  for (const [key, value] of Object.entries(pairs)) {
    const k = normalizeKey(key)
    const n = () => parseMachineNumber(value)
    if (k === 'tur' || k === 'belgeturu' || k === 'tip') smm ||= /smm|serbest/i.test(value)
    else if (k === 'vkntckn' || k === 'vkn' || k === 'tckn') q.sellerId = value.replace(/\D/g, '')
    else if (k === 'avkntckn' || k === 'alicivkntckn') q.buyerId = value.replace(/\D/g, '')
    else if (k === 'no' || k === 'belgeno' || k === 'makbuzno') q.no = value.trim().toUpperCase()
    else if (k === 'ettn' || k === 'uuid') q.ettn = value.trim().toLowerCase()
    else if (k === 'tarih' || k === 'belgetarihi') q.date = normalizeDate(value)
    else if (k === 'parabirimi') q.currency = value.trim().toUpperCase()
    else if (k === 'brutucret' || k === 'brut') (q.gross = n()), (smm = true)
    else if (k === 'kdvtutari' || k === 'kdv' || k === 'hesaplanankdv') q.vatTotal = n()
    else if (k === 'kdvtevkifat' || k === 'kdvtevkifati' || k === 'kdvtevkifattutari') q.withholding = n()
    else if (k === 'gvstopaj' || k === 'gvstopaji' || k === 'stopaj') (q.stopaj = n()), (smm = true)
    else if (k === 'netucret' || k === 'net') q.netFee = n()
    else if (k === 'tahsilat' || k === 'nettahsilat' || k === 'odenecek') q.payable = n()
  }
  if (!smm || !(q.no || q.ettn)) return undefined
  return q
}

// ---------------------------------------------------------------- PDF metni

const AMOUNT = String.raw`(\d{1,3}(?:\.\d{3})*,\d{2})`
const ETTN_RE = /ETTN\s*:?\s*([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i
const ID_RE = /\b(?:TCKN|VKN|T\.?C\.?\s*Kimlik\s*No|Vergi\s*(?:Kimlik\s*)?No)\s*:?\s*(\d{10,11})\b/i
/** Yazıyla tutar: "Yalnız #KırkBeşBin… TL#" */
const WORDS_RE = /^Yaln[ıi]z\s*#/i

/** Sayfa bir e-SMM mi? Başlık + brüt ücret birlikte aranır (karekodu okunamayan sayfalar için). */
export function isSmmPage(lines: string[]): boolean {
  const text = lines.join(' ')
  return /Serbest\s*Meslek\s*Makbuzu/i.test(text) && /Br[üu]t\s*[ÜU]cret/i.test(text)
}

function labelled(lines: string[], label: RegExp): number | undefined {
  for (const l of lines) {
    const m = new RegExp(label.source + String.raw`\s*:?\s*` + AMOUNT, 'i').exec(l)
    if (m) return parseTrAmount(m[1])
  }
  return undefined
}

/** "1 Avukatlık Hizmeti 45.500,00 TL %20,00 36.400,00 TL %20,00 [%50,00] 45.500,00 TL": brüt, [stopaj %], net, KDV %, [tevkifat %], tahsilat */
function parseItemRow(l: string): InvoiceLine | undefined {
  const m = new RegExp(String.raw`^\d{1,3}\s+(.+?)\s+` + AMOUNT + String.raw`\s*(?:TL|TRY)\b(.*)$`, 'i').exec(l)
  if (!m) return undefined
  const tokens = [...m[3].matchAll(new RegExp(String.raw`%\s*(\d{1,3}(?:,\d{1,2})?)|` + AMOUNT + String.raw`\s*(?:TL|TRY)?`, 'g'))].map((t) =>
    t[1] !== undefined ? { rate: parseTrAmount(t[1]) } : { amount: parseTrAmount(t[2]) },
  )
  const amountIdx = tokens.map((t, i) => ('amount' in t ? i : -1)).filter((i) => i >= 0)
  const rates = (from: number, to: number) => tokens.slice(from, to).filter((t) => 'rate' in t).map((t) => (t as { rate?: number }).rate ?? 0)
  // Net ücretten önceki oran stopaj oranıdır; net ücretten sonraki ilk oran KDV, ikincisi (varsa) tevkifat oranı
  const afterNet = amountIdx.length ? rates(amountIdx[0] + 1, amountIdx[1] ?? tokens.length) : rates(0, tokens.length)
  return { name: collapseSpaces(m[1]), amount: parseTrAmount(m[2]), vatRate: afterNet[0] }
}

/**
 * Kalem satırları. Uzun açıklama birkaç satıra bölünür ("1" / "Asliye mahkemelerinde takip edilen" / "davalar için 37.500,00 TL …"):
 * tablo başlığı ile toplamlar arasında, tutarla bitmemiş satır bir sonrakiyle birleştirilir. Tablo bulunamazsa satırlar tek tek denenir.
 */
function itemRows(lines: string[]): string[] {
  const head = lines.findIndex((l) => /Net\s*Tahsilat\s*$/i.test(l))
  const end = lines.findIndex((l, i) => i > head && /Br[üu]t\s*[ÜU]cret\s*(?:Tutar[ıi]|Toplam[ıi])/i.test(l))
  if (head < 0 || end < 0) return lines
  const rows: string[] = []
  for (const l of lines.slice(head + 1, end)) {
    const last = rows[rows.length - 1]
    if (last === undefined || (/(?:TL|TRY)$/i.test(last) && /^\d{1,3}(?:\s|$)/.test(l))) rows.push(l)
    else rows[rows.length - 1] = `${last} ${l}`
  }
  return rows
}

/** Metin katmanından e-SMM alanları (entegratör düzenine göre eksik kalabilir; karekod / XML ile tamamlanır). */
export function parseSmmText(rawLines: string[]): SmmData {
  const lines = rawLines.map((l) => l.trim()).filter(Boolean)
  const text = lines.join('\n')
  const d = emptySmm()
  d.no = /(?:Belge|Makbuz)\s*(?:Numaras[ıi]|No)\s*:?\s*([A-Z0-9]{8,20})\b/i.exec(text)?.[1]?.toUpperCase()
  const date = /(?:Düzenleme|Belge)\s*Tarihi\s*:?\s*(\d{1,2})[-./](\d{1,2})[-./](\d{4})/i.exec(text)
  if (date) d.date = `${date[3]}-${date[2].padStart(2, '0')}-${date[1].padStart(2, '0')}`
  d.ettn = ETTN_RE.exec(text)?.[1].toLowerCase()

  // Taraflar: "DÜZENLEYEN" ve "ALICI BİLGİLERİ" başlıklarının altındaki ilk satır ad, ilk TCKN/VKN numara
  const issuerAt = lines.findIndex((l) => /^D[ÜU]ZENLEYEN\b/i.test(l))
  const buyerAt = lines.findIndex((l) => /ALICI\s*B[İI]LG[İI]LER[İI]|^ALICI\b|H[İI]ZMET\s*ALAN/i.test(l))
  const partyIn = (from: number, to: number): Party => {
    if (from < 0) return { id: '' }
    const part = lines.slice(from + 1, to > from ? to : undefined)
    const id = part.map((l) => ID_RE.exec(l)?.[1]).find((x) => x && isValidTaxId(x)) ?? ''
    const name = part.find((l) => !ID_RE.test(l) && /\p{L}{2,}/u.test(l) && !/:/.test(l))
    return { id, name }
  }
  d.seller = partyIn(issuerAt, buyerAt)
  d.buyer = partyIn(buyerAt, lines.findIndex((l, i) => i > buyerAt && ETTN_RE.test(l)))
  if (!d.seller.id) {
    // Başlık yoksa: alıcı bölümünden önceki ilk geçerli numara
    const before = buyerAt >= 0 ? lines.slice(0, buyerAt) : lines
    d.seller.id = before.map((l) => ID_RE.exec(l)?.[1]).find((x) => x && isValidTaxId(x)) ?? ''
  }

  d.gross = labelled(lines, /Br[üu]t\s*[ÜU]cret\s*(?:Tutar[ıi]|Toplam[ıi])?/)
  d.vatTotal = labelled(lines, /^(?:Hesaplanan\s*)?KDV\s*(?:Tutar[ıi]|Toplam[ıi])/)
  d.stopaj = labelled(lines, /Stopaj[ıi]?\s*(?:Tutar[ıi])?/)
  d.withholding = labelled(lines, /Tevkifat[ıi]?\s*Tutar[ıi]/)
  d.netFee = labelled(lines, /Net\s*[ÜU]cret\s*(?:Tutar[ıi])?/)
  d.payable = labelled(lines, /^(?:Net\s*Tutar|Net\s*Tahsilat(?:\s*Tutar[ıi])?|Tahsil\s*Edilen\s*Tutar|Ödenecek\s*Tutar)/)

  d.lines = itemRows(lines)
    .map(parseItemRow)
    .filter((r): r is InvoiceLine => !!r)
  const rated = d.lines.filter((r) => r.vatRate !== undefined && r.amount !== undefined)
  if (rated.length) {
    d.vat = groupVat(rated.map((r) => ({ rate: r.vatRate!, base: r.amount!, amount: round2((r.amount! * r.vatRate!) / 100) })))
    // Tek oranda KDV, belgenin KDV toplamıdır (kuruş farkı olmasın)
    if (d.vat.length === 1 && d.vatTotal !== undefined) d.vat[0].amount = d.vatTotal
  }
  // Açıklamalar: toplamlardan sonraki satırlar (yazıyla tutar hariç)
  const endAt = lines.findIndex((l) => /^Net\s*Tutar\b/i.test(l))
  d.notes = endAt >= 0 ? lines.slice(endAt + 1).filter((l) => !WORDS_RE.test(l)) : []
  return d
}

// ---------------------------------------------------------------- Birleştirme

/** Önce gelenin dolu alanları geçerlidir (XML > karekod > metin). */
export function mergeSmm(...parts: (Partial<SmmData> | undefined)[]): SmmData {
  const d = emptySmm()
  const list = parts.filter((p): p is Partial<SmmData> => !!p)
  const first = <K extends keyof SmmData>(k: K): SmmData[K] | undefined => list.map((p) => p[k]).find((v) => v !== undefined && v !== '')
  d.no = first('no')
  d.ettn = first('ettn')
  d.date = first('date')
  d.currency = first('currency')
  d.gross = first('gross')
  d.vatTotal = first('vatTotal')
  d.stopaj = first('stopaj')
  d.withholding = first('withholding')
  d.netFee = first('netFee')
  d.payable = first('payable')
  d.vat = list.map((p) => p.vat).find((v) => v?.length) ?? []
  d.lines = list.map((p) => p.lines).find((v) => v?.length) ?? []
  d.notes = list.map((p) => p.notes).find((v) => v?.length) ?? []
  d.seller = { id: list.map((p) => p.seller?.id).find(Boolean) ?? '', name: list.map((p) => p.seller?.name).find(Boolean) }
  d.buyer = { id: list.map((p) => p.buyer?.id).find(Boolean) ?? '', name: list.map((p) => p.buyer?.name).find(Boolean) }
  return d
}

export function qrToSmm(q: SmmQr): Partial<SmmData> {
  return {
    no: q.no,
    ettn: q.ettn,
    date: q.date,
    currency: q.currency,
    seller: { id: q.sellerId ?? '' },
    buyer: { id: q.buyerId ?? '' },
    gross: q.gross,
    vatTotal: q.vatTotal,
    stopaj: q.stopaj,
    withholding: q.withholding,
    netFee: q.netFee,
    payable: q.payable,
  }
}

/** e-SMM -> Invoice. Makbuz no / ETTN ya da tutar yoksa undefined. */
export function smmToInvoice(d: SmmData, source: InvoiceSource, issues: Issue[] = []): Invoice | undefined {
  if (!(d.no || d.ettn)) return undefined
  const gross = d.gross ?? (d.lines.length ? round2(d.lines.reduce((s, l) => s + (l.amount ?? 0), 0)) : undefined)
  if (gross === undefined) return undefined
  const all: Issue[] = [...issues]
  let vat = d.vat
  const vatTotal = vat.length ? round2(vat.reduce((s, v) => s + v.amount, 0)) : (d.vatTotal ?? 0)
  if (!vat.length) {
    // Oran belgede yok: KDV / brüt ücretten hesaplanır
    const rate = rateFrom(undefined, gross, vatTotal)
    vat = [{ rate, base: gross, amount: vatTotal, derived: vatTotal > 0 ? true : undefined }]
  } else if (d.vatTotal !== undefined && Math.abs(vatTotal - d.vatTotal) > 0.05) {
    all.push({ level: 'warn', msg: `Kalemlerdeki KDV (${formatTr(vatTotal)}) belgedeki KDV tutarından (${formatTr(d.vatTotal)}) farklı` })
  }
  const stopaj = d.stopaj ? round2(d.stopaj) : undefined
  const withholding = d.withholding ? round2(d.withholding) : undefined
  const taxInclusive = round2(gross + vatTotal)
  const payable = d.payable ?? round2(taxInclusive - (stopaj ?? 0) - (withholding ?? 0))
  if (d.netFee !== undefined && Math.abs(d.netFee - (gross - (stopaj ?? 0))) > 0.05) {
    all.push({ level: 'warn', msg: `Net ücret (${formatTr(d.netFee)}) brüt ücret − stopajdan (${formatTr(round2(gross - (stopaj ?? 0)))}) farklı` })
  }
  const itemsText = [...d.lines.map((l) => l.name), ...d.notes.filter((n) => !WORDS_RE.test(n))].filter(Boolean).join(' | ')
  return finalizeInvoice({
    key: invoiceKey(d.ettn, d.seller.id, d.no ?? ''),
    ettn: d.ettn,
    no: d.no ?? '',
    date: d.date ?? '',
    scenario: SMM_SCENARIO,
    type: SMM_TYPE,
    currency: d.currency ?? 'TRY',
    seller: d.seller,
    buyer: d.buyer,
    lineTotal: gross,
    vat,
    taxInclusive,
    payable,
    withholding,
    incomeTaxWithholding: stopaj,
    lines: d.lines.length ? d.lines : undefined,
    itemsText: itemsText || undefined,
    source,
    issues: all,
  })
}

/** Tek başına e-SMM XML dosyası -> belgeler. */
export function invoicesFromSmmXml(xml: string, source: InvoiceSource): Invoice[] {
  return parseSmmXml(xml)
    .map((d) => smmToInvoice(d, { ...source }))
    .filter((x): x is Invoice => !!x)
}
