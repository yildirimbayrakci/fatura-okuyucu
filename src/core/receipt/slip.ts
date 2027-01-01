// Yazar kasa / POS cihazından fiş gibi basılmış e-Arşiv fatura (BİM, File, Pavo cihazları…). Alanlar satırlardan: unvan
// (ticari ek taşıyan satır), satıcı VKN (VKN / VDM / Vergi Dairesi satırı), belge no, tarih, ETTN, alıcı (çoğunlukla
// 11111111111 nihai tüketici), KDV tablosu (oran başına matrah / KDV / KDV dahil; Pavo'da KDV + toplam) ve ödenecek tutar.
// Oranlar tablodaki tutarlardan hesaplanır: "%" işareti OCR'da çoğunlukla "9" / "96" okunuyor. BİM fişlerinde tutar sütunu
// etiketlerden yarım satır yukarıda basıldığından "Ödenecek" satırında bir sonraki tutar okunabiliyor; toplam bu yüzden önce
// KDV tablosundan alınır.

import { finalizeInvoice, invoiceFromQr, invoiceKey } from '../build'
import { isValidEttn } from '../ids'
import { round2 } from '../money'
import type { QrInvoiceData } from '../qr'
import type { Invoice, InvoiceSource, Issue, VatLine } from '../types'
import { foldReceipt, groupRows, median, TOTAL_LABEL, type ReceiptRegion } from './layout'
import { amountsIn, cleanName, idCandidates, isAddress, OCR_DIGIT, VALID_RATES } from './parse'

export interface ParsedSlip {
  region: { x: number; y: number; w: number; h: number }
  rows: string[]
  sellerName?: string
  sellerId?: string
  buyerId?: string
  no?: string
  ettn?: string
  date?: string
  /** KDV tablosundan (ya da toplamlardan tek oran) */
  vat: VatLine[]
  vatTotal?: number
  total?: number
  items: string[]
  /** Kontrollerden geçmeyenler (belgeye uyarı olarak eklenir) */
  problems: string[]
}

interface Row {
  text: string
  fold: string
}

const TITLE = /(?:^|\bE\s*[-.]?\s*)AR\w{1,3}V\s*FATURA\b/
const NO_LABEL = /\b(?:FATURA|BELGE)\s*N[O0U]\b/
const NUMBER = /(?<![A-Z0-9])([A-Z0-9]{3})\s?(20[0-9OG]{2}[0-9OISBGZD]{9})(?![A-Z0-9])/
const BUYER = /M[UÜ]STER[I1]|N[I1]HA[I1]|TCKN\s*\/\s*VKN|ALICI/
const SELLER_ID = /\bVKN\b|\bV\s*D\s*[MN]?\b|VERG[I1]\s*DA[I1]RE|MUKELLEF/
const LEGAL = /\bA\s*\.?\s*[S$]\b|ANON[I1]M|L[I1]M[I1]TED|\bLTD\b|\bST[I1]\b|S[I1]RKET/
// Yıldan önceki nokta boşluk okunabiliyor: "10.09 2026 18 25"
const STRICT_DATE = /(\d{1,2})\s*[./-]\s*(\d{1,2})(?:\s*[./-]\s*|\s+)(20\d{2})(?!\d)/
const LOOSE_DATE = /(\d{1,2})\s*[./-]\s*(\d{1,2})\s*[./-]\s*20\d/

const ddmm = (d: number, m: number, y: string) =>
  d >= 1 && d <= 31 && m >= 1 && m <= 12 ? `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}` : undefined

/** "G099001782" -> "6099001782": rakam dizisinin başındaki harfe dönmüş rakam. */
const fixLeadingDigit = (s: string) => s.replace(/(?<![A-Za-z])[OGISBZD](?=\d{8,10}(?!\d))/g, (c) => OCR_DIGIT[c] ?? c)

/** Eksik okunmuş belge no ("RPQ202600000741": son hanesi fiş rulosunun kenar şeridinin altında kalmış) */
const PARTIAL_NUMBER = /(?<![A-Z0-9])([A-Z0-9]{3}\s?20\d{2}\d{4,8})(?![A-Z0-9])/

/** no: tam okunan belge no; partial: yalnız bir kısmı okunabildiyse o kısım (tahmin edilmez, kullanıcıya gösterilir) */
function belgeNo(rows: Row[]): { no?: string; partial?: string } {
  const read = (f: string) => {
    const m = NUMBER.exec(f)
    return m ? m[1] + [...m[2]].map((c) => OCR_DIGIT[c] ?? c).join('') : undefined
  }
  const labeled = rows.filter((r) => NO_LABEL.test(r.fold)).map((r) => r.fold.replace(/^.*?\b(?:FATURA|BELGE)\s*N[O0U]\b\s*[:.;]?\s*/, ' '))
  for (const f of labeled) {
    const n = read(f)
    if (n) return { no: n }
  }
  for (const r of rows) {
    if (/\bE[T1I][T1I]N(?![A-Z])/.test(r.fold)) continue
    const n = read(r.fold)
    if (n) return { no: n }
  }
  // Eksik hane nerede düştü bilinemez (ortadaki sıfırlardan biri ya da kesilen son hane): numara tahmin edilmez
  for (const f of labeled) {
    const m = PARTIAL_NUMBER.exec(f)
    if (m) return { partial: m[1].replace(/\s/g, '') }
  }
  return {}
}

function ettnOf(rows: Row[]): string | undefined {
  for (const r of rows) {
    // Etiket "ETIN" de okunabiliyor; numaraya yapışık olabilir ("ETTN93ebfb51-…")
    const label = /\bE[T1I][T1I]N(?![A-Z])/.exec(r.fold)
    if (!label) continue
    // İtalik "f" OCR'da "/" okunabiliyor ("3953/0353858")
    const hex = r.fold
      .slice(label.index + label[0].length)
      .replace(/(?<=[0-9A-F])\/(?=[0-9A-F])/g, 'F')
      .replace(/[^0-9A-F]/g, '')
    if (hex.length < 32) continue
    const h = hex.slice(0, 32).toLowerCase()
    const ettn = `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`
    if (isValidEttn(ettn)) return ettn
  }
  return undefined
}

/** KDV tablosu: başlık satırından ("KDV MATRAH KDV TUTAR KDV DAHİL", "KDV Oranı KDV Toplam") sonraki oran satırları. */
function vatTable(rows: Row[]): { lines: (VatLine & { gross: number })[]; ok: boolean } | undefined {
  const head = rows.findIndex((r) => /MATRAH|KDV\s*ORAN/.test(r.fold))
  if (head < 0) return undefined
  const lines: (VatLine & { gross: number })[] = []
  let ok = true
  for (const r of rows.slice(head + 1, head + 9)) {
    const a = amountsIn(r.fold)
    if (a.length < 2) break
    let base: number
    let amount: number
    let gross: number
    if (a.length >= 3 && Math.abs(a[a.length - 3] + a[a.length - 2] - a[a.length - 1]) <= 0.03) {
      ;[base, amount, gross] = a.slice(-3)
    } else {
      ;[amount, gross] = a.slice(-2)
      base = round2(gross - amount)
    }
    // Oran tutarlardan: basılı "%" çoğunlukla yanlış okunuyor
    const rate = amount === 0 ? 0 : VALID_RATES.find((p) => p > 0 && Math.abs(round2((base * p) / 100) - amount) <= Math.max(0.03, base * 0.001))
    if (rate === undefined || base <= 0) {
      ok = false
      continue
    }
    lines.push({ rate, base, amount, gross })
  }
  return lines.length ? { lines, ok } : undefined
}

function sellerOf(header: Row[]): { name?: string; id?: string } {
  let id: string | undefined
  for (const r of header) {
    if (BUYER.test(r.fold) || !SELLER_ID.test(r.fold)) continue
    id = idCandidates(fixLeadingDigit(r.text))[0]
    if (id) break
  }
  if (!id) {
    for (const r of header) {
      if (BUYER.test(r.fold) || /MERS[I1]S|TEL\b|GSM/.test(r.fold)) continue
      id = idCandidates(fixLeadingDigit(r.text)).find((x) => !/^(\d)\1+$/.test(x))
      if (id) break
    }
  }
  // Kontrol hanesi tutmayan numara da yazılır (belgede uyarılır; muhasebeci düzeltir): boş bırakmaktan iyidir
  if (!id) {
    const row = header.find((r) => !BUYER.test(r.fold) && SELLER_ID.test(r.fold) && /\d{10}/.test(fixLeadingDigit(r.fold)))
    id = row ? /(?<!\d)(\d{10,11})(?!\d)/.exec(fixLeadingDigit(row.fold))?.[1] : undefined
  }
  // Unvan: ticari ek taşıyan ilk satır (bir üstündeki devam satırıyla); yoksa başlık / adres olmayan ilk satır
  const plain = (r: Row) => !TITLE.test(r.fold) && !isAddress(r.fold) && !SELLER_ID.test(r.fold) && !/MERS[I1]S|\d{3}|\//.test(r.fold)
  const i = header.findIndex((r) => LEGAL.test(r.fold) && !TITLE.test(r.fold) && !SELLER_ID.test(r.fold))
  let name: string | undefined
  if (i >= 0) {
    const prev = header[i - 1]
    // "AMBAR TEKSTİL ÜRÜNLERİ VE" + "TURİZM TİC. VE SAN. A.Ş." (OCR "ÜRÜNLERIVE" diye birleştirebiliyor)
    name = prev && plain(prev) && /VE$/.test(prev.fold) ? `${prev.text} ${header[i].text}` : header[i].text
  } else {
    name = header.find((r) => plain(r) && /[A-Za-zÇĞİÖŞÜçğıöşü]{3}/.test(r.text))?.text
  }
  // "A.." -> "A.Ş." (OCR "Ş"yi düşürebiliyor)
  return { id, name: name ? cleanName(name).replace(/\bA\s*\.\s*\.?$/, 'A.Ş.') : undefined }
}

export function parseSlip(region: ReceiptRegion): ParsedSlip {
  const rows: Row[] = groupRows(region.boxes).map((bs) => {
    const text = bs.map((b) => b.text).join(' ')
    return { text, fold: foldReceipt(text) }
  })
  const H = median(region.boxes.map((b) => b.h))
  const p: ParsedSlip = {
    region: { x: Math.round(region.x1 - H), y: Math.round(region.y1 - H), w: Math.round(region.x2 - region.x1 + 2 * H), h: Math.round(region.y2 - region.y1 + 2 * H) },
    rows: rows.map((r) => r.text),
    vat: [],
    items: [],
    problems: [],
  }

  const no = belgeNo(rows)
  p.no = no.no
  if (no.partial) p.problems.push(`Belge no eksik okundu (${no.partial}…); fişten tamamlayın`)
  else if (!no.no) p.problems.push('Belge no okunamadı')
  p.ettn = ettnOf(rows)
  const noRow = rows.findIndex((r) => NO_LABEL.test(r.fold))
  const header = rows.slice(0, noRow >= 0 ? noRow : Math.min(rows.length, 10))
  const seller = sellerOf(header)
  p.sellerId = seller.id
  p.sellerName = seller.name

  // Tarih: ilk tam tarih; yıl okunamamışsa ("19.05.202016:37") gün / ay satırdan, yıl belge numarasından
  for (const r of rows) {
    const m = STRICT_DATE.exec(r.fold)
    if (m && (p.date = ddmm(Number(m[1]), Number(m[2]), m[3]))) break
  }
  if (!p.date && p.no) {
    for (const r of rows) {
      const m = LOOSE_DATE.exec(r.fold)
      if (m && (p.date = ddmm(Number(m[1]), Number(m[2]), p.no.slice(3, 7)))) break
    }
  }

  // Alıcı: "TCKN/VKN:11111111111-NİHAİ TÜKETİCİ", "Müşteri VKN/TCKN 11111111111"
  const buyerRow = rows.find((r) => BUYER.test(r.fold) && /VKN|TCKN|TUKET/.test(r.fold))
  if (buyerRow) {
    const ids = buyerRow.fold.match(/\d{10,11}/g) ?? []
    p.buyerId = ids.find((x) => x.length === 11 || x.length === 10) ?? (/1{4,}|N[I1]HA[I1]/.test(buyerRow.fold) ? '11111111111' : undefined)
  }

  // Toplamlar
  const firstTotal = rows.find((r) => TOTAL_LABEL.test(r.fold))
  const payable = rows.find((r) => /ODENECEK|KDV\s*DAH[I1]L\s*TUTAR/.test(r.fold))
  const vatRow = rows.find((r) => /TOPLAM\s*KDV|TOP\s*KDV/.test(r.fold))
  const last = (r?: Row) => {
    const a = r ? amountsIn(r.fold) : []
    return a.length ? a[a.length - 1] : undefined
  }
  const printedTotal = last(payable) ?? last(firstTotal)
  const printedVat = last(vatRow)
  const table = vatTable(rows)
  if (table?.ok) {
    p.vat = table.lines.map(({ rate, base, amount }) => ({ rate, base, amount }))
    p.total = round2(table.lines.reduce((s, l) => s + l.gross, 0))
    p.vatTotal = round2(table.lines.reduce((s, l) => s + l.amount, 0))
    // Basılı toplam tabloyu doğrulamalı; tutar sütunu kaymış olabileceğinden komşu satırlara da bakılır
    const near = [payable, firstTotal].flatMap((r) => {
      const i = r ? rows.indexOf(r) : -1
      return i < 0 ? [] : rows.slice(Math.max(0, i - 1), i + 2).flatMap((x) => amountsIn(x.fold))
    })
    if (near.length && !near.some((x) => Math.abs(x - p.total!) <= 0.02))
      p.problems.push(`Ödenecek tutar (${printedTotal ?? '?'}) KDV tablosunun toplamıyla (${p.total}) uyuşmuyor`)
  } else if (printedTotal !== undefined) {
    p.total = printedTotal
    p.vatTotal = printedVat
    if (printedVat !== undefined && printedTotal > printedVat) {
      const est = (printedVat / (printedTotal - printedVat)) * 100
      const rate = VALID_RATES.reduce((a, b) => (Math.abs(b - est) < Math.abs(a - est) ? b : a))
      const base = round2(printedTotal - printedVat)
      p.vat = [{ rate, base, amount: printedVat }]
    }
    p.problems.push('KDV tablosu okunamadı; KDV oranı toplamlardan hesaplandı, kontrol edin')
  }

  // Kalemler (kategori eşleştirmesi için): alıcı satırından toplamlara kadar tutarla biten, yazı içeren satırlar; sondaki
  // tutar ve oran ("%20", OCR'da "920" / "9620") atılır
  const from = buyerRow ? rows.indexOf(buyerRow) + 1 : noRow + 1
  const to = Math.min(...[firstTotal, vatRow].map((r) => (r ? rows.indexOf(r) : rows.length)))
  for (const r of rows.slice(Math.max(0, from), to)) {
    if (!amountsIn(r.fold).length || /\bX\b|ADET|KILO|\bAD\b/.test(r.fold)) continue
    const name = cleanName(
      r.text.replace(/\s*[*+]?\s*-?[\d.,]+\s*(?:TL)?\s*$/i, '').replace(/\s*(?:[%#&]\s*\d{1,3}|96?\s*0?\d{1,2}|0?\d{1,2})\s*[.,]?\s*$/, ''),
    )
    if (/[A-Za-zÇĞİÖŞÜçğıöşü]{3}/.test(name)) p.items.push(name)
  }
  if (p.total === undefined && firstTotal) totalFromItems(p, rows.slice(Math.max(0, from), to), firstTotal)
  return p
}

/** Kalem satırının sonu: oran ("%10"; OCR'da "9010", "3610", "%610", "420") + tutar */
const ITEM_END = /[A-Z]{3}.*\s([%#&$]?\d{0,2}?)(10|20)\s+[*+]?(\d{1,3}(?:[.,]\d{3})*[.,]\d{2})\s*(?:TL)?$/

/**
 * Toplam ve KDV satırları okunamadığında (buruşuk fiş: "TOPLAM 26390011" = "2.639,00 TL"): kalem satırlarının tutar toplamı
 * TOPLAM satırındaki rakamların içinde geçiyorsa toplam odur; KDV kalemlerin oranlarından hesaplanır. Oranı okunamayan kalem
 * varsa ya da toplam uyuşmazsa hiçbir şey yapılmaz.
 */
function totalFromItems(p: ParsedSlip, items: Row[], totalRow: Row) {
  const byRate = new Map<number, number>()
  for (const r of items) {
    // Tutarla bitmeyen satırlar (miktar x birim fiyat satırları) atlanır
    if (!/\d[.,]\d{2}\s*(?:TL)?$/.test(r.fold)) continue
    const m = ITEM_END.exec(r.fold)
    if (!m) return
    const rate = Number(m[2])
    byRate.set(rate, round2((byRate.get(rate) ?? 0) + amountsIn(m[3])[0]))
  }
  const sum = round2([...byRate.values()].reduce((s, x) => s + x, 0))
  // Satırın rakamları toplamla başlamalı (önünde bir fazla rakam olabilir: "*" "4" okunmuş)
  const digits = totalRow.fold.replace(/\D/g, '')
  const want = sum.toFixed(2).replace('.', '')
  if (!(sum >= 10) || !(digits.startsWith(want) || digits.slice(1).startsWith(want))) return
  p.total = sum
  p.vat = [...byRate.entries()].map(([rate, gross]) => {
    const base = round2((gross * 100) / (100 + rate))
    return { rate, base, amount: round2(gross - base) }
  })
  p.vatTotal = round2(p.vat.reduce((s, v) => s + v.amount, 0))
  p.problems.push(`Toplam satırı net okunamadı; toplam kalem tutarlarından (${sum}), KDV kalem oranlarından hesaplandı, kontrol edin`)
}

/** QR'deki GİB karekod verisi (fotoğrafta e-Arşiv bölgesinin içinde çözüldüyse) */
export interface SlipQr {
  data: QrInvoiceData
  raw: string
}

export function slipToInvoice(p: ParsedSlip, src: Omit<InvoiceSource, 'kind' | 'region'>, qr?: SlipQr): Invoice {
  const source: InvoiceSource = { ...src, kind: 'photo', region: p.region }
  const itemsText = p.items.join(' | ') || undefined
  if (qr) {
    const inv = invoiceFromQr(qr.data, qr.raw, undefined, undefined, source)
    // Unvan karekodda yok: fişin başlığından
    if (!inv.seller.name && p.sellerName && (!p.sellerId || p.sellerId === inv.seller.id)) inv.seller.name = p.sellerName
    inv.itemsText ??= itemsText
    inv.issues.push({ level: 'info', msg: 'Fotoğraftaki e-Arşiv fatura karekodundan okundu' })
    return inv
  }
  const issues: Issue[] = [
    { level: 'warn', msg: 'Karekod okunamadı; bilgiler fotoğraftaki yazılardan okundu, kontrol edin' },
    ...p.problems.map((msg) => ({ level: 'warn' as const, msg })),
  ]
  const sellerId = p.sellerId ?? ''
  const total = p.total ?? 0
  const key = p.no || p.ettn ? invoiceKey(p.ettn, sellerId, p.no ?? '') : ['EARSIV', sellerId || '?', p.date || '?', total].join('|')
  return finalizeInvoice({
    key,
    ettn: p.ettn,
    no: p.no ?? '',
    date: p.date ?? '',
    scenario: 'EARSIVFATURA',
    type: 'SATIS',
    currency: 'TRY',
    seller: { id: sellerId, name: p.sellerName },
    buyer: { id: p.buyerId ?? '' },
    lineTotal: round2(p.vat.reduce((s, v) => s + v.base, 0)),
    vat: p.vat,
    taxInclusive: total,
    payable: total,
    itemsText,
    source,
    issues,
  })
}
