// Araç satış sözleşmesi: noterde düzenlenen standart form, fotoğrafı çekilmiş olarak gelir. OCR satırlarından
// - tarih: sağ üstteki "Tarih: GG/AA/YYYY" (metindeki "... günü GG/AA/YYYY" ile karşılaştırılır),
// - belge no: başlığın sağına mavi mürekkeple basılan 5 haneli numara ("№ 20326"). Damga siyah yazıların üstüne bindiği
//   için ayrıca yalnız mavi mürekkebin okunduğu bir OCR yapılır (bölge: stampRegion, okuma: src/ocr/stamp.ts),
// - satış bedeli: "SATIŞ BEDELİ : 170.000,00 Yüzyetmişbin Türk Lirası" (rakamla yazılan yazıyla karşılaştırılır),
// - satıcı (sol sütun) ve alıcı (sağ sütun): ad soyad / unvan + TCKN / VKN (kalın, yan yana ya da alt alta).
// Vekiller ("VEKİLİ:") yok sayılır; birden çok satıcı varsa ("SATICILAR", "(1/4 Hisse) …") yalnız en üstteki alınır.
// Ad ve numara belgenin onay paragrafında da geçer ("… 10990013362 T.C. kimlik numaralı AHMET YILMAZ ile …"): numara
// okunamazsa oradan alınır, adın Türkçe harfleri oradan tamamlanır. Sözleşmede KDV yoktur: bedel %0 satırı olarak tutulur.

import { VEHICLE_SCENARIO, VEHICLE_TYPE } from './docTypes'
import { isValidTaxId } from './ids'
import { formatTr, parseTrWords, round2 } from './money'
import { foldReceipt, groupRows, median, toBoxes, type Box, type OcrLineIn } from './receipt/layout'
import type { Invoice, InvoiceSource, Issue, PhotoRegion } from './types'

export interface ContractParty {
  name?: string
  id?: string
}

export interface VehicleCheck {
  name: 'tarih' | 'belgeNo' | 'bedel' | 'satici' | 'alici'
  ok: boolean
  msg?: string
}

export interface ParsedVehicle {
  /** YYYY-MM-DD */
  date?: string
  /** Damgadaki 5 haneli belge no */
  no?: string
  plate?: string
  price?: number
  seller: ContractParty
  buyer: ContractParty
  checks: VehicleCheck[]
  /** Bilgi notları (ör. numara onay paragrafından alındı) */
  notes: string[]
  /** 0..1: geçen kontrollerin oranı */
  confidence: number
  rows: string[]
}

export interface ContractOcr {
  width: number
  height: number
  lines: OcrLineIn[]
}

// ---------------------------------------------------------------- tanıma

/** "SATIŞ BEDELİ" etiketi; OCR Ş'yi atabilir ("SATI BEDELI") */
const PRICE_LABEL = /SAT[I1]\S?\s*BEDEL\S*/
// Taraf etiketleri; etiketin yanına telefon numarası basılmış olabilir ("ALICI5362776649")
const SELLER_LABEL = /^SATICI(LAR)?\W*(?:\d[\d\s]{6,})?$/
const BUYER_LABEL = /^ALICI(LAR)?\W*(?:\d[\d\s]{6,})?$/

const SIGNALS = [/ARAC\s*SATIS/, /SATIS\s*SOZLESME/, PRICE_LABEL, /PLAKA\s*N[O0]/, /SASI\s*N[O0]/, /MOTOR\s*N[O0]/, /KASKO/, SELLER_LABEL, BUYER_LABEL]

/** Fotoğraf bir araç satış sözleşmesi mi (başlık ve alan etiketlerinden en az dördü okunduysa). */
export function isVehicleContract(lines: OcrLineIn[]): boolean {
  const folds = toBoxes(lines).map((b) => b.fold)
  return SIGNALS.filter((re) => folds.some((f) => re.test(f))).length >= 4
}

const TITLE = /ARAC\s*SATIS|SATIS\s*SOZLESME/

/**
 * Belge no damgasının arandığı bölge (özgün fotoğraf pikselleri): başlığın ortasından sayfanın sağ kenarına, sağ üstteki
 * tarih satırından "PLAKA NO" satırının birkaç satır altına kadar. Damga eğik basılabilir, bölge bu yüzden geniş tutulur.
 */
export function stampRegion(ocr: ContractOcr): PhotoRegion | undefined {
  const boxes = toBoxes(ocr.lines)
  const title = boxes.find((b) => TITLE.test(b.fold))
  const plate = boxes.find((b) => /PLAKA\s*N[O0]/.test(b.fold))
  if (!title && !plate) return undefined
  const h = title?.h ?? plate!.h
  const tc = boxes.find((b) => /TURKIYE|CUMHURIYET/.test(b.fold) && (!title || b.cy < title.cy))
  const date = boxes.find((b) => /^TARIH\b/.test(b.fold) && (!title || b.cy < title.y2))
  const x = Math.max(0, Math.round(tc ? tc.cx : title ? (title.x1 + title.x2) / 2 : ocr.width * 0.45))
  const y = Math.max(0, Math.round(date ? date.y1 : title ? title.y1 - 3 * h : plate!.y1 - 6 * h))
  const bottom = Math.min(ocr.height, Math.round(plate ? plate.y1 + 5 * plate.h : title!.y2 + 6 * h))
  if (bottom - y < h || ocr.width - x < 4 * h) return undefined
  return { x, y, w: ocr.width - x, h: bottom - y }
}

// ---------------------------------------------------------------- belge no (damga)

export interface StampRead {
  digits: string
  /** Önünde "№" / "No" işareti okundu */
  prefix: boolean
  /** Soluk damgadan tahmin (src/ocr/stamp.ts son çare okuması): kesin sayılmaz */
  guess?: boolean
}

const PREFIX_ONLY = /^(?:N|№)[oOº°.]?$/

/**
 * Bir okumadaki satırlardan damga numarası. "№" çoğu kez "N" + bir rakam ("N520326", "N639497") olarak okunur;
 * damganın köşeli kapanışı "]" ya da "1" gelebilir. En çok 5 haneye yakın satır seçilir.
 */
export function readStamp(lines: { text: string; x: number; guess?: boolean }[]): StampRead | undefined {
  const sorted = [...lines].sort((a, b) => a.x - b.x)
  let best: StampRead | undefined
  const rank = (r: StampRead) => (r.digits.length === 5 ? 0 : r.digits.length === 6 ? 1 : r.digits.length === 7 ? 2 : 3 + Math.abs(r.digits.length - 5))
  sorted.forEach((l, i) => {
    const t = l.text.replace(/\s+/g, '')
    // Tarih / yevmiye satırları ve uzun sayılar damga değildir
    if (/\d{1,2}[./]\d{1,2}[./]\d{4}|TARIH|YEV/i.test(t)) return
    const m = /(?:N|№)[oOº°.]?(\d{2,})/.exec(t)
    let r: StampRead | undefined
    if (m) r = { digits: m[1], prefix: true }
    else {
      const run = (t.match(/\d+/g) ?? []).sort((a, b) => b.length - a.length)[0]
      if (run) r = { digits: run, prefix: i > 0 && PREFIX_ONLY.test(sorted[i - 1].text.replace(/\s+/g, '')) }
    }
    if (r && l.guess) r.guess = true
    if (!r || r.digits.length < 3 || r.digits.length > 7) return
    if (!best || rank(r) < rank(best)) best = r
  })
  return best
}

function stampCandidates(r: StampRead): string[] {
  const d = r.digits
  if (d.length === 5) return [d]
  // 6 hane: "№" işaretinin "o"su rakam okunmuş (öndeki fazla) ya da kapanış "1" okunmuş (sondaki fazla)
  if (d.length === 6) return r.prefix ? [d.slice(1), d.slice(0, 5)] : [d.slice(0, 5), d.slice(1)]
  if (d.length === 7) return [d.slice(1, 6)]
  return []
}

/**
 * 5 haneli belge no: önce mavi mürekkep okumasından (blue), olmazsa ilk okumadan (first). Fazla hane varsa diğer okuma
 * belirsizliği giderir. Mavi okumada damganın kapanışı "]" okunur, fazla rakam "№" işaretinin "o"sudur; ilk okumada ise
 * kapanış "1" de okunabilir, bu yüzden orada tahmin "kesin değil" sayılır.
 */
export function stampNumber(blue: StampRead | undefined, first: StampRead | undefined): { no?: string; sure: boolean; guess?: boolean } {
  for (const [r, other] of [
    [blue, first],
    [first, blue],
  ] as const) {
    if (!r) continue
    const c = stampCandidates(r)
    if (!c.length) continue
    // Soluk damgadan tahmin: ilk okuma aynı numarayı içermiyorsa kesin sayılmaz
    if (r.guess) return { no: c[0], sure: !!other?.digits.includes(c[0]), guess: true }
    if (r.digits.length === 5) return { no: c[0], sure: true }
    const confirmed = c.filter((x) => other?.digits.includes(x))
    if (confirmed.length === 1) return { no: confirmed[0], sure: true }
    return { no: c[0], sure: r === blue && r.prefix && r.digits.length === 6 }
  }
  return { sure: false }
}

// ---------------------------------------------------------------- alanlar

const DATE = String.raw`(\d{1,2})\s*[./-]\s*(\d{1,2})\s*[./-]\s*(20\d{2})`

function isoDate(d: string, m: string, y: string): string | undefined {
  const dd = Number(d)
  const mm = Number(m)
  if (mm < 1 || mm > 12 || dd < 1 || dd > 31) return undefined
  return `${y}-${String(mm).padStart(2, '0')}-${String(dd).padStart(2, '0')}`
}

const trDay = (iso: string) => iso.split('-').reverse().join('.')

/** "170.000,00" -> 170000 (binlik ayırıcı nokta ya da virgül olabilir). */
function amountAfter(s: string): { value: number; end: number } | undefined {
  const m = /(\d{1,3}(?:[.,]\s?\d{3})+|\d+)\s?[.,]\s?(\d{2})(?!\d)/.exec(s)
  if (!m) return undefined
  return { value: round2(Number(m[1].replace(/\D/g, '')) + Number(m[2]) / 100), end: m.index + m[0].length }
}

/** "... : 170.000,00 Yüzyetmişbin Türk Lirası Otuz Kuruş" -> rakamla ve (okunabildiyse) yazıyla tutar. */
function parsePrice(fold: string): { price?: number; words?: number } {
  const label = PRICE_LABEL.exec(fold)
  if (!label) return {}
  const rest = fold.slice(label.index + label[0].length)
  const a = amountAfter(rest)
  const tail = a ? rest.slice(a.end) : rest
  const lira = /^(.*?)T\s*U\s*R\s*K\s*L\s*[I1]\s*R\s*A\S*\s*(.*)$/.exec(tail)
  let words: number | undefined
  if (lira) {
    words = parseTrWords(lira[1])
    const kurus = /^(.*?)KURU/.exec(lira[2])
    if (words !== undefined && kurus) {
      const k = parseTrWords(kurus[1])
      if (k !== undefined && k < 100) words = round2(words + k / 100)
    }
  }
  return { price: a?.value, words }
}

/** "PLAKA NO : 06 CRH 205" -> "06CRH205" (il kodu + 1-3 harf + 2-5 rakam; aynı satıra damga rakamları binebilir). */
function parsePlate(fold: string): string | undefined {
  const m = /PLAKA\s*N[O0]\S*\s*[:;.]?\s*(\d{2})\s?([A-Z]{1,3})\s?(\d{2,5})(?![\dA-Z])/.exec(fold)
  return m ? m[1] + m[2] + m[3] : undefined
}

// OCR'ın Türkçe harf yerine verdiği aksanlı harfler (Ğ'nin kısası çoğu kez Č'nin şapkası okunur: "EROČLU")
const LETTER_FIX: Record<string, string> = {
  Í: 'İ',
  Ì: 'İ',
  Ï: 'İ',
  Ġ: 'Ğ',
  ġ: 'ğ',
  Č: 'Ğ',
  č: 'ğ',
  Ș: 'Ş',
  ș: 'ş',
  É: 'E',
  È: 'E',
  Ú: 'Ü',
  Ù: 'Ü',
  Ó: 'Ö',
  Ò: 'Ö',
}

function cleanName(s: string): string {
  let out = ''
  for (const ch of s) out += LETTER_FIX[ch] ?? ch
  return out
    .replace(/\s+/g, ' ')
    .replace(/^[\s:;,.\-|]+|[\s:;,\-|]+$/g, '')
    .trim()
}

const TURKISH = new Set([...'ÇĞİÖŞÜçğıöşü'])

/** Aynı adın farklı okumalarında (ör. imza bloğu ve onay paragrafı) Türkçe harfi olanı harf harf tercih eder. */
export function mergeNames(first: string, others: string[]): string {
  const same = others.filter((o) => o.length === first.length && foldReceipt(o) === foldReceipt(first))
  if (!same.length) return first
  let out = ''
  for (let i = 0; i < first.length; i++) {
    const alt = same.map((o) => o[i]).find((c) => TURKISH.has(c) && !TURKISH.has(first[i]))
    out += alt ?? first[i]
  }
  return out
}

const HISSE = /\(?\s*\d+\s*\/\s*\d+\s*h[iİıI1]sse\s*\)?/giu
const PHONE = /\(\s*0?\s*5\d{2}\s*\d{3}\s*\d{2}\s*\d{2}\s*\)|(?<!\d)0?5\d{2}\s+\d{3}\s+\d{2}\s+\d{2}(?!\d)/g
const ADDRESS = /\b(MAH|MAHALLES\w*|SK|SOK|SOKAK|CAD|CADDES\w*|BULVAR\w*|BLV|KAT|DAIRE|APT|NO\s*:)\b/
const VEKIL = /VEK[I1]L/

/** Sütundaki satırlardan ilk taraf: kimlik numarasına kadar olan satırlar ad / unvan, numaradan sonrası adres. */
export function firstParty(rows: string[]): ContractParty {
  const nameParts: string[] = []
  for (const row of rows.slice(0, 4)) {
    const f = foldReceipt(row)
    if (VEKIL.test(f)) break
    const t = row.replace(HISSE, ' ').replace(PHONE, ' ')
    const ids = [...t.matchAll(/(?<!\d)\d{10,11}(?!\d)/g)]
    if (ids.length) {
      const hit = ids.find((m) => isValidTaxId(m[0])) ?? ids[0]
      const before = cleanName(t.slice(0, hit.index))
      if (before) nameParts.push(before)
      return { name: nameParts.join(' ') || undefined, id: hit[0] }
    }
    if (ADDRESS.test(f) && nameParts.length) break
    const name = cleanName(t)
    if (name) nameParts.push(name)
  }
  return { name: nameParts.slice(0, 2).join(' ') || undefined }
}

/** Onay paragrafındaki "<numara> T.C. kimlik numaralı <AD SOYAD> ile / isimli / adına" eşleri. */
export function bodyPairs(text: string): { id: string; name: string }[] {
  const re = /(\d{10,11})\s*(?:T\s*\.?\s*C\s*\.?|vergi)\s*kimlik\s*numara\S*\s+([^\d]{3,80}?)\s+(?:ile|isimli|ad[ıi]na)\b/giu
  return [...text.matchAll(re)].map((m) => ({ id: m[1], name: cleanName(m[2]) }))
}

/** Satıcı / alıcı sütunları: "SATICI(LAR)" ve "ALICI(LAR)" etiketlerinin altı, onay paragrafına kadar. */
function partyColumns(boxes: Box[]): { seller: Box[]; buyer: Box[] } | undefined {
  const label = (re: RegExp) => boxes.filter((b) => re.test(b.fold)).sort((a, b) => a.y1 - b.y1)[0]
  const s = label(SELLER_LABEL)
  const a = label(BUYER_LABEL)
  if (!s && !a) return undefined
  const H = median(boxes.map((b) => b.h))
  const labelY = Math.min(s?.cy ?? Infinity, a?.cy ?? Infinity)
  const below = boxes.filter((b) => b.cy > labelY + 0.5 * H)
  const left = s ? s.x1 - 3 * H : Math.min(...below.map((b) => b.x1))
  const right = Math.max(...below.map((b) => b.x2))
  const split = a ? a.x1 - H : s!.x1 + (right - s!.x1) / 2
  // Onay paragrafı: başlığından ya da tam genişlikli satırından tanınır (iki sütuna taşan adres satırı paragraf değildir)
  const end = below.find(
    (b) => /^(BU\s*ONAYLAMA|ONAYLAMA|DAYANAK)/.test(b.fold) || (b.x2 - b.x1 > 0.6 * (right - left) && !ADDRESS.test(b.fold)),
  )
  const body = below.filter((b) => b.x1 >= left && (!end || b.y1 < end.y1 - 0.3 * H))
  return {
    seller: s ? body.filter((b) => b.x1 < split - 0.5 * H) : [],
    buyer: a ? body.filter((b) => b.x1 >= split - 0.5 * H) : [],
  }
}

const rowTexts = (boxes: Box[]) => groupRows(boxes).map((r) => r.map((b) => b.text).join(' '))

function resolveParty(p: ContractParty, pairs: { id: string; name: string }[], role: string, notes: string[]): ContractParty {
  let { id, name } = p
  const sameName = (n: string) => !!name && foldReceipt(n) === foldReceipt(name)
  if (!id || !isValidTaxId(id)) {
    const hit = pairs.find((x) => isValidTaxId(x.id) && sameName(x.name))
    if (hit) {
      notes.push(`${role} TCKN/VKN'si onay paragrafından alındı (${hit.id})`)
      id = hit.id
    }
  }
  if (!name && id) name = pairs.find((x) => x.id === id)?.name
  if (name) name = mergeNames(name, pairs.filter((x) => x.id === id || sameName(x.name)).map((x) => x.name))
  return { id, name }
}

/**
 * Sözleşmenin alanları. stamp: yalnız mavi mürekkebin okunduğu damga bölgesi OCR'ı (yoksa ilk okumadaki satırlar
 * kullanılır; damga siyah yazıya bindiğinde belge no çoğu kez okunamaz).
 */
export function parseVehicleContract(ocr: ContractOcr, stamp?: OcrLineIn[]): ParsedVehicle {
  const boxes = toBoxes(ocr.lines)
  const rows = groupRows(boxes)
  const rowText = rows.map((r) => r.map((b) => b.text).join(' '))
  const rowFold = rows.map((r) => r.map((b) => b.fold).join(' '))
  const all = rowFold.join(' ')
  const notes: string[] = []
  const checks: VehicleCheck[] = []

  // Tarih: sağ üstteki "Tarih:" ve metindeki "... günü GG/AA/YYYY"
  const top = new RegExp(String.raw`\bTARIH\s*[:;.]?\s*` + DATE).exec(all)
  const topDate = top ? isoDate(top[1], top[2], top[3]) : undefined
  const dayDates = [...all.matchAll(new RegExp(String.raw`GUNU\s*` + DATE, 'g'))].map((m) => isoDate(m[1], m[2], m[3])).filter((d): d is string => !!d)
  const date = topDate ?? dayDates[0]
  if (!date) checks.push({ name: 'tarih', ok: false, msg: 'Sözleşme tarihi okunamadı' })
  else if (dayDates.length && !dayDates.includes(date))
    checks.push({ name: 'tarih', ok: false, msg: `Sağ üstteki tarih (${trDay(date)}) metindeki tarihten (${trDay(dayDates[0])}) farklı okundu` })
  else checks.push({ name: 'tarih', ok: true })

  // Belge no: mavi mürekkep okuması, sonra ilk okumada damga bölgesindeki satırlar
  const region = stampRegion(ocr)
  const inRegion = (l: OcrLineIn) => {
    if (!region) return false
    const cx = l.quad.reduce((s, p) => s + p[0], 0) / l.quad.length
    const cy = l.quad.reduce((s, p) => s + p[1], 0) / l.quad.length
    return cx >= region.x && cx <= region.x + region.w && cy >= region.y && cy <= region.y + region.h
  }
  const asRead = (ls: OcrLineIn[]) => readStamp(ls.map((l) => ({ text: l.text, x: Math.min(...l.quad.map((p) => p[0])), guess: l.guess })))
  const stampNo = stampNumber(stamp ? asRead(stamp) : undefined, asRead(ocr.lines.filter(inRegion)))
  if (!stampNo.no) checks.push({ name: 'belgeNo', ok: false, msg: 'Belge no (mavi damga) okunamadı' })
  else if (!stampNo.sure && stampNo.guess)
    checks.push({ name: 'belgeNo', ok: false, msg: `Belge no soluk damgadan tahmin edildi (${stampNo.no}); damgaya bakıp kontrol edin` })
  else if (!stampNo.sure) checks.push({ name: 'belgeNo', ok: false, msg: `Belge no damgadan kesin okunamadı (${stampNo.no}?)` })
  else checks.push({ name: 'belgeNo', ok: true })

  // Satış bedeli
  const priceRow = rowFold.find((f) => PRICE_LABEL.test(f))
  const { price, words } = priceRow ? parsePrice(priceRow) : {}
  if (price === undefined && words !== undefined) {
    checks.push({ name: 'bedel', ok: false, msg: `Satış bedeli rakamla okunamadı; yazıyla yazılandan alındı (${formatTr(words)})` })
  } else if (price === undefined) checks.push({ name: 'bedel', ok: false, msg: 'Satış bedeli okunamadı' })
  else if (words !== undefined && Math.abs(words - price) > 0.005)
    checks.push({ name: 'bedel', ok: false, msg: `Satış bedeli rakamla (${formatTr(price)}) ve yazıyla (${formatTr(words)}) farklı okundu` })
  else checks.push({ name: 'bedel', ok: true })

  const plateRow = rowFold.find((f) => /PLAKA\s*N[O0]/.test(f))
  const plate = plateRow ? parsePlate(plateRow) : undefined

  // Taraflar
  const cols = partyColumns(boxes)
  const pairs = bodyPairs(rowText.join(' '))
  const seller = resolveParty(cols ? firstParty(rowTexts(cols.seller)) : {}, pairs, 'Satıcının', notes)
  const buyer = resolveParty(cols ? firstParty(rowTexts(cols.buyer)) : {}, pairs, 'Alıcının', notes)
  for (const [name, p, role] of [
    ['satici', seller, 'Satıcı'],
    ['alici', buyer, 'Alıcı'],
  ] as const) {
    if (!p.id) checks.push({ name, ok: false, msg: `${role} TCKN/VKN okunamadı` })
    else if (!isValidTaxId(p.id)) checks.push({ name, ok: false, msg: `${role} TCKN/VKN (${p.id}) kontrol hanesi hatalı` })
    else if (!p.name) checks.push({ name, ok: false, msg: `${role} adı / unvanı okunamadı` })
    else checks.push({ name, ok: true })
  }

  return {
    date,
    no: stampNo.no,
    plate,
    price: price ?? words,
    seller,
    buyer,
    checks,
    notes,
    confidence: checks.filter((c) => c.ok).length / checks.length,
    rows: rowText,
  }
}

// ---------------------------------------------------------------- kayıt

/** Mükerrer kontrolü için anahtar (belge no damgadan en zor okunan alan olduğu için anahtarda yok). */
export function vehicleKey(date: string, sellerId: string, buyerId: string, plate: string | undefined, price: number): string {
  return ['ARAC', date || '?', sellerId || '?', buyerId || '?', plate ?? '', price].join('|')
}

const lineName = (plate?: string) => (plate ? `Araç satış bedeli (${plate})` : 'Araç satış bedeli')

export function vehicleToInvoice(p: ParsedVehicle, src: Omit<InvoiceSource, 'kind' | 'region'>): Invoice {
  const price = p.price ?? 0
  const issues: Issue[] = p.checks.filter((c) => !c.ok && c.msg).map((c) => ({ level: 'warn' as const, msg: c.msg! }))
  for (const n of p.notes) issues.push({ level: 'info', msg: n })
  issues.push({ level: 'info', msg: `Fotoğraftan okundu (güven %${Math.round(p.confidence * 100)}); kontrol edip onaylayın` })
  return {
    key: vehicleKey(p.date ?? '', p.seller.id ?? '', p.buyer.id ?? '', p.plate, price),
    no: p.no ?? '',
    date: p.date ?? '',
    scenario: VEHICLE_SCENARIO,
    type: VEHICLE_TYPE,
    currency: 'TRY',
    seller: { id: p.seller.id ?? '', name: p.seller.name },
    buyer: { id: p.buyer.id ?? '', name: p.buyer.name },
    lineTotal: price,
    vat: price > 0 ? [{ rate: 0, base: price, amount: 0 }] : [],
    taxInclusive: price,
    payable: price,
    lines: price > 0 ? [{ name: lineName(p.plate), amount: price, vatRate: 0 }] : [],
    itemsText: ['Araç satış sözleşmesi', p.plate].filter(Boolean).join(' | '),
    source: { ...src, kind: 'photo' },
    issues,
    vehicle: { plate: p.plate, confidence: p.confidence, rows: p.rows },
  }
}

export interface VehicleEdit {
  date: string
  no: string
  plate: string
  price: number
  seller: ContractParty
  buyer: ContractParty
}

/** Kullanıcının düzelttiği alanlarla sözleşmeyi günceller ve onaylı işaretler. Kayıt anahtarı değişmez. */
export function applyVehicleEdit(inv: Invoice, e: VehicleEdit): Invoice {
  const issues: Issue[] = []
  for (const [p, role] of [
    [e.seller, 'Satıcı'],
    [e.buyer, 'Alıcı'],
  ] as const) {
    if (!p.id) issues.push({ level: 'warn', msg: `${role} TCKN/VKN eksik` })
    else if (!isValidTaxId(p.id)) issues.push({ level: 'warn', msg: `${role} TCKN/VKN (${p.id}) kontrol hanesi hatalı` })
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(e.date)) issues.push({ level: 'warn', msg: 'Tarih eksik' })
  if (!e.no) issues.push({ level: 'warn', msg: 'Belge no eksik' })
  issues.push({ level: 'info', msg: 'Fotoğraftan okundu; kullanıcı tarafından kontrol edildi' })
  const plate = e.plate.trim().toUpperCase() || undefined
  return {
    ...inv,
    no: e.no,
    date: e.date,
    seller: { id: e.seller.id ?? '', name: e.seller.name || undefined },
    buyer: { id: e.buyer.id ?? '', name: e.buyer.name || undefined },
    lineTotal: e.price,
    vat: e.price > 0 ? [{ rate: 0, base: e.price, amount: 0 }] : [],
    taxInclusive: e.price,
    payable: e.price,
    lines: e.price > 0 ? [{ name: lineName(plate), amount: e.price, vatRate: 0 }] : [],
    itemsText: ['Araç satış sözleşmesi', plate].filter(Boolean).join(' | '),
    issues,
    vehicle: { ...(inv.vehicle ?? { confidence: 1 }), plate, reviewed: true },
  }
}
