// Yazar kasa (ÖKC) fişi alanlarını satırlardan çıkarma ve tutarlılık kontrolleri.
// Fiş düzeni mevzuatla belirlidir: başlık (unvan, adres, VD + VKN) -> tarih/saat/fiş no ->
// kalemler (%oran *tutar) -> KDV/TOPKDV -> TOPLAM -> ödeme -> (banka slibi) -> EKÜ NO / Z NO -> MF + sicil no.

import { isValidTckn, isValidVkn, repairTckn } from '../ids'
import { round2 } from '../money'
import { AMOUNT_RE, FIS_LABEL, foldReceipt, groupRows, median, TOTAL_LABEL, type Box, type ReceiptRegion } from './layout'

export interface ReceiptItem {
  name: string
  rate?: number
  amount: number
  quantity?: number
  unitPrice?: number
}

export interface ReceiptCheck {
  name: 'vergiNo' | 'tarih' | 'fisNo' | 'toplam' | 'kdv'
  ok: boolean
  msg?: string
}

export interface ParsedReceipt {
  region: { x: number; y: number; w: number; h: number }
  rows: string[]
  businessName?: string
  taxId?: string
  taxIdKind?: 'VKN' | 'TCKN'
  /** Vergi no kontrol hanesi tutmadığı için tek rakamı düzeltildiyse fişte okunan hali */
  taxIdRead?: string
  otherIds: string[]
  taxOffice?: string
  date?: string
  time?: string
  fisNo?: string
  zNo?: string
  ekuNo?: string
  deviceSerial?: string
  items: ReceiptItem[]
  discount?: number
  vatTotal?: number
  total?: number
  payments: { type: string; amount?: number }[]
  vatByRate: { rate: number; gross: number; base: number; amount: number }[]
  checks: ReceiptCheck[]
  /** 0..1 arası: geçen kontrollerin oranı. */
  confidence: number
}

export const VALID_RATES = [0, 1, 8, 10, 18, 20]

interface Row {
  text: string
  fold: string
  boxes: Box[]
}

function stripDateTime(s: string): string {
  return s.replace(/\d{1,2}\s*[./-]\s*\d{1,2}\s*[./-]\s*\d{4}/g, ' ').replace(/\b\d{1,2}\s*[:]\s*\d{2}(?:\s*[:]\s*\d{2})?\b/g, ' ')
}

export function amountsIn(s: string): number[] {
  const out: number[] = []
  const re = new RegExp(AMOUNT_RE.source, 'g')
  let m: RegExpExecArray | null
  const t = stripDateTime(s)
  while ((m = re.exec(t))) {
    const neg = m[1].startsWith('-')
    const int = Number(m[1].replace(/[-.,]/g, ''))
    out.push(round2((neg ? -1 : 1) * (int + Number(m[2]) / 100)))
  }
  return out
}

function lastAmount(s: string): number | undefined {
  const a = amountsIn(s)
  return a.length ? a[a.length - 1] : undefined
}

const DATE_RE = /(\d{1,2})\s*[./-]\s*(\d{1,2})\s*[./-]\s*(20\d{2})/
/** Ayırıcısı boşluğa dönmüş tarih: "19 07 2026" */
const DATE_SPACED = /(?<![\d.,])(\d{1,2})\s+(\d{1,2})\s+(20\d{2})(?!\d)/
/** İki haneli yıl: "TARİH: 22/07/26" (yalnız TARİH etiketli ya da saat yazan satırda) */
const DATE_SHORT = /(?<![\d.,])(\d{1,2})\s*[./-]\s*(\d{1,2})\s*[./-]\s*(\d{2})(?![\d.,])/

function parseDate(s: string): string | undefined {
  let m = DATE_RE.exec(s) ?? DATE_SPACED.exec(s)
  let year = m?.[3]
  if (!m && /TAR[I1]H|\b([01]?\d|2[0-3])\s*:\s*[0-5]\d/.test(s)) {
    m = DATE_SHORT.exec(s)
    if (m && Number(m[3]) >= 15 && Number(m[3]) <= 60) year = '20' + m[3]
    else m = null
  }
  if (!m || !year) return undefined
  const d = Number(m[1])
  const mo = Number(m[2])
  if (d < 1 || d > 31 || mo < 1 || mo > 12) return undefined
  return `${year}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`
}

export const OCR_DIGIT: Record<string, string> = { O: '0', o: '0', D: '0', I: '1', l: '1', i: '1', '|': '1', S: '5', s: '5', B: '8', Z: '2', G: '6' }

/** Satırdaki 10-11 haneli kimlik adayları; tek bir karakter hatası varsa kontrol hanesiyle düzeltilir. */
export function idCandidates(text: string): string[] {
  const out = new Set<string>()
  // Rakamla başlayan, harfe yapışık olmayan diziler ("VD 9099001980" içindeki "D" alınmasın)
  const tokens = text.match(/(?<![A-Za-z0-9])\d[\dOoIlSBZ|/ ]{8,15}[\dOoIl|](?![A-Za-z0-9])/g) ?? []
  for (const tok of tokens) {
    const compact = tok.replace(/ /g, '')
    if (!/\d{6}/.test(compact)) continue
    const mapped = [...compact].map((c) => (/\d/.test(c) ? c : (OCR_DIGIT[c] ?? '?'))).join('')
    for (const len of [10, 11]) {
      if (mapped.length !== len) continue
      const valid = len === 10 ? isValidVkn : isValidTckn
      if (!mapped.includes('?')) {
        if (valid(mapped)) out.add(mapped)
        continue
      }
      // Tek okunamayan karakter: kontrol hanesini sağlayan tek rakam varsa onu kullan
      if (mapped.split('?').length === 2) {
        const hits = '0123456789'
          .split('')
          .map((d) => mapped.replace('?', d))
          .filter(valid)
        if (hits.length === 1) out.add(hits[0])
      }
    }
  }
  return [...out]
}

const ADDRESS = /\b(MAH|MH|MAHALLES\w*|CAD|CD|CADDES\w*|SOK|SK|SOKAK\w*|BULV\w*|BLV|NO\s*[:.]|KAPI|APT|SITES\w*|OSB|PK|KAT)\b|\/\s*[A-Z]|\bTEL\b|GSM|FAKS|FAX/
/** İl adıyla biten satır adres satırıdır ("SINCAN ANKARA", "KONAK/ IZMIR"). */
const CITY_END =
  /\b(ADANA|ADIYAMAN|AFYON\w*|AGRI|AMASYA|ANKARA|ANTALYA|ARTVIN|AYDIN|BALIKESIR|BILECIK|BINGOL|BITLIS|BOLU|BURDUR|BURSA|CANAKKALE|CANKIRI|CORUM|DENIZLI|DIYARBAKIR|EDIRNE|ELAZIG|ERZINCAN|ERZURUM|ESKISEHIR|GAZIANTEP|GIRESUN|GUMUSHANE|HAKKARI|HATAY|ISPARTA|MERSIN|ISTANBUL|IZMIR|KARS|KASTAMONU|KAYSERI|KIRKLARELI|KIRSEHIR|KOCAELI|KONYA|KUTAHYA|MALATYA|MANISA|KAHRAMANMARAS|MARDIN|MUGLA|MUS|NEVSEHIR|NIGDE|ORDU|RIZE|SAKARYA|SAMSUN|SIIRT|SINOP|SIVAS|TEKIRDAG|TOKAT|TRABZON|TUNCELI|SANLIURFA|USAK|VAN|YOZGAT|ZONGULDAK|AKSARAY|BAYBURT|KARAMAN|KIRIKKALE|BATMAN|SIRNAK|BARTIN|ARDAHAN|IGDIR|YALOVA|KARABUK|KILIS|OSMANIYE|DUZCE)\s*\.?$/
export const isAddress = (fold: string) => ADDRESS.test(fold) || CITY_END.test(fold)
const FOOTERISH =/\bZ\s*N[O0U]\b|\bEK[U]\s*N[O0U]\b|\b[A-Z0-9]{2}\s?\d{8,10}\b|NUSHAS|SAKLAYINIZ|TEMASSIZ|ACQUIRER|BELGEY|YOKTUR|ISLEM|TUTAR KARS/
const PAYMENT = /NAKIT|KRED[I1]|KART|EFT|POS\b|HAVALE|KAREKOD|YEMEK|MULTINET|SODEXO|TICKET|SETCARD|PLUXEE|METROPOL|EDENRED|MOBIL ODEME|ONLINE ODEME/
/**
 * Fiş no: etiket (bkz. FIS_LABEL) + numara; numaradaki "0" OCR'da "O" / "C" / "D" okunabiliyor ("FI$ NO: C008"). "NO"
 * düşmüş olabilir ("FIS: C46"): o zaman iki nokta şart.
 */
const FIS_NO = new RegExp(`(?:${FIS_LABEL.source}|\\bF[I1]S\\s*(?=[:;]))\\s*[:;.]?\\s*([0-9OCD]{1,6})(?![0-9A-Z])`)
const fisNumber = (s: string) => {
  const raw = FIS_NO.exec(s)?.[1]
  return raw && /\d/.test(raw) ? String(Number(raw.replace(/[OCD]/g, '0'))) : undefined
}
const Z_NO = /\bZ\s*N[O0U]\b\s*[:;.]?\s*(\d{1,5})/
const EKU_NO = /\bEK[U]\s*N[O0U]\b\s*[:;.]?\s*(\d{1,5})/
const SERIAL = /\b([A-Z]{2})\s?(\d{8,10})\b/

function readRate(fold: string): { rate: number; index: number } | undefined {
  const m = /[%#&]\s*0?(\d{1,2})(?!\d)/.exec(fold)
  if (m && VALID_RATES.includes(Number(m[1]))) return { rate: Number(m[1]), index: m.index }
  // "%" okunamamışsa: tutarın solunda tek başına 1/8/10/18/20
  // ("/" da "%" okunmuş olabilir: "/10 2.000,00")
  const m2 = /[\s/]0?(1|8|10|18|20)\s+[*+'"]?\s*\d[\d.,]*[.,]\d{2}\s*$/.exec(' ' + fold)
  if (m2) return { rate: Number(m2[1]), index: Math.max(0, m2.index - 1) }
  return undefined
}

export function cleanName(s: string): string {
  return s
    .replace(/[*+%#&]+/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^[\s\-.:]+|[\s\-:]+$/g, '')
    .replace(/\$/g, 'Ş')
    .trim()
}

/** Fiş başındaki selam / teşekkür satırları (unvan değildir) */
const SLOGAN = /YINE\s*BEKLER|TESEKKUR|AFIYET\s*OLSUN|IYI\s*YOLCULUK|HOS\s*GELDIN|BIZI\s*TERCIH/
/** Ticari ekle biten baş kısım ("SHELL PETROL A.S." / "… LTD. STI.") */
const LEGAL_PREFIX = /^(.*?[A-Z].*?\b(?:A\s*\.?\s*[S$]\s*\.?|LTD\s*\.?\s*(?:ST[I1]\s*\.?)?|ST[I1]\s*\.?|L[I1]M[I1]TED\s*S[I1]RKET[I1]|ANON[I1]M\s*S[I1]RKET[I1]))(?=\s|$)/

/** Ticari ekle biten unvanın arkasına adres yazılmış satırda ("SHELL PETROL A.Ş. ŞEVKAT MAH.") unvan kısmı. */
function legalPrefix(row: Row): string | undefined {
  const m = LEGAL_PREFIX.exec(row.fold)
  if (!m || !isAddress(row.fold.slice(m[1].length).trim())) return undefined
  const name = cleanName(row.text.slice(0, textIndexOfFold(row.text, row.fold, m[1].length)))
  return /[A-Z]{3}/.test(foldReceipt(name)) ? name : undefined
}

function vatSplit(gross: number, rate: number) {
  const base = round2((gross * 100) / (100 + rate))
  return { rate, gross: round2(gross), base, amount: round2(gross - base) }
}

export function parseReceipt(region: ReceiptRegion): ParsedReceipt {
  const rowsB = groupRows(region.boxes)
  const rows: Row[] = rowsB.map((bs) => {
    const text = bs.map((b) => b.text).join(' ')
    return { text, fold: foldReceipt(text), boxes: bs }
  })
  const H = median(region.boxes.map((b) => b.h))
  const r: ParsedReceipt = {
    region: { x: Math.round(region.x1 - H), y: Math.round(region.y1 - H), w: Math.round(region.x2 - region.x1 + 2 * H), h: Math.round(region.y2 - region.y1 + 2 * H) },
    rows: rows.map((x) => x.text),
    otherIds: [],
    items: [],
    payments: [],
    vatByRate: [],
    checks: [],
    confidence: 0,
  }

  const totalIdx = rows.findIndex((x) => TOTAL_LABEL.test(x.fold) && !/ARA\s*TOP/.test(x.fold))
  // Tarih / fiş no satırı TOPLAM'ın üstünde aranır (alttaki banka slibinin tarihi kalemleri atlatmasın); bulunmazsa tarih
  // alttaki satırlardan alınır
  const above = (i: number) => totalIdx < 0 || i < totalIdx
  const dateIdx = rows.findIndex((x, i) => above(i) && parseDate(x.fold))
  const fisIdx = rows.findIndex((x, i) => above(i) && fisNumber(x.fold))
  const bodyStart = Math.max(dateIdx, fisIdx)
  const headerEnd = [dateIdx, fisIdx].filter((i) => i >= 0).reduce((a, b) => Math.min(a, b), totalIdx >= 0 ? totalIdx : rows.length)

  // Başlık: unvan + vergi kimliği
  const header = rows.slice(0, headerEnd)
  type Cand = { id: string; score: number }
  const cands: Cand[] = []
  header.forEach((row, i) => {
    const labeled = /\bV\s*\.?\s*D\b|VERG[I1]|DA[I1]R|\bVKN\b/.test(row.fold)
    const nextLabeled = header[i + 1] && /\bV\s*\.?\s*D\b|VERG[I1]/.test(header[i + 1].fold) && !/\d{6}/.test(header[i + 1].fold)
    const prevLabeled = header[i - 1] && /\bV\s*\.?\s*D\b|VERG[I1]/.test(header[i - 1].fold) && !/\d{6}/.test(header[i - 1].fold)
    const tc = /\bT\.?\s*C\b|TCKN/.test(row.fold)
    const phone = /\bTEL\b|GSM|FAKS|FAX/.test(row.fold)
    for (const id of idCandidates(row.text)) {
      let score = labeled ? 3 : nextLabeled || prevLabeled ? 2 : tc ? 1 : 0.5
      if (phone) score -= 2
      if (id.length === 10) score += 0.2
      cands.push({ id, score })
    }
    if (labeled && !r.taxOffice) {
      const off = /^(.*?)\s*(?:V\s*\.?\s*D\b|VERG[I1])/.exec(row.fold)?.[1]?.replace(/[^A-Z ]/g, '').trim()
      if (off && off.length >= 3 && !ADDRESS.test(off)) r.taxOffice = off
    }
  })
  cands.sort((a, b) => b.score - a.score)
  if (cands.length) {
    r.taxId = cands[0].id
    r.taxIdKind = cands[0].id.length === 10 ? 'VKN' : 'TCKN'
    r.otherIds = [...new Set(cands.slice(1).map((c) => c.id))].filter((id) => id !== r.taxId)
  } else {
    // Geçerli numara yok: vergi dairesi satırındaki 11 haneli numarada tek rakam hatası düzeltilebiliyorsa (uyarıyla) o
    for (const row of header) {
      if (!/\bV\s*\.?\s*D\b|VERG[I1]|DA[I1]R|\bVKN\b|TCKN/.test(row.fold) || /\bTEL\b|GSM|MERS[I1]S/.test(row.fold)) continue
      const read = /(?<!\d)\d{11}(?!\d)/.exec(row.fold.replace(/(\d) (?=\d)/g, '$1'))?.[0]
      const fixed = read && repairTckn(read)
      if (fixed) {
        r.taxId = fixed
        r.taxIdKind = 'TCKN'
        r.taxIdRead = read
        break
      }
    }
  }
  // Unvan: vergi satırından yukarı doğru adres/telefon satırları atlanır, üstündeki satırlar unvandır
  // (fişin üst kısmı katlanmış olabileceği için ilk satırlara güvenilmez).
  const isTaxRow = (row: Row) => /\bV\s*\.?\s*D\b|VERG[I1]|DA[I1]R/.test(row.fold) || idCandidates(row.text).length > 0
  let taxRow = -1
  header.forEach((row, i) => {
    if (isTaxRow(row)) taxRow = i
  })
  let i = taxRow >= 0 ? taxRow - 1 : Math.min(header.length, 3) - 1
  // Atlananlar: vergi / adres / numara satırları ve "YİNE BEKLERİZ" gibi selamlar (adresle vergi dairesi arasında olabiliyor);
  // ticari ekle biten unvanın arkasına adres yazılmış satır ("SHELL PETROL A.Ş. ŞEVKAT MAH.") atlanmaz
  const skip = (row: Row) => isTaxRow(row) || SLOGAN.test(row.fold) || ((isAddress(row.fold) || /\d{6}/.test(row.fold)) && !legalPrefix(row))
  while (i >= 0 && skip(header[i])) i--
  const nameRows: string[] = []
  for (; i >= 0 && nameRows.length < 3; i--) {
    if (FOOTERISH.test(header[i].fold)) break
    if (isAddress(header[i].fold)) {
      const name = legalPrefix(header[i])
      if (!name) break
      // Unvan bu satırdadır; altında toplanan satırlar adresin devamıdır ("ŞEHİT ÖMER HALİS DEMİR" + "BLV.NO:199")
      nameRows.splice(0, nameRows.length, name)
      continue
    }
    if (/[A-ZÇĞİÖŞÜ]{2}/i.test(header[i].text)) nameRows.unshift(cleanName(header[i].text))
  }
  if (nameRows.length) r.businessName = nameRows.join(' ')

  // Tarih, saat, fiş no
  const anyDate = dateIdx >= 0 ? dateIdx : rows.findIndex((x) => parseDate(x.fold))
  if (anyDate >= 0) r.date = parseDate(rows[anyDate].fold)
  const timeRow = rows.find((x, i) => (/SAAT/.test(x.fold) || i === dateIdx) && /\b([01]?\d|2[0-3])\s*[:.]\s*[0-5]\d/.test(stripDateDigits(x.fold)))
  if (timeRow) {
    const m = /\b([01]?\d|2[0-3])\s*[:.]\s*([0-5]\d)(?:\s*[:.]\s*([0-5]\d))?/.exec(stripDateDigits(timeRow.fold))
    if (m) r.time = `${m[1].padStart(2, '0')}:${m[2]}${m[3] ? ':' + m[3] : ''}`
  }
  if (fisIdx >= 0) r.fisNo = fisNumber(rows[fisIdx].fold)

  // Kalemler ve toplamlar
  let pendingName: string[] = []
  let pendingQty: { quantity: number; unitPrice: number } | undefined
  const bodyEnd = totalIdx >= 0 ? totalIdx : rows.length
  for (let i = Math.max(0, bodyStart + 1); i < bodyEnd; i++) {
    const row = rows[i]
    const f = row.fold
    if (/^(TOP\s*KDV|KDV|TOPLAM\s*KDV)\b/.test(f)) {
      r.vatTotal = lastAmount(f) ?? r.vatTotal
      continue
    }
    if (/ARA\s*TOP/.test(f)) continue
    if (/INDIRIM|ISKONTO|INDRM/.test(f)) {
      const a = lastAmount(f)
      if (a !== undefined) r.discount = round2((r.discount ?? 0) + Math.abs(a))
      continue
    }
    const qty = /(\d+(?:[.,]\d+)?)\s*(?:LT|KG|AD|ADET)?\s*[X×]\s*(\d[\d.,]*[.,]\d{2})/.exec(f)
    if (qty && !readRate(f)) {
      pendingQty = { quantity: Number(qty[1].replace(',', '.')), unitPrice: amountsIn(qty[2])[0] ?? 0 }
      continue
    }
    const amount = lastAmount(f)
    const rate = readRate(f)
    // 0,00: "5 000,00" gibi boşlukla ayrılmış binlik yanlış okunmuş; kalem sayılmaz (KDV toplamlardan hesaplanır)
    if (amount !== undefined && amount > 0 && rate) {
      let name = cleanName(row.text.slice(0, Math.max(0, textIndexOfFold(row.text, f, rate.index))))
      if (!/[A-ZÇĞİÖŞÜ]{2}/i.test(name)) name = pendingName.join(' ')
      r.items.push({ name: name || 'Kalem', rate: rate.rate, amount, ...(pendingQty ?? {}) })
      pendingName = []
      pendingQty = undefined
      continue
    }
    if (amount === undefined && /[A-ZÇĞİÖŞÜ]{3}/i.test(row.text)) pendingName = [...pendingName, cleanName(row.text)].slice(-2)
  }
  // KDV satırı TOPLAM'dan sonra da gelebilir (bazı cihazlar)
  if (r.vatTotal === undefined) {
    const kdvRow = rows.find((x, i) => i > bodyStart && /^(TOP\s*KDV|KDV)\b/.test(x.fold))
    if (kdvRow) r.vatTotal = lastAmount(kdvRow.fold)
  }
  if (totalIdx >= 0) r.total = lastAmount(rows[totalIdx].fold)

  // Ödeme (TOPLAM'dan sonraki ilk satırlar) ve alt bilgi
  for (let i = bodyEnd + 1; i < Math.min(rows.length, bodyEnd + 6); i++) {
    const f = rows[i].fold
    if (PAYMENT.test(f) && !/ISYERI|BANKASI|ACQUIRER|NUSHASI/.test(f)) {
      r.payments.push({ type: paymentType(f), amount: lastAmount(f) })
    }
  }
  for (const row of rows.slice(Math.max(0, bodyEnd))) {
    const z = Z_NO.exec(row.fold)
    if (z) r.zNo = String(Number(z[1]))
    const e = EKU_NO.exec(row.fold)
    if (e) r.ekuNo = String(Number(e[1]))
    const s = SERIAL.exec(row.fold.replace(/^[^A-Z0-9]*(MF|NF|HF|IF|F)\s+/, ''))
    if (s && !/ISYERI|BATCH|POS|STAN|ONAY|RRN|REF|AID/.test(row.fold)) r.deviceSerial = s[1] + s[2]
  }

  validate(r)
  return r
}

function stripDateDigits(s: string): string {
  return s.replace(/\d{1,2}\s*[./-]\s*\d{1,2}\s*[./-]\s*\d{4}/g, ' ')
}

/** Katlanmış metindeki konumu özgün metne yaklaşık olarak taşır (uzunluklar çoğunlukla aynıdır). */
function textIndexOfFold(text: string, fold: string, index: number): number {
  return Math.round((index / Math.max(1, fold.length)) * text.length)
}

function paymentType(f: string): string {
  if (/NAKIT/.test(f)) return 'Nakit'
  if (/KAREKOD/.test(f)) return 'Karekod'
  if (/HAVALE|EFT(?!-?POS)/.test(f)) return 'Havale/EFT'
  if (/YEMEK|MULTINET|SODEXO|TICKET|SETCARD|PLUXEE|METROPOL|EDENRED/.test(f)) return 'Yemek kartı'
  return 'Kart'
}

const near = (a: number, b: number, tol = 0.05) => Math.abs(a - b) <= tol

function validate(r: ParsedReceipt) {
  const itemSum = round2(r.items.reduce((s, i) => s + i.amount, 0))
  const net = round2(itemSum - (r.discount ?? 0))
  const payment = r.payments.find((p) => p.amount !== undefined)?.amount

  // TOPLAM: fişte yazan, kalem toplamı ve ödeme tutarından en az ikisi tutmalı.
  const cands = [r.total, r.items.length ? net : undefined, payment].filter((x): x is number => x !== undefined && x > 0)
  const agreeing = (v: number) => cands.filter((c) => near(c, v)).length
  let totalOk = false
  if (r.total !== undefined && agreeing(r.total) >= 2) totalOk = true
  else {
    const best = cands.find((c) => agreeing(c) >= 2)
    if (best !== undefined) {
      r.total = best
      totalOk = true
    }
  }
  if (r.total === undefined && cands.length) r.total = cands[0]
  r.checks.push({ name: 'toplam', ok: totalOk, msg: totalOk ? undefined : 'Toplam; kalem ve ödeme tutarlarıyla doğrulanamadı' })

  // KDV dağılımı: kalemlerden (indirim orantılı dağıtılır); kalem yoksa KDV/TOPLAM oranından
  const total = r.total ?? 0
  if (r.items.length && r.items.every((i) => i.rate !== undefined)) {
    const byRate = new Map<number, number>()
    for (const it of r.items) byRate.set(it.rate!, (byRate.get(it.rate!) ?? 0) + it.amount)
    const factor = itemSum > 0 && total > 0 ? total / itemSum : 1
    r.vatByRate = [...byRate.entries()].map(([rate, gross]) => vatSplit(gross * factor, rate)).sort((a, b) => b.rate - a.rate)
  } else if (total > 0 && r.vatTotal !== undefined && total > r.vatTotal) {
    const est = (r.vatTotal / (total - r.vatTotal)) * 100
    const rate = VALID_RATES.reduce((a, b) => (Math.abs(b - est) < Math.abs(a - est) ? b : a))
    r.vatByRate = [vatSplit(total, rate)]
  }
  // Tek oranlı fişte basılı KDV kullanılır: cihaz KDV'yi toplamdan yukarı yuvarlayarak hesaplar (704,25 → 117,38), matrahtan
  // hesaplanan bir kuruş farklı çıkabilir (117,37)
  const one = r.vatByRate.length === 1 ? r.vatByRate[0] : undefined
  if (one && r.vatTotal !== undefined && r.vatTotal > 0 && one.amount !== r.vatTotal && Math.abs(one.amount - r.vatTotal) <= 0.02)
    r.vatByRate = [{ ...one, amount: r.vatTotal, base: round2(one.gross - r.vatTotal) }]
  const vatCalc = round2(r.vatByRate.reduce((s, v) => s + v.amount, 0))
  let vatOk = false
  if (r.vatTotal !== undefined && r.vatByRate.length) vatOk = Math.abs(vatCalc - r.vatTotal) <= Math.max(0.05, 0.02 * r.items.length)
  else if (r.vatTotal === undefined && r.vatByRate.length && totalOk) {
    r.vatTotal = vatCalc
    vatOk = r.items.length > 0
  }
  r.checks.push({ name: 'kdv', ok: vatOk, msg: vatOk ? undefined : `KDV (${r.vatTotal ?? '?'}) kalem oranlarından hesaplananla (${vatCalc}) uyuşmuyor` })

  r.checks.push(
    !r.taxId
      ? { name: 'vergiNo', ok: false, msg: 'Vergi kimlik no okunamadı' }
      : r.taxIdRead
        ? { name: 'vergiNo', ok: false, msg: `Vergi no ${r.taxIdRead} okundu, kontrol hanesi tutmadığı için tek rakamı düzeltilerek ${r.taxId} alındı; kontrol edin` }
        : { name: 'vergiNo', ok: true },
  )
  const dateOk = !!r.date && Date.parse(r.date) <= Date.now() + 86_400_000 && r.date >= '2015-01-01'
  r.checks.push({ name: 'tarih', ok: dateOk, msg: dateOk ? undefined : 'Tarih okunamadı' })
  r.checks.push({ name: 'fisNo', ok: !!r.fisNo, msg: r.fisNo ? undefined : 'Fiş no okunamadı' })
  r.confidence = r.checks.filter((c) => c.ok).length / r.checks.length
}

/** Alanları değişmiş (ör. başka okumadan tamamlanmış) fişin kontrollerini ve güven puanını yeniden hesaplar. */
export function revalidate(r: ParsedReceipt): ParsedReceipt {
  const c: ParsedReceipt = { ...r, checks: [], vatByRate: [] }
  validate(c)
  return c
}
