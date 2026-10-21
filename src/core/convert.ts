// Excel dönüştürücü (Araçlar): bir sistemden indirilen Excel'i başka bir programın şablonuna çevirir. Saf mantık; dosya okuma /
// yazma ana süreçte (main/excel.ts: readSheetValues, writeSheetSpec). Dönüşümler (işletme defteri / DBS aktarım şablonları):
//   - İşletme Gider Dönüşümü: entegratörün gelen e-Fatura listesi ("08 mal alış HAM hali") -> "07-26 Mal Alış - Gider"
//   - İşletme Satışlar Dönüşümü: e-Arşiv satış listesi ("08 SATIŞLAR HAM") -> "07-26 SATIŞLAR EARŞİV"
// İkisi de aynı liste biçimini okur (readInvoiceList); fark karşı tarafta (alışta gönderici, satışta alıcı) ve hedef sütunlarda.
// Hedef şablonlar belge listesinden (TemplateDoc) doldurulur (giderSheet, satisSheet); Belgeler sayfasının Excel çıktısı da aynı
// şablonları Aphos'taki belgelerle doldurur (templateExport.ts). İleride kullanıcının tanımladığı şablonlar da bu yapıya
// (Converter) eklenebilir.

import { isPlaceholderId } from './ids'
import { parseMachineNumber, round2 } from './money'
import { foldTr } from './text'

/** Excel hücresi: metin, sayı ya da boş. Tarih hücreleri ana süreçte "YYYY-MM-DDTHH:mm" metnine çevrilir. */
export type SheetCell = string | number | null

export interface SheetColumn {
  header: string
  /** Excel sütun genişliği (karakter) */
  width?: number
  /** Sayı biçimi (ör. "#,##0.00"); metin sütunları "@" */
  numFmt?: string
}

/** Yazılacak sayfa: başlık satırı + veri satırları. */
export interface SheetSpec {
  name: string
  columns: SheetColumn[]
  rows: SheetCell[][]
  headerHeight?: number
  headerBold?: boolean
}

export interface ConvertIssue {
  /** Kaynak dosyadaki Excel satır numarası */
  row: number
  no?: string
  text: string
  level: 'warn' | 'info'
}

export interface RateTotal {
  rate: number
  base: number
  vat: number
}

export interface ConvertResult {
  sheet: SheetSpec
  /** Dönüştürülen fatura (kaynak satır) sayısı */
  invoices: number
  /** Yeni dosyaya alınmayan satırlar (iptal, tutarsız); nedeni uyarılarda */
  skipped: number
  issues: ConvertIssue[]
  /** En çok görülen ay (YYYY-MM); dosya adı için */
  period?: string
  /** Mükellef (listenin kendi tarafı: alışta alıcı, satışta gönderici), en çok görülen VKN / unvan */
  client?: { taxId: string; name: string }
  /** Yeni dosyadaki KDV oranı bazında toplamlar */
  totals: RateTotal[]
  /** Kaynaktaki "Vergiler Hariç Tutar" ve "KDV Toplamı" toplamları (alınan faturalar; karşılaştırma için) */
  sourceTotals: { base: number; vat: number }
}

/** Liste türü: alış (gelen faturalar) ya da satış. */
export type ListKind = 'purchase' | 'sales'

export interface Converter {
  id: string
  name: string
  kind: ListKind
  from: string
  to: string
  /** Belgeler sayfasının Excel menüsündeki adı ("İşletme Gider Şablonu") */
  exportName: string
  /** Belgeler'den kaydedilen dosyanın ad başı ("İşletme Gider Raporu"); sonuna kayıt günü eklenir (templateExportFileName) */
  exportFile: string
  /** Önizlemenin üstündeki not: hangi sütunlar nasıl doldurulur */
  notes: string
  /** Hedef dosyanın önerilen adı (uzantısız); dönem YYYY-MM */
  fileName: (period?: string) => string
  convert: (rows: SheetCell[][]) => ConvertResult
  /** Hedef şablonu belgelerle doldurur (kaynak listeden ya da Aphos'taki belgelerden) */
  build: (docs: TemplateDoc[]) => TemplateSheet
}

// ---------- yardımcılar ----------

/** Başlık / değer karşılaştırması için: Türkçe küçük harf, aksansız, harf-rakam dışı tek boşluk. */
export function headerKey(s: unknown): string {
  return foldTr(String(s ?? ''))
}

export function cellText(v: SheetCell | undefined): string {
  if (v === null || v === undefined) return ''
  return String(v).replace(/\s+/g, ' ').trim()
}

/** Sayı hücresi: sayı ya da "1.234,56" / "1234.56" gibi metin; boş, "-" ya da okunamayan -> undefined. */
export function cellNumber(v: SheetCell | undefined): number | undefined {
  if (typeof v === 'number') return Number.isFinite(v) ? v : undefined
  const s = cellText(v)
  if (!s || s === '-') return undefined
  return parseMachineNumber(s)
}

/**
 * Belge tarihi -> "YYYY-MM-DD" (saat atılır). "31-08-2026 21:24", "31.08.2026", "31/08/2026", "2026-08-31",
 * "2026-08-31T21:24" (Excel tarih hücresi) biçimleri.
 */
export function parseDocDate(v: SheetCell | undefined): string | undefined {
  const s = cellText(v)
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T ].*)?$/.exec(s)
  if (m) return iso(+m[1], +m[2], +m[3])
  m = /^(\d{1,2})[-./](\d{1,2})[-./](\d{4})(?:\s.*)?$/.exec(s)
  if (m) return iso(+m[3], +m[2], +m[1])
  return undefined
}

function iso(y: number, mo: number, d: number): string | undefined {
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return undefined
  return `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`
}

/** "2026-08-31" -> "31-08-2026" (şablonlardaki tarih biçimi) */
export function dmy(isoDate: string): string {
  const [y, m, d] = isoDate.split('-')
  return `${d}-${m}-${y}`
}

/** VKN / TCKN: yalnız rakamlar; sayı hücresinde düşen baştaki sıfır geri eklenir (VKN 10 hane). */
export function taxIdText(v: SheetCell | undefined): string {
  const digits = cellText(v).replace(/\D/g, '')
  if (!digits) return ''
  return digits.length < 10 ? digits.padStart(10, '0') : digits
}

/** Alıcı unvanı -> Adı / Soyadı: iki sözcükse biri biri; daha uzunsa ilk iki sözcük Adı, kalanı Soyadı. */
export function splitPersonName(name: string): { first: string; last: string } {
  const w = name.trim().split(/\s+/).filter(Boolean)
  if (w.length <= 1) return { first: w[0] ?? '', last: '' }
  if (w.length === 2) return { first: w[0], last: w[1] }
  return { first: w.slice(0, 2).join(' '), last: w.slice(2).join(' ') }
}

/** Başlık satırını bulur (ilk 15 satırda, istenen başlıkların hepsi olan satır); başlık -> sütun sırası. */
export function findHeader(rows: SheetCell[][], required: string[]): { index: number; col: Map<string, number> } | undefined {
  const want = required.map(headerKey)
  for (let r = 0; r < Math.min(rows.length, 15); r++) {
    const col = new Map<string, number>()
    ;(rows[r] ?? []).forEach((h, i) => {
      const k = headerKey(h)
      if (k && !col.has(k)) col.set(k, i)
    })
    if (want.every((k) => col.has(k))) return { index: r, col }
  }
  return undefined
}

/**
 * Liste türü: alış listesinde alıcı (mükellef) tek, göndericiler çok; satış listesinde gönderici tek, alıcılar çok ya da hepsi
 * nihai tüketici (11111111111). Anlaşılamazsa undefined.
 */
export function listKind(rows: SheetCell[][]): ListKind | undefined {
  const head = findHeader(rows, ['Gönderici VKN', 'Alıcı VKN'])
  if (!head) return undefined
  const si = head.col.get(headerKey('Gönderici VKN'))!
  const ri = head.col.get(headerKey('Alıcı VKN'))!
  const senders = new Set<string>()
  const receivers = new Set<string>()
  for (let r = head.index + 1; r < rows.length; r++) {
    const s = taxIdText(rows[r]?.[si])
    const b = taxIdText(rows[r]?.[ri])
    if (s) senders.add(s)
    if (b) receivers.add(b)
  }
  if (senders.size === 1 && (receivers.size > 1 || isPlaceholderId([...receivers][0] ?? ''))) return 'sales'
  if (receivers.size === 1 && senders.size > 1) return 'purchase'
  return undefined
}

function mostCommon(values: string[]): string | undefined {
  const count = new Map<string, number>()
  for (const v of values) if (v) count.set(v, (count.get(v) ?? 0) + 1)
  let best: string | undefined
  let n = 0
  for (const [v, c] of count) if (c > n) [best, n] = [v, c]
  return best
}

const collator = new Intl.Collator('tr', { sensitivity: 'base', numeric: true })

function money(n: number): string {
  return n.toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
}

// ---------- fatura listesi (gelen e-Fatura / e-Arşiv satış listesi) ----------

export interface TemplateLine {
  rate: number
  base: number
  vat: number
}

/** Şablona yazılacak belge: dönüştürücüde kaynak listenin bir satırı, Belgeler sayfasında Aphos'taki bir belge. */
export interface TemplateDoc {
  /** Uyarılardaki satır numarası: kaynak Excel satırı (Belgeler çıktısında belgenin sırası, 1'den) */
  row: number
  no: string
  /** YYYY-MM-DD */
  date?: string
  /** "Fatura Tipi" (Satış, İstisna, İade…; Aphos'ta SATIS, ISTISNA, IADE…); boşsa tip uyarısı yok */
  type: string
  /** Karşı taraf: alışta gönderici, satışta alıcı */
  party: { taxId: string; name: string }
  lines: TemplateLine[]
  /** BELGE TÜRÜ kodu; verilmezse şablonun kodu (gider EFAT, satış EAFAT), null: bilinmiyor, boş bırakılır */
  code?: string | null
  /**
   * Fatura kalemlerinin adları (Belgeler çıktısında). Gider şablonunda DBS gider kayıt türü bunlardan önerilir (dbsExpense).
   * Entegratör listesinde kalem yok: dönüştürücüde verilmez.
   */
  items?: string[]
}

/** Doldurulmuş şablon: sayfa, KDV oranı toplamları ve şablona özgü uyarılar (fatura tipi, ihracat…). */
export interface TemplateSheet {
  sheet: SheetSpec
  totals: RateTotal[]
  issues: ConvertIssue[]
}

interface InvoiceList {
  invoices: TemplateDoc[]
  issues: ConvertIssue[]
  skipped: number
  sourceTotals: { base: number; vat: number }
  period?: string
  client?: { taxId: string; name: string }
}

const SIDES: Record<ListKind, { party: string; own: string; label: string }> = {
  purchase: { party: 'Gönderici', own: 'Alıcı', label: 'gelen fatura listesi' },
  sales: { party: 'Alıcı', own: 'Gönderici', label: 'satış (e-Arşiv) listesi' },
}

/** Kaynakta KDV oranı sütunları: "KDV %20" (vergi) + "KDV %20 Matrah"; "KDV Diğer" + "KDV Diğer Matrah" (oran hesaplanır). */
interface RateColumns {
  rate?: number
  vat?: number
  base?: number
}

function rateColumns(col: Map<string, number>): RateColumns[] {
  const byRate = new Map<string, RateColumns>()
  for (const [k, i] of col) {
    const m = /^kdv (\d+(?: \d+)?|diger)( matrah)?$/.exec(k)
    if (!m) continue
    const key = m[1]
    const rc = byRate.get(key) ?? { rate: key === 'diger' ? undefined : Number(key.replace(' ', '.')) }
    if (m[2]) rc.base = i
    else rc.vat = i
    byRate.set(key, rc)
  }
  // Sabit oranlar küçükten büyüğe, "Diğer" en sonda
  return [...byRate.values()].sort((a, b) => (a.rate ?? 999) - (b.rate ?? 999))
}

/**
 * Entegratör fatura listesini okur: her fatura için tarih (saatsiz), karşı taraf ve KDV oranı başına matrah / KDV. Satış listesinde
 * "İptal Edildi" faturalar alınmaz. Tutar kontrolleri, tevkifat, ek vergi, döviz ve aynı fatura için uyarılar üretir.
 */
function readInvoiceList(rows: SheetCell[][], kind: ListKind): InvoiceList {
  const side = SIDES[kind]
  const required = ['Fatura No', 'Fatura Tarihi', `${side.party} VKN`, `${side.party} Ünvan`]
  const head = findHeader(rows, required)
  if (!head) throw new Error(`Bu dosya ${side.label} biçiminde değil: ${required.join(', ')} sütunları bulunamadı.`)
  const { col } = head
  const rates = rateColumns(col)
  if (!rates.some((r) => r.base !== undefined))
    throw new Error('Dosyada KDV oranı bazında matrah sütunları ("KDV %20 Matrah" gibi) bulunamadı.')
  const at = (row: SheetCell[], name: string): SheetCell | undefined => {
    const i = col.get(headerKey(name))
    return i === undefined ? undefined : row[i]
  }

  const invoices: TemplateDoc[] = []
  const issues: ConvertIssue[] = []
  const periods: string[] = []
  const owners: string[] = []
  const ownerNames = new Map<string, string>()
  const seen = new Map<string, number>()
  const sourceTotals = { base: 0, vat: 0 }
  let skipped = 0

  for (let r = head.index + 1; r < rows.length; r++) {
    const row = rows[r] ?? []
    const excelRow = r + 1
    const no = cellText(at(row, 'Fatura No'))
    const partyId = taxIdText(at(row, `${side.party} VKN`))
    if (!no && !partyId) continue // boş satır
    const issue = (text: string, level: ConvertIssue['level'] = 'warn') => issues.push({ row: excelRow, no, text, level })

    // Durum: satış listesinde (Statü) iptal edilen fatura alınmaz; alış listesinde (Durum) yalnız uyarılır
    const status = cellText(at(row, 'Statü') ?? at(row, 'Durum'))
    const statusKey = headerKey(status)
    if (kind === 'sales' && statusKey.includes('iptal')) {
      skipped++
      issue(`İptal edilmiş fatura (Statü "${status}"): yeni dosyaya alınmadı`)
      continue
    }
    if (/red|iptal/.test(statusKey)) issue(`Durum "${status}"`)
    const cancel = cellText(at(row, 'Harici İptal Durumu'))
    if (cancel) issue(`Harici iptal: ${cancel}`)

    const date = parseDocDate(at(row, 'Fatura Tarihi'))
    if (!date) issue(`Fatura tarihi okunamadı ("${cellText(at(row, 'Fatura Tarihi'))}"); tarih boş bırakıldı`)

    // Döviz: kur varsa TL'ye çevrilir
    const currency = cellText(at(row, 'Para Birimi')).toLocaleUpperCase('tr')
    let factor = 1
    if (currency && currency !== 'TRY' && currency !== 'TL') {
      const kur = cellNumber(at(row, 'Kur'))
      if (kur && kur > 0) {
        factor = kur
        issue(`${currency} faturası: tutarlar ${kur.toLocaleString('tr-TR')} kuruyla TL'ye çevrildi`, 'info')
      } else issue(`${currency} faturası, kur yok: tutarlar ${currency} cinsinden yazıldı`)
    }

    const lines: TemplateLine[] = []
    for (const rc of rates) {
      const base = rc.base === undefined ? undefined : cellNumber(row[rc.base])
      const vat = rc.vat === undefined ? undefined : cellNumber(row[rc.vat])
      if (!base && !vat) continue
      let rate = rc.rate
      if (rate === undefined) {
        rate = base ? Math.round(((vat ?? 0) / base) * 10000) / 100 : 0
        issue(`"KDV Diğer" sütununda tutar var: oran %${rate.toLocaleString('tr-TR')} olarak hesaplandı`)
      }
      lines.push({ rate, base: round2((base ?? 0) * factor), vat: round2((vat ?? 0) * factor) })
    }

    const excl = cellNumber(at(row, 'Vergiler Hariç Tutar'))
    const vatTotal = cellNumber(at(row, 'KDV Toplamı'))
    if (!lines.length) {
      // Oran sütunları boş: tek satır, oran KDV toplamından
      if (excl) {
        const rate = Math.round(((vatTotal ?? 0) / excl) * 100)
        lines.push({ rate, base: round2(excl * factor), vat: round2((vatTotal ?? 0) * factor) })
        issue(`KDV oranı sütunları boş: tek satır, oran %${rate} (KDV toplamı / vergiler hariç tutar)`)
      } else {
        skipped++
        issue('Tutar yok: yeni dosyaya alınmadı')
        continue
      }
    }

    sourceTotals.base += (excl ?? 0) * factor
    sourceTotals.vat += (vatTotal ?? 0) * factor
    const sumBase = lines.reduce((s, f) => s + f.base, 0)
    const sumVat = lines.reduce((s, f) => s + f.vat, 0)
    if (excl !== undefined && Math.abs(sumBase - excl * factor) > 0.05)
      issue(`KDV matrahları toplamı ${money(sumBase)}, "Vergiler Hariç Tutar" ${money(excl * factor)}`)
    if (vatTotal !== undefined && Math.abs(sumVat - vatTotal * factor) > 0.05)
      issue(`Oranlardaki KDV toplamı ${money(sumVat)}, "KDV Toplamı" ${money(vatTotal * factor)}`)

    const withholding = cellNumber(at(row, 'Tevkifat Toplamı'))
    const whCode = cellText(at(row, 'İlk Tevkifat Kodu'))
    if (withholding || whCode)
      issue(`Tevkifatlı fatura${whCode ? ` (kod ${whCode})` : ''}${withholding ? `, tevkifat ${money(withholding)}` : ''}: tevkifat sütunlarını elle doldurun`)
    const extra = cellNumber(at(row, 'Ek Vergiler'))
    if (extra) issue(`Ek vergiler ${money(extra * factor)} (ÖİV vb.) yeni dosyaya aktarılmadı`, 'info')

    const dupKey = `${partyId}|${no}`
    const first = seen.get(dupKey)
    if (first !== undefined) issue(`Aynı fatura ${first}. satırda da var`)
    else seen.set(dupKey, excelRow)

    if (date) periods.push(date.slice(0, 7))
    const owner = taxIdText(at(row, `${side.own} VKN`))
    if (owner) {
      owners.push(owner)
      if (!ownerNames.has(owner)) ownerNames.set(owner, cellText(at(row, `${side.own} Ünvan`)))
    }
    invoices.push({
      row: excelRow,
      no,
      date,
      type: cellText(at(row, 'Fatura Tipi')),
      party: { taxId: partyId, name: cellText(at(row, `${side.party} Ünvan`)) },
      lines,
    })
  }

  const client = mostCommon(owners)
  return {
    invoices,
    issues,
    skipped,
    sourceTotals: { base: round2(sourceTotals.base), vat: round2(sourceTotals.vat) },
    period: mostCommon(periods),
    client: client ? { taxId: client, name: ownerNames.get(client) ?? '' } : undefined,
  }
}

// ---------- hedef şablonlar ----------

interface Template {
  name: string
  /** [başlık (birebir), genişlik] */
  columns: [string, number][]
  /** Tutar sütunları ("#,##0.00") */
  money: string[]
  /** Genel biçimli sayı sütunları (KDV oranı "20" görünsün, "20," değil); diğerleri metin ("@") */
  numbers: string[]
  headerHeight: number
  headerBold?: boolean
}

interface OutLine extends TemplateLine {
  inv: TemplateDoc
}

/** Şablon satırları + KDV oranı toplamları. */
function buildSheet(
  t: Template,
  lines: OutLine[],
  issues: ConvertIssue[],
  fill: (set: (h: string, v: SheetCell) => void, l: OutLine) => void,
): TemplateSheet {
  const index = new Map(t.columns.map(([h], i) => [h, i]))
  const rows = lines.map((l) => {
    const out: SheetCell[] = t.columns.map(() => null)
    fill((h, v) => {
      const i = index.get(h)
      if (i === undefined) throw new Error(`Şablonda "${h}" sütunu yok`)
      out[i] = v === '' ? null : v
    }, l)
    return out
  })
  const byRate = new Map<number, RateTotal>()
  for (const l of lines) {
    const x = byRate.get(l.rate) ?? { rate: l.rate, base: 0, vat: 0 }
    x.base += l.base
    x.vat += l.vat
    byRate.set(l.rate, x)
  }
  const money = new Set(t.money)
  const numbers = new Set(t.numbers)
  return {
    sheet: {
      name: t.name,
      headerHeight: t.headerHeight,
      headerBold: t.headerBold,
      columns: t.columns.map(([header, width]) => ({
        header,
        width,
        numFmt: money.has(header) ? '#,##0.00' : numbers.has(header) ? undefined : '@',
      })),
      rows,
    },
    totals: [...byRate.values()].sort((a, b) => a.rate - b.rate).map((x) => ({ ...x, base: round2(x.base), vat: round2(x.vat) })),
    issues,
  }
}

function explode(docs: TemplateDoc[]): OutLine[] {
  return docs.flatMap((inv) => inv.lines.map((l) => ({ ...l, inv })))
}

/** Kaynak liste + doldurulmuş şablon -> dönüştürücü sonucu (uyarılar kaynak satır sırasıyla). */
function listResult(list: InvoiceList, t: TemplateSheet): ConvertResult {
  return {
    sheet: t.sheet,
    invoices: list.invoices.length,
    skipped: list.skipped,
    issues: [...list.issues, ...t.issues].sort((a, b) => a.row - b.row),
    period: list.period,
    client: list.client,
    totals: t.totals,
    sourceTotals: list.sourceTotals,
  }
}

// ---------- İşletme Gider Dönüşümü: gelen fatura listesi -> Mal Alış - Gider ----------

const GIDER: Template = {
  name: 'Sheet1',
  headerHeight: 75.75,
  money: ['GENEL GİDER', 'ALINAN MAL BEDELİ', 'İNDİRİLECEK KDV'],
  numbers: ['KDV ORANI'],
  columns: [
    ['TARİH', 10.18], ['HESAP KODU', 6.82], ['HESAP ADI', 15], ['HESAP KDV ORANI', 1.45], ['HESAP TİPİ', 1.45], ['HESAP BİRİM', 1.45],
    ['HESAP OKH KODU', 1.45], ['HESAP OKH ADI', 1.45], ['HESAP ÖZEL MATRAH ŞEKLİ', 1.45], ['HESAP ADRES NO', 1.45], ['VERGİ DAİRE KOD', 1.45],
    ['TCK/VKN', 12], ['CARİ SOYADI (ÜNVANI)', 2.73], ['CARİ ADI', 2.73], ['BELGE TÜRÜ', 8], ['BELGE TÜRÜ ADI', 3.27], ['BELGE TARİHİ', 12.54],
    ['BELGE NO', 21], ['AÇIKLAMA', 30.18], ['ŞUBE KODU', 2.54], ['ŞUBE ADI', 2.54], ['MASRAF MERKEZİ', 2.54], ['MASRAF MERKEZİ ADI', 2.54],
    ['MİKTAR', 2.54], ['KDV ORANI', 9.45], ['TEVKİFAT TÜR KODU', 2.45], ['TEVKİFAT ORANI 1', 2.45], ['TEVKİFAT ORANI 2', 2.45],
    ['GENEL GİDER', 9.18], ['ALINAN MAL BEDELİ', 12.18], ['İNDİRİLECEK KDV', 11.73], ['MUHTASAR TÜR KODU', 1.54], ['STOPAJ TUTARI', 1.54],
    ['İST./İAD. KODU', 1.54], ['KKEG TUTARI', 1.54], ['İŞLEM TİPİ', 1.54], ['BELGE\nSAYISI ', 1.54], ['ADI', 1.54], ['SOYADI', 1.54],
    ['DBS ALIŞ TÜRÜ', 13.27], ['DBS GİDER\nKAYIT TÜRÜ', 17.27], ['DBS GİDER\nKAYIT ALT TÜRÜ', 30.18], ['BİRİM', 2.82], ['ÖDEME \nTÜR KODU', 2.82],
    ['STOPAJ ORANI', 2.82], ['DAMGA VERGİSİ\nKODU', 2.82], ['ÜLKE', 2.82],
  ],
}

/** DBS gider kayıt türü / alt türü kuralları (mali müşavirin isteği): fatura kaleminde geçen sözcük -> alt tür. Metinler birebir. */
export const DBS_EXPENSE_TYPE = 'İndirilecek Giderler (GVK Md. 40)'
export const DBS_EXPENSE_OTHER = 'Diğer Hizmet Giderleri ( GVK 40/1 )'
const DBS_EXPENSE_RULES: { word: string; re: RegExp; sub: string }[] = [
  { word: 'kargo', re: /\bkargo/, sub: 'Kargo ve Posta Giderleri ( GVK 40/1)' },
  { word: 'komisyon', re: /\bkomisyon/, sub: 'Komisyon Giderleri ( GVK 40/1)' },
  { word: 'reklam', re: /\breklam/, sub: 'İnternet Reklam Hizmet Alım Giderleri (GVK 40/1)' },
  { word: 'platform hizmet bedeli', re: /\bplatform hizmet bedel/, sub: DBS_EXPENSE_OTHER },
]

export interface DbsExpense {
  type: string
  sub: string
  /** Eşleşen sözcükler ("kargo", "komisyon"…) */
  words: string[]
  /** Hiçbir kurala uymayan kalemler */
  others: string[]
}

/**
 * Kalemlerden DBS gider kayıt türü: kargo / komisyon / reklam / platform hizmet bedeli kendi alt türüne; birden çok çeşit varsa
 * "Diğer Hizmet Giderleri". Hiçbir kalem uymazsa undefined (sütunlar boş).
 */
export function dbsExpense(items: string[]): DbsExpense | undefined {
  const words = new Set<string>()
  const others: string[] = []
  for (const item of items) {
    const f = foldTr(item)
    if (!f) continue
    const hit = DBS_EXPENSE_RULES.filter((r) => r.re.test(f))
    for (const r of hit) words.add(r.word)
    if (!hit.length) others.push(item.trim())
  }
  if (!words.size) return undefined
  const rules = DBS_EXPENSE_RULES.filter((r) => words.has(r.word))
  return { type: DBS_EXPENSE_TYPE, sub: rules.length === 1 ? rules[0].sub : DBS_EXPENSE_OTHER, words: rules.map((r) => r.word), others }
}

/**
 * Alış belgeleri -> "Mal Alış - Gider": KDV oranı başına bir satır, açıklamaya (satıcı unvanı) göre sıralı. Hesap kodu / adı
 * boş (muhasebeci doldurur); DBS gider kayıt türü / alt türü kalemler biliniyorsa kalemlerden (dbsExpense), yoksa boş; tutar
 * "Alınan mal bedeli" sütununa yazılır.
 */
export function giderSheet(docs: TemplateDoc[]): TemplateSheet {
  const issues: ConvertIssue[] = []
  const dbs = new Map<TemplateDoc, DbsExpense>()
  for (const inv of docs) {
    const typeKey = headerKey(inv.type)
    if (typeKey && typeKey !== 'satis')
      issues.push({ row: inv.row, no: inv.no, level: 'warn', text: `Fatura tipi "${inv.type}"${typeKey.includes('iade') ? ': iade faturası, alış olarak yazıldı' : ''}` })
    const d = inv.items && dbsExpense(inv.items)
    if (!d) continue
    dbs.set(inv, d)
    // Kuralın tutmadığı kalemler de varsa (ör. mal + kargo bedeli) tüm fatura o türe yazılır: kontrol edilsin
    if (d.others.length)
      issues.push({
        row: inv.row,
        no: inv.no,
        level: 'warn',
        text: `DBS gider türü "${d.words.join('", "')}" kalemine göre yazıldı; faturada başka kalemler de var (${d.others.slice(0, 3).join(' | ')}${d.others.length > 3 ? ' …' : ''})`,
      })
  }
  // Açıklamaya (satıcı unvanı) göre; eşitlikte tarih, belge no, oran
  const lines = explode(docs).sort(
    (a, b) =>
      collator.compare(a.inv.party.name, b.inv.party.name) ||
      (a.inv.date ?? '').localeCompare(b.inv.date ?? '') ||
      collator.compare(a.inv.no, b.inv.no) ||
      a.rate - b.rate,
  )
  return buildSheet(GIDER, lines, issues, (set, l) => {
    const date = l.inv.date ? dmy(l.inv.date) : null
    set('TARİH', date)
    set('TCK/VKN', l.inv.party.taxId)
    set('BELGE TÜRÜ', l.inv.code === undefined ? 'EFAT' : l.inv.code)
    set('BELGE TARİHİ', date)
    set('BELGE NO', l.inv.no)
    set('AÇIKLAMA', l.inv.party.name)
    set('KDV ORANI', l.rate)
    set('ALINAN MAL BEDELİ', l.base)
    set('İNDİRİLECEK KDV', l.vat)
    set('DBS ALIŞ TÜRÜ', 'Normal Alım')
    const d = dbs.get(l.inv)
    set('DBS GİDER\nKAYIT TÜRÜ', d?.type ?? null)
    set('DBS GİDER\nKAYIT ALT TÜRÜ', d?.sub ?? null)
  })
}

/** Entegratörün gelen fatura listesi -> "Mal Alış - Gider" (giderSheet). */
export function convertIsletmeGider(rows: SheetCell[][]): ConvertResult {
  const list = readInvoiceList(rows, 'purchase')
  return listResult(list, giderSheet(list.invoices))
}

// ---------- İşletme Satışlar Dönüşümü: e-Arşiv satış listesi -> SATIŞLAR EARŞİV ----------

const SATIS: Template = {
  name: 'Sheet1',
  headerHeight: 48.25,
  headerBold: true,
  money: ['SATILAN MAL BEDELİ', 'HESAPLANAN KDV'],
  numbers: ['HESAP KODU', 'KDV ORANI', 'İŞLEM \nTÜRÜ'],
  columns: [
    ['TARİH', 10.18], ['HESAP KODU', 8.54], ['HESAP ADI', 11], ['HESAP KDV ORANI', 2.27], ['HESAP TİPİ', 2.27],
    ['HESAP BİRİM', 2.27], ['HESAP OKH KODU', 2.27], ['HESAP OKH ADI', 2.27], ['HESAP ÖZEL MATRAH ŞEKLİ', 2.27],
    ['HESAP ADRES NO', 2.27], ['VERGİ DAİRE KOD', 2.27], ['TCK/VKN', 13.45], ['CARİ SOYADI (ÜNVANI)', 2.82], ['CARİ ADI', 2.82],
    ['BELGE TÜRÜ', 11.45], ['BELGE TÜRÜ ADI', 2.18], ['BELGE TARİHİ', 12.54], ['BELGE NO', 18.82], ['AÇIKLAMA', 15],
    ['ŞUBE KODU', 2.27], ['ŞUBE ADI', 2.27], ['MASRAF MERKEZİ', 2.27], ['MASRAF MERKEZİ ADI', 2.27], ['FAALİYET\nKODU', 2.27],
    ['MİKTAR', 2.27], ['KDV ORANI', 9.27], ['TEVKİFAT TÜR KODU', 3], ['TEVKİFAT ORANI 1', 3], ['TEVKİFAT ORANI 2', 3],
    ['SAİR GELİR VE ÜCRET', 3], ['SATILAN MAL BEDELİ', 12.73], ['HESAPLANAN KDV', 11.54], ['MUHTASAR TÜR KODU', 3.45],
    ['STOPAJ TUTARI', 3.45], ['İST./İAD. KODU', 8.73], ['KREDİ KARTI İLE HİZ. VE TESLİM', 3.45], ['ÖZEL MATRAH TUTARI', 3.45],
    ['İHRAÇ K.T. TÜR KODU', 3.45], ['İHR. KAYDI TESLİM', 3.45], ['GV. İST.\nTUTARI', 3.45], ['İŞLEM TİPİ', 3.45], ['ADI', 10.82],
    ['SOYADI', 9], ['NİHAİ TÜK.\nSATIŞ', 11.45], ['İADE', 9], ['DBS SATIŞ TÜRÜ', 14.45], ['DBS GELİR KAYIT TÜRÜ', 12.27],
    ['DBS GELİR KAYIT ALT TÜRÜ', 16.73], ['BİRİM', 2.45], ['STOPAJ ORANI', 2.45], ['İŞLEM \nTÜRÜ', 11.73],
    ['İADE TVK. TÜR KODU', 2.45], ['İADE TVK. ORANI', 2.45], ['ÜLKE', 2.45], ['KONAKLAMA ORANI', 2.45], ['KONAKLAMA TUTARI', 2.45],
    ['ÖZEL MATRAHTAN\nDÜŞÜLECEK TUTAR', 2.45], ['ÖZEL MATRAHA\nDAHİL OLMAYAN TUTAR', 2.45],
  ],
}

/** İstisna faturasının %0 satırı ihracat sayılır. */
function isExport(l: OutLine): boolean {
  return headerKey(l.inv.type).includes('istisna') && l.rate === 0
}

/**
 * Satış belgeleri -> "SATIŞLAR EARŞİV": KDV oranı başına bir satır, verilen sırayla. Hesap kodu / adı boş (mükellefe göre değişir,
 * muhasebeci doldurur). Alıcı unvanı Açıklama'ya ve Adı / Soyadı'na (ilk iki sözcük Adı) yazılır. Alıcının gerçek VKN/TCKN'si varsa
 * TCK/VKN dolu, Adı / Soyadı boş, nihai tüketici değil. İstisna (%0) faturası ihracat sayılır: İST./İAD. KODU 301, DBS satış türü "Tam İstisna…",
 * işlem türü boş.
 */
export function satisSheet(docs: TemplateDoc[]): TemplateSheet {
  const issues: ConvertIssue[] = []
  for (const inv of docs) {
    const typeKey = headerKey(inv.type)
    const issue = (text: string, level: ConvertIssue['level'] = 'warn') => issues.push({ row: inv.row, no: inv.no, level, text })
    if (typeKey.includes('istisna')) {
      if (inv.lines.some((l) => l.rate === 0))
        issue('İstisna (%0) faturası ihracat sayıldı: İST./İAD. KODU 301, DBS satış türü "Tam İstisna Kapsamına Giren İşlemler". Faturadaki istisna kodunu kontrol edin')
      if (inv.lines.some((l) => l.rate !== 0)) issue('İstisna faturasında KDV\'li satır var: o satırlar normal satış olarak yazıldı')
    } else if (typeKey && typeKey !== 'satis') issue(`Fatura tipi "${inv.type}": normal satış olarak yazıldı`)
    // e-Faturada alıcının VKN'si her zaman var: bilgi yalnız e-Arşivde
    if (!isPlaceholderId(inv.party.taxId) && inv.code !== 'EFAT')
      issue(`Alıcının VKN/TCKN'si var (${inv.party.taxId}): TCK/VKN yazıldı, Adı / Soyadı boş, nihai tüketici satışı HAYIR`, 'info')
  }
  return buildSheet(SATIS, explode(docs), issues, (set, l) => {
    const date = l.inv.date ? dmy(l.inv.date) : null
    const exp = isExport(l)
    const known = !isPlaceholderId(l.inv.party.taxId)
    const name = splitPersonName(l.inv.party.name)
    set('TARİH', date)
    set('TCK/VKN', known ? l.inv.party.taxId : null)
    set('BELGE TÜRÜ', l.inv.code === undefined ? 'EAFAT' : l.inv.code)
    set('BELGE TARİHİ', date)
    set('BELGE NO', l.inv.no)
    set('AÇIKLAMA', l.inv.party.name)
    set('KDV ORANI', l.rate)
    set('SATILAN MAL BEDELİ', l.base)
    set('HESAPLANAN KDV', l.vat)
    set('İST./İAD. KODU', exp ? '301' : null)
    // Gerçek VKN/TCKN'li alıcıda Adı / Soyadı boş (mali müşavirin isteği); yalnız nihai tüketicide doldurulur
    set('ADI', known ? null : name.first)
    set('SOYADI', known ? null : name.last)
    set('NİHAİ TÜK.\nSATIŞ', known ? 'HAYIR' : 'EVET')
    set('DBS SATIŞ TÜRÜ', exp ? 'Tam İstisna Kapsamına Giren İşlemler' : 'Normal Satışlar')
    set('DBS GELİR KAYIT TÜRÜ', 'Mal Satışı')
    set('DBS GELİR KAYIT ALT TÜRÜ', 'Mal Satışı')
    set('İŞLEM \nTÜRÜ', exp ? null : 1100)
  })
}

/** e-Arşiv satış listesi -> "SATIŞLAR EARŞİV" (satisSheet), kaynak sırasıyla; iptal edilenler alınmaz. */
export function convertIsletmeSatis(rows: SheetCell[][]): ConvertResult {
  const list = readInvoiceList(rows, 'sales')
  return listResult(list, satisSheet(list.invoices))
}

/** "2026-08" -> "08-26" */
const mmyy = (period?: string) => (period ? `${period.slice(5, 7)}-${period.slice(2, 4)} ` : '')

export const CONVERTERS: Converter[] = [
  {
    id: 'isletme-gider',
    name: 'İşletme Gider Dönüşümü',
    kind: 'purchase',
    from: 'Entegratörden indirilen gelen e-Fatura listesi (ör. "08 mal alış HAM hali")',
    to: '"Mal Alış - Gider" şablonu (ör. "07-26 Mal Alış - Gider")',
    exportName: 'İşletme Gider Şablonu',
    exportFile: 'İşletme Gider Raporu',
    notes:
      'KDV oranı başına bir satır, Açıklama\'ya (satıcı unvanı) göre sıralı; tarihler saatsiz. Hesap kodu, hesap adı ve DBS gider kayıt ' +
      'türü / alt türü boş bırakılır (listede fatura kalemleri yok; Belgeler\'den alınan şablonda kalemlerdeki kargo / komisyon / ' +
      'reklam / platform hizmet bedeline göre doldurulur); tutarlar Alınan mal bedeli sütununa yazılır.',
    fileName: (period) => `${mmyy(period)}Mal Alış - Gider`,
    convert: convertIsletmeGider,
    build: giderSheet,
  },
  {
    id: 'isletme-satis',
    name: 'İşletme Satışlar Dönüşümü',
    kind: 'sales',
    from: 'Entegratörden indirilen e-Arşiv satış listesi (ör. "08 SATIŞLAR HAM")',
    to: '"SATIŞLAR EARŞİV" şablonu (ör. "07-26 SATIŞLAR EARŞİV")',
    exportName: 'İşletme Satışlar Şablonu',
    exportFile: 'İşletme Satışlar Raporu',
    notes:
      'KDV oranı başına bir satır, kaynak sırasıyla; tarihler saatsiz; iptal edilen faturalar alınmaz. Hesap kodu ve hesap adı boş ' +
      'bırakılır (mükellefe göre değişir). Alıcı unvanı Açıklama\'ya ve Adı / Soyadı\'na yazılır (üç ve daha çok sözcükte ilk ikisi ' +
      'Adı); alıcının gerçek VKN/TCKN\'si varsa Adı / Soyadı boş kalır. İstisna (%0) faturası ihracat sayılır (istisna kodu 301).',
    fileName: (period) => `${mmyy(period)}SATIŞLAR EARŞİV`,
    convert: convertIsletmeSatis,
    build: satisSheet,
  },
]
