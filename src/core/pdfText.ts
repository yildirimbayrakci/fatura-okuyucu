// PDF metin katmanından fatura bilgisi çıkarma.
// e-Fatura / e-Arşiv PDF'lerinin çoğu GİB XSLT şablonlarından üretildiği için
// "Fatura No:", "ETTN:", "VKN:", "SAYIN", "Ödenecek Tutar" gibi etiketler ortaktır.
// Karekodu olmayan belgelerde (ör. GİB portalından alınan e-Arşivler) tüm bilgiler buradan okunur;
// karekodu olanlarda ise buradan sadece unvanlar ve kalem açıklamaları alınır.

import { parseTrAmount, round2 } from './money'
import { cleanText, collapseSpaces, foldTr } from './text'

export interface TextId {
  id: string
  kind: 'VKN' | 'TCKN'
  line: number
}

export interface TextInvoiceData {
  no?: string
  ettn?: string
  date?: string
  scenario?: string
  type?: string
  ids: TextId[]
  sellerId?: string
  buyerId?: string
  lineTotal?: number
  discountTotal?: number
  /** base: sayfada "KDV Matrahı (%20)" yazıyorsa */
  vat: { rate: number; amount: number; base?: number }[]
  withholding?: number
  taxInclusive?: number
  payable?: number
  currency?: string
  itemsText?: string
}

const ID_RE = /(?:VKN|TCKN|V\.K\.N\.?|T\.C\.K\.N\.?|T\.C\.\s*Kimlik\s*No|Vergi\s*(?:Kimlik|No))(?:\s*\/\s*(?:VKN|TCKN))?\s*[:：]?\s*(\d{10,11})(?!\d)/gi
/** Yalnız kimlik etiketi olan satır; numara alt satırdadır ("Vergi No" / "10990012372", Ödeal) */
const ID_LABEL_LINE_RE = /^\s*(?:VKN|TCKN|V\.K\.N\.?|T\.C\.K\.N\.?|T\.?\s*C\.?\s*Kimlik\s*No|Vergi\s*(?:Kimlik\s*)?No)(?:\s*\/\s*(?:VKN|TCKN))?\s*[:：]?\s*$/i

// Tarih içeren satır da taraf bloğu değildir ("12/08/2026 3624.00 Açık Hesap")
const TERMINATOR_RE =
  /^\s*SAYIN\b|Tarihi|Saati|Zaman[ıi]|Senaryo|Fatura\s*(?:Sıra\s*)?(?:No|Tipi)|FaturaSıra|ETTN|Özelleştirme|YALNIZ|IBAN|Not\s*:|Notlar|Açıklama|Sipariş|İrsaliye|Vade|Muhasebe|Hesap\s*Bilgi|Banka\s*Bilgi|^\s*#|\bTR\s?\d{2}(?:\s?\d{4}){2,}|\d,\d{2}\s*(?:TL|TRY)\b|^\s*Sıra\b|(?<!\d)\d{1,2}[-./]\d{1,2}[-./]\d{4}(?!\d)/i

/** Alıcı bloğunun başlığı: "SAYIN" ya da "FATURA ADRESİ" (OCR'da "ADRESÍ" de gelebilir). */
const BUYER_HEAD_RE = /^\s*(?:SAYIN\b|FATURA\s+ADRES\S*\s*:?\s*$)/i

const LABEL_RE =
  /^\s*(?:Tel|Telefon|GSM|Fax|Faks|Web|E-?Posta|E-?mail|Vergi\s*Dairesi|V\.?\s*D\.?\b|Mersis|MERSISNO|Ticaret\s*Sicil|TICARETSICIL|Tic\.?\s*Sic|Kapı\s*No|Bina\s*No|No\s*:|Türkiye|\/\s*Türkiye|Özelleştirme|e-?FATURA|e-?Ar[sş]iv)/i

/** Yalnız etiket olan, değeri alt satırda yazılan satır ("Vergi Dairesi" / "E-Posta" / "İnternet Sitesi", Ödeal) */
const VALUE_BELOW_RE = /^\s*(?:Vergi\s*Dairesi|E-?Posta|E-?mail|İnternet\s*Sitesi|Internet\s*Sitesi|Web\s*Sitesi|Web|Tel|Telefon|GSM|Fax|Faks)\s*[:：]?\s*$/i

/** "Satış Kanalı: n11", "Sip. Ref. No: 26311…": taraf adı olmayan "etiket: değer" satırı. */
const KEY_VALUE_RE = /^\s*\p{L}[\p{L}.\s]{0,30}:\s*\S/u
/** Değeri unvan olan etiketler ("Ünvan: ABC LTD") etiket sayılmaz. */
const NAME_KEY_RE = /^\s*(?:Ünvan|Unvan|Firma|Satıcı|Alıcı|Müşteri|Ad[ıi]?\s*Soyad|Ad[ıi]\b|İsim)/i

const ADDRESS_RE =
  /(?:^|[\s.,/(-])(?:MAH\.|MAH\b|MAHALLE|MH\.|CAD\.|CAD\b|CADDE|CD\.|SOK\.|SOK\b|SOKAK|SK\.|BULV|BLV\b|BLV\.|BLOK\b|KAPI\s*NO|NO\s*:|KAT\s*:|APT\b|APT\.|PK\s*:|İŞ\s*MRK|SİTESİ)|\/|^\s*\d{5}\s/i

function isLabel(l: string): boolean {
  return (
    LABEL_RE.test(l) ||
    new RegExp(ID_RE.source, 'i').test(l) ||
    ID_LABEL_LINE_RE.test(l) ||
    VALUE_BELOW_RE.test(l) ||
    (KEY_VALUE_RE.test(l) && !NAME_KEY_RE.test(l))
  )
}

function isAddress(l: string): boolean {
  return ADDRESS_RE.test(l)
}

function joinNameParts(parts: string[]): string | undefined {
  const kept: string[] = []
  for (const p of parts) {
    const fp = foldTr(p)
    if (!fp) continue
    // Aynı unvanın tekrar eden satırlarını ("SABRİ AFŞAR" / "SABRİ AFŞAR", "X" / "XX") at.
    if (kept.some((k) => foldTr(k).includes(fp) || fp.includes(foldTr(k)))) continue
    kept.push(p)
  }
  const name = collapseSpaces(kept.join(' '))
  return name.length >= 2 ? name : undefined
}

/** "SAYIN" (ya da "FATURA ADRESİ") satırından sonraki alıcı unvanı. */
function nameAfter(lines: string[], start: number): string | undefined {
  const parts: string[] = []
  const rest = lines[start].replace(/^\s*(?:SAYIN|FATURA\s+ADRES\S*)\s*:?/i, '').trim()
  if (rest) parts.push(rest)
  for (let i = start + 1; i < Math.min(lines.length, start + 6) && parts.length < 3; i++) {
    const l = lines[i].trim()
    if (!l) continue
    if (isLabel(l) || isAddress(l) || /\d{10,11}/.test(l)) break
    parts.push(l)
  }
  return joinNameParts(parts)
}

/**
 * Kimlik satırının üstündeki blokta en üstteki (adres/etiket olmayan) satırlar unvandır.
 * Blok, başka bir tarafın kimlik satırında da biter (alıcı bloğu satıcınınkinin hemen altındaysa).
 */
function nameBefore(lines: string[], idLine: number, id: string): string | undefined {
  const block: string[] = []
  for (let i = idLine - 1; i >= Math.max(0, idLine - 14); i--) {
    const l = lines[i].trim()
    if (!l) continue
    // Başka tarafın kimliği: etiketiyle aynı satırda ya da etiketin alt satırında ("T.C. Kimlik No" / "11111111111")
    const otherBelowLabel = /^\d{10,11}$/.test(l) && l !== id && i > 0 && ID_LABEL_LINE_RE.test(lines[i - 1])
    if (TERMINATOR_RE.test(l) || findIds([l]).some((x) => x.id !== id) || otherBelowLabel) break
    block.unshift(l)
  }
  const parts: string[] = []
  for (const [k, l] of block.entries()) {
    // Değeri alt satırda olan etiketin değeri ("Vergi Dairesi" / "Muhammet Karagüzel Vergi Dairesi Müdürlüğü")
    if (isLabel(l) || isAddress(l) || (k > 0 && VALUE_BELOW_RE.test(block[k - 1]))) {
      if (parts.length) break
      continue
    }
    parts.push(l)
    if (parts.length >= 3) break
  }
  return joinNameParts(parts)
}

export function findIds(lines: string[]): TextId[] {
  const out: TextId[] = []
  lines.forEach((l, line) => {
    const re = new RegExp(ID_RE.source, 'gi')
    let m: RegExpExecArray | null
    while ((m = re.exec(l))) {
      const id = m[1]
      out.push({ id, kind: id.length === 10 ? 'VKN' : 'TCKN', line })
    }
    // Etiket bir satırda, numara alt satırda
    const next = lines[line + 1]?.trim()
    if (next && ID_LABEL_LINE_RE.test(l) && /^\d{10,11}$/.test(next)) out.push({ id: next, kind: next.length === 10 ? 'VKN' : 'TCKN', line: line + 1 })
  })
  return out
}

/** Belirli bir VKN/TCKN'ye ait unvanı metinden bulur. */
export function partyNameForId(lines: string[], id: string): string | undefined {
  const sayin = lines.findIndex((l) => BUYER_HEAD_RE.test(l))
  const ids = findIds(lines)
  let hit = ids.find((x) => x.id === id)
  if (!hit) {
    // Etiketsiz yazılmış kimlik: "Kozyatağı V.D. 309 900 1440"
    const line = lines.findIndex((l) => /V\.?\s*D\.?|VKN|Vergi/i.test(l) && l.replace(/\D/g, '').includes(id))
    if (line >= 0) hit = { id, kind: id.length === 10 ? 'VKN' : 'TCKN', line }
  }
  if (!hit) return undefined
  if (sayin >= 0 && sayin < hit.line) {
    const between = ids.filter((x) => x.line > sayin && x.line < hit!.line && x.id !== id)
    if (between.length === 0) {
      const name = nameAfter(lines, sayin)
      if (name) return name
    }
  }
  return nameBefore(lines, hit.line, id)
}

const HEADER_WORDS = new Set(
  foldTr(
    'sıra no mal hizmet malzeme kodu açıklama açıklaması miktar birim fiyat birimfiyat iskonto arttırım oranı tutarı nedeni kdv diğer vergiler stok satıcı ürün adı / tutar',
  ).split(' '),
)

// "* Kampanyalar: …", "* Taraf : Alıcı; …": tablonun altındaki yıldızlı not satırları
const ITEMS_STOP_RE =
  /Mal\s*\/?\s*Hizmet\s*Toplam|Toplam\s*İskonto|YALNIZ|Yalnız|Hesaplanan\s*KDV|Vergiler\s*Dahil|KDV\s*Dahil|Ödenecek|Tevkifat\s*Sebebi|Genel\s*Açıklama|Not\s*:|Notlar|Hesap\s*Bilgi|Banka\s*Bilgi|IBAN|İadeye\s*Konu|^\s*#|^\s*\*/i

function cleanItemLine(l: string): string {
  return collapseSpaces(
    l
      .replace(/(?<!\d)\d{1,2}[-./]\d{1,2}[-./]\d{4}(?!\d)/g, ' ')
      .replace(/(?:KDV\s*)?TEV\s*K[İI]\s*F\s*A\s*T/gi, ' ')
      .replace(/[%*=(]?\s*-?\d[\d.,]*\s*\)?\s*(?:TL|TRY|EUR|USD|Adet|ADET|KG|Kg|kg|m3|M3|m2|M2|LT|Lt|lt|ton|TON|Ton|D03)?(?![A-Za-zÇĞİÖŞÜçğıöşü\d])/g, ' ')
      .replace(/(^|\s)(?:TL|TRY|İskonto|Iskonto|Arttırım)(?=\s|$)/g, ' ')
      .replace(/\(\s*\)|(^|\s)[-–=)(]+(?=\s|$)/g, ' '),
  )
}

/** Kalem tablosundaki açıklama metinleri (sayılar ayıklanmış). */
export function extractItemsText(lines: string[]): string | undefined {
  // Başlık birden çok satıra bölünebilir ("No Mal Hizmet" / "Kodu Miktar Birim Fiyat").
  let header = -1
  for (let i = 0; i < lines.length && header < 0; i++) {
    const win = lines.slice(i, i + 3).join(' ')
    if (/(Mal\s*\/?\s*Hizmet|Malzeme|Açıklama|Ürün)/i.test(lines[i]) && /(Miktar|Birim)/i.test(win)) header = i
  }
  if (header < 0) return undefined
  const out: string[] = []
  for (let i = header + 1; i < Math.min(lines.length, header + 200); i++) {
    const l = lines[i]
    if (ITEMS_STOP_RE.test(l)) break
    const words = foldTr(l).split(' ').filter(Boolean)
    if (words.length && words.every((w) => HEADER_WORDS.has(w))) continue
    const text = cleanItemLine(l)
    if (/[A-Za-zÇĞİÖŞÜçğıöşü]{2,}/.test(text)) out.push(text)
  }
  const joined = collapseSpaces(out.join(' | '))
  return joined || undefined
}

/** KDV'nin yazılışları: "KDV", "GERÇEK USULDE KATMA DEĞER VERGİSİ" (büyük/küçük harf, İ/I farkı gözetilmez). */
const VAT_NAME = String.raw`(?:KDV|(?:GER[ÇC]EK\s*USULDE\s*)?KATMA\s*DE[ĞG]ER\s*VERG[İIi]S[İIi])`

function amountAfter(text: string, re: RegExp): number | undefined {
  const m = re.exec(text)
  return m ? parseTrAmount(m[m.length - 1]) : undefined
}

export function parsePageText(rawLines: string[]): TextInvoiceData {
  const lines = rawLines.map((l) => cleanText(l))
  const text = lines.join('\n')
  const data: TextInvoiceData = { ids: findIds(lines), vat: [] }

  const no = /Fatura\s*(?:Sıra\s*)?No\s*:?\s*([A-Z0-9]{3}20\d{11})(?![0-9])/i.exec(text)
  if (no) data.no = no[1].toUpperCase()

  const ettn = /ETTN\s*:?\s*([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i.exec(text)
  if (ettn) data.ettn = ettn[1].toLowerCase()

  // Tarihin yanındaki saat okunmaz (gerekmiyor). "Fatura Tarihi" yoksa satır başındaki "Tarih:" / "Düzenlenme Tarihi:"
  // (ör. hepsiburada şablonu); "Sipariş / Son Ödeme / İrsaliye Tarihi" alınmaz.
  const DMY = String.raw`(\d{1,2})\s*[-./]\s*(\d{1,2})\s*[-./]\s*(\d{4})`
  const date =
    new RegExp(String.raw`Fatura\s*Tarihi\s*:?\s*${DMY}`, 'i').exec(text) ??
    new RegExp(String.raw`(?:^|\n)\s*(?:Düzenle(?:n)?me\s*)?Tarih[i]?\s*:?\s*${DMY}`, 'i').exec(text)
  if (date) data.date = `${date[3]}-${date[2].padStart(2, '0')}-${date[1].padStart(2, '0')}`

  const scenario = /Senaryo\s*:?\s*([A-ZİÇĞÖŞÜ]{4,})/.exec(text)
  if (scenario) data.scenario = scenario[1].toUpperCase()
  const type = /Fatura\s*Tipi\s*:?\s*([A-ZİÇĞÖŞÜ]{3,})/.exec(text)
  if (type) data.type = type[1].toUpperCase()

  // Taraflar: "SAYIN" bloğundaki ilk kimlik alıcıdır, diğeri satıcı.
  const sayin = lines.findIndex((l) => BUYER_HEAD_RE.test(l))
  const buyer = sayin >= 0 ? data.ids.find((x) => x.line > sayin) : undefined
  const seller = data.ids.find((x) => x.id !== buyer?.id)
  if (buyer) data.buyerId = buyer.id
  if (seller) data.sellerId = seller.id
  if (!buyer && seller) data.buyerId = data.ids.find((x) => x.id !== seller.id)?.id

  // Toplamlar
  data.lineTotal = amountAfter(text, /Mal\s*\/?\s*Hizmet\s*Toplam\s*Tutar[ıi]?\s*:?\s*([\d.,]+)/i)
  data.discountTotal = amountAfter(text, /Toplam\s*İskonto\s*:?\s*([\d.,]+)/i)
  data.taxInclusive = amountAfter(text, /(?:Vergiler|KDV)\s*Dahil\s*Toplam\s*Tutar[ıi]?\s*:?\s*([\d.,]+)/i)
  data.payable = amountAfter(text, /Ödenecek\s*Tutar[ıi]?\s*:?\s*([\d.,]+)/i)
  data.withholding =
    amountAfter(text, /Hesaplanan\s*KDV\s*Tevkifat[ıi]?\s*\(\s*%\s*[\d.,]+\s*\)\s*:?\s*([\d.,]+)/i) ??
    amountAfter(text, /KDV\s*Tevkifat\s*-?\s*\[\d+\]\s*-?\s*\(\s*%?\s*[\d.,]+\s*\)\s*:?\s*([\d.,]+)/i)

  // "Hesaplanan KDV(%20)" ya da uzun adıyla "Hesaplanan GERÇEK USULDE KATMA DEĞER VERGİSİ(%20)" (satıra bölünebilir)
  const vatRe = new RegExp(String.raw`Hesaplanan\s*${VAT_NAME}\s*\(\s*%\s*([\d.,]+)\s*\)\s*:?\s*([\d.,]+)`, 'gi')
  let m: RegExpExecArray | null
  const vatMap = new Map<number, number>()
  while ((m = vatRe.exec(text))) {
    const rate = parseTrAmount(m[1])
    const amount = parseTrAmount(m[2])
    if (rate === undefined || amount === undefined) continue
    vatMap.set(round2(rate), round2((vatMap.get(round2(rate)) ?? 0) + amount))
  }
  const baseRe = /KDV\s*Matrah[ıi]\s*\(\s*%\s*([\d.,]+)\s*\)\s*:?\s*([\d.,]+)/gi
  const baseMap = new Map<number, number>()
  while ((m = baseRe.exec(text))) {
    const rate = parseTrAmount(m[1])
    const base = parseTrAmount(m[2])
    if (rate === undefined || base === undefined) continue
    baseMap.set(round2(rate), round2((baseMap.get(round2(rate)) ?? 0) + base))
  }
  data.vat = [...vatMap.entries()]
    .map(([rate, amount]) => (baseMap.has(rate) ? { rate, amount, base: baseMap.get(rate) } : { rate, amount }))
    .sort((a, b) => b.rate - a.rate)

  if (/\b(USD|EUR|GBP)\b/.test(text) && !/\b(TL|TRY)\b/.test(text)) {
    data.currency = /\bUSD\b/.test(text) ? 'USD' : /\bEUR\b/.test(text) ? 'EUR' : 'GBP'
  }

  data.itemsText = extractItemsText(lines)
  return data
}

/** Dosya adı kalıbı: "<VKN>_<UNVAN>_<FATURA NO>.pdf" (entegratör indirmeleri). */
export function parseFileNameHint(fileName: string): { id: string; name: string; no?: string } | undefined {
  const base = fileName.replace(/\.[^.]+$/, '')
  const m = /^(\d{10,11})_(.+?)(?:_([A-Z0-9]{3}20\d{11}))?$/.exec(base)
  if (!m) return undefined
  const name = collapseSpaces(m[2])
  return name ? { id: m[1], name, no: m[3] } : undefined
}
