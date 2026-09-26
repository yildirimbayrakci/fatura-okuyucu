// Excel dönüştürücü (Araçlar): bir sistemden indirilen Excel'i başka bir programın şablonuna çevirir. Saf mantık; dosya okuma /
// yazma ana süreçte (main/excel.ts: readSheetValues, writeSheetSpec). Şimdilik tek dönüşüm var: entegratörün "Gelen Fatura
// Listesi" (ör. "08 mal alış HAM hali") -> "Mal Alış - Gider" aktarım şablonu (ör. "07-26 Mal Alış - Gider", DBS / işletme defteri).
// İleride kullanıcının tanımladığı şablonlar da bu yapıya (Converter) eklenebilir.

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
  /** Tutarı olmadığı için alınmayan satırlar */
  skipped: number
  issues: ConvertIssue[]
  /** En çok görülen ay (YYYY-MM); dosya adı için */
  period?: string
  /** Alıcı (mükellef): en çok görülen Alıcı VKN / unvan */
  receiver?: { taxId: string; name: string }
  /** Yeni dosyadaki KDV oranı bazında toplamlar */
  totals: RateTotal[]
  /** Kaynaktaki "Vergiler Hariç Tutar" ve "KDV Toplamı" toplamları (karşılaştırma için) */
  sourceTotals: { base: number; vat: number }
}

export interface Converter {
  id: string
  name: string
  from: string
  to: string
  /** Hedef dosyanın önerilen adı (uzantısız): dönem YYYY-MM verilirse "08-26 Mal Alış - Gider" */
  fileName: (period?: string) => string
  convert: (rows: SheetCell[][]) => ConvertResult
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

/** "2026-08-31" -> "31-08-2026" (şablondaki tarih biçimi) */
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

/** Başlık satırını bulur (ilk 15 satırda, istenen başlıkların hepsi olan satır); başlık -> sütun sırası. */
export function findHeader(rows: SheetCell[][], required: string[]): { index: number; col: Map<string, number> } | undefined {
  const want = required.map(headerKey)
  for (let r = 0; r < Math.min(rows.length, 15); r++) {
    const col = new Map<string, number>()
    rows[r].forEach((h, i) => {
      const k = headerKey(h)
      if (k && !col.has(k)) col.set(k, i)
    })
    if (want.every((k) => col.has(k))) return { index: r, col }
  }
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

// ---------- Gelen Fatura Listesi -> Mal Alış - Gider ----------

/** Hedef şablonun sütunları (başlıklar birebir; genişlikler örnek dosyadan). */
const DBS_COLUMNS: [string, number][] = [
  ['TARİH', 10.18], ['HESAP KODU', 6.82], ['HESAP ADI', 15], ['HESAP KDV ORANI', 1.45], ['HESAP TİPİ', 1.45], ['HESAP BİRİM', 1.45],
  ['HESAP OKH KODU', 1.45], ['HESAP OKH ADI', 1.45], ['HESAP ÖZEL MATRAH ŞEKLİ', 1.45], ['HESAP ADRES NO', 1.45], ['VERGİ DAİRE KOD', 1.45],
  ['TCK/VKN', 12], ['CARİ SOYADI (ÜNVANI)', 2.73], ['CARİ ADI', 2.73], ['BELGE TÜRÜ', 8], ['BELGE TÜRÜ ADI', 3.27], ['BELGE TARİHİ', 12.54],
  ['BELGE NO', 21], ['AÇIKLAMA', 30.18], ['ŞUBE KODU', 2.54], ['ŞUBE ADI', 2.54], ['MASRAF MERKEZİ', 2.54], ['MASRAF MERKEZİ ADI', 2.54],
  ['MİKTAR', 2.54], ['KDV ORANI', 9.45], ['TEVKİFAT TÜR KODU', 2.45], ['TEVKİFAT ORANI 1', 2.45], ['TEVKİFAT ORANI 2', 2.45],
  ['GENEL GİDER', 9.18], ['ALINAN MAL BEDELİ', 12.18], ['İNDİRİLECEK KDV', 11.73], ['MUHTASAR TÜR KODU', 1.54], ['STOPAJ TUTARI', 1.54],
  ['İST./İAD. KODU', 1.54], ['KKEG TUTARI', 1.54], ['İŞLEM TİPİ', 1.54], ['BELGE\nSAYISI ', 1.54], ['ADI', 1.54], ['SOYADI', 1.54],
  ['DBS ALIŞ TÜRÜ', 13.27], ['DBS GİDER\nKAYIT TÜRÜ', 17.27], ['DBS GİDER\nKAYIT ALT TÜRÜ', 30.18], ['BİRİM', 2.82], ['ÖDEME \nTÜR KODU', 2.82],
  ['STOPAJ ORANI', 2.82], ['DAMGA VERGİSİ\nKODU', 2.82], ['ÜLKE', 2.82],
]

const AMOUNT_FMT = '#,##0.00'
const MONEY_COLS = new Set(['GENEL GİDER', 'ALINAN MAL BEDELİ', 'İNDİRİLECEK KDV'])
const NUMBER_COLS = new Set(['KDV ORANI', ...MONEY_COLS])
const DBS_INDEX = new Map(DBS_COLUMNS.map(([h], i) => [h, i]))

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

interface OutLine {
  date: string
  taxId: string
  no: string
  name: string
  rate: number
  base: number
  vat: number
}

export function convertIncomingToDbsPurchase(rows: SheetCell[][]): ConvertResult {
  const head = findHeader(rows, ['Fatura No', 'Fatura Tarihi', 'Gönderici VKN', 'Gönderici Ünvan'])
  if (!head)
    throw new Error(
      'Bu dosya "Gelen Fatura Listesi" biçiminde değil: Fatura No, Fatura Tarihi, Gönderici VKN ve Gönderici Ünvan sütunları bulunamadı.',
    )
  const { col } = head
  const rates = rateColumns(col)
  if (!rates.some((r) => r.base !== undefined))
    throw new Error('Dosyada KDV oranı bazında matrah sütunları ("KDV %20 Matrah" gibi) bulunamadı.')
  const at = (row: SheetCell[], name: string): SheetCell | undefined => {
    const i = col.get(headerKey(name))
    return i === undefined ? undefined : row[i]
  }

  const lines: OutLine[] = []
  const issues: ConvertIssue[] = []
  const periods: string[] = []
  const receivers: string[] = []
  const receiverNames = new Map<string, string>()
  const seen = new Map<string, number>()
  const sourceTotals = { base: 0, vat: 0 }
  let invoices = 0
  let skipped = 0

  for (let r = head.index + 1; r < rows.length; r++) {
    const row = rows[r] ?? []
    const excelRow = r + 1
    const no = cellText(at(row, 'Fatura No'))
    const taxId = taxIdText(at(row, 'Gönderici VKN'))
    if (!no && !taxId) continue // boş satır
    const issue = (text: string, level: ConvertIssue['level'] = 'warn') => issues.push({ row: excelRow, no, text, level })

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

    const found: { rate: number; base: number; vat: number }[] = []
    for (const rc of rates) {
      const base = rc.base === undefined ? undefined : cellNumber(row[rc.base])
      const vat = rc.vat === undefined ? undefined : cellNumber(row[rc.vat])
      if (!base && !vat) continue
      let rate = rc.rate
      if (rate === undefined) {
        rate = base ? Math.round(((vat ?? 0) / base) * 10000) / 100 : 0
        issue(`"KDV Diğer" sütununda tutar var: oran %${rate.toLocaleString('tr-TR')} olarak hesaplandı`)
      }
      found.push({ rate, base: round2((base ?? 0) * factor), vat: round2((vat ?? 0) * factor) })
    }

    const excl = cellNumber(at(row, 'Vergiler Hariç Tutar'))
    const vatTotal = cellNumber(at(row, 'KDV Toplamı'))
    if (!found.length) {
      // Oran sütunları boş: tek satır, oran KDV toplamından
      if (excl) {
        const rate = Math.round(((vatTotal ?? 0) / excl) * 100)
        found.push({ rate, base: round2(excl * factor), vat: round2((vatTotal ?? 0) * factor) })
        issue(`KDV oranı sütunları boş: tek satır, oran %${rate} (KDV toplamı / vergiler hariç tutar)`)
      } else {
        skipped++
        issue('Tutar yok: yeni dosyaya alınmadı')
        continue
      }
    }

    invoices++
    sourceTotals.base += (excl ?? 0) * factor
    sourceTotals.vat += (vatTotal ?? 0) * factor
    const sumBase = found.reduce((s, f) => s + f.base, 0)
    const sumVat = found.reduce((s, f) => s + f.vat, 0)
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

    const type = cellText(at(row, 'Fatura Tipi'))
    const typeKey = headerKey(type)
    if (typeKey && typeKey !== 'satis') issue(`Fatura tipi "${type}"${typeKey.includes('iade') ? ': iade faturası, alış olarak yazıldı' : ''}`)
    const status = cellText(at(row, 'Durum'))
    if (/red|iptal/.test(headerKey(status))) issue(`Durum "${status}"`)
    const cancel = cellText(at(row, 'Harici İptal Durumu'))
    if (cancel) issue(`Harici iptal: ${cancel}`)

    const dupKey = `${taxId}|${no}`
    const first = seen.get(dupKey)
    if (first !== undefined) issue(`Aynı fatura ${first}. satırda da var`)
    else seen.set(dupKey, excelRow)

    if (date) periods.push(date.slice(0, 7))
    const receiver = taxIdText(at(row, 'Alıcı VKN'))
    if (receiver) {
      receivers.push(receiver)
      if (!receiverNames.has(receiver)) receiverNames.set(receiver, cellText(at(row, 'Alıcı Ünvan')))
    }
    const name = cellText(at(row, 'Gönderici Ünvan'))
    for (const f of found) lines.push({ date: date ?? '', taxId, no, name, ...f })
  }

  // Açıklamaya (satıcı unvanı) göre; eşitlikte tarih, belge no, oran
  lines.sort(
    (a, b) =>
      collator.compare(a.name, b.name) || a.date.localeCompare(b.date) || collator.compare(a.no, b.no) || a.rate - b.rate,
  )

  const totalsByRate = new Map<number, RateTotal>()
  for (const l of lines) {
    const t = totalsByRate.get(l.rate) ?? { rate: l.rate, base: 0, vat: 0 }
    t.base += l.base
    t.vat += l.vat
    totalsByRate.set(l.rate, t)
  }
  const receiver = mostCommon(receivers)
  return {
    sheet: {
      name: 'Sheet1',
      headerHeight: 75.75,
      columns: DBS_COLUMNS.map(([header, width]) => ({
        header,
        width,
        numFmt: MONEY_COLS.has(header) ? AMOUNT_FMT : NUMBER_COLS.has(header) ? undefined : '@',
      })),
      rows: lines.map(dbsRow),
    },
    invoices,
    skipped,
    issues,
    period: mostCommon(periods),
    receiver: receiver ? { taxId: receiver, name: receiverNames.get(receiver) ?? '' } : undefined,
    totals: [...totalsByRate.values()].sort((a, b) => a.rate - b.rate).map((t) => ({ ...t, base: round2(t.base), vat: round2(t.vat) })),
    sourceTotals: { base: round2(sourceTotals.base), vat: round2(sourceTotals.vat) },
  }
}

/**
 * Hedef satır. Hesap kodu / adı ve DBS gider kayıt türü / alt türü boş bırakılır (muhasebeci doldurur); tutar "Alınan mal
 * bedeli" sütununa yazılır.
 */
function dbsRow(l: OutLine): SheetCell[] {
  const out: SheetCell[] = DBS_COLUMNS.map(() => null)
  const set = (h: string, v: SheetCell) => {
    out[DBS_INDEX.get(h)!] = v
  }
  const date = l.date ? dmy(l.date) : null
  set('TARİH', date)
  set('TCK/VKN', l.taxId || null)
  set('BELGE TÜRÜ', 'EFAT')
  set('BELGE TARİHİ', date)
  set('BELGE NO', l.no || null)
  set('AÇIKLAMA', l.name || null)
  set('KDV ORANI', l.rate)
  set('ALINAN MAL BEDELİ', l.base)
  set('İNDİRİLECEK KDV', l.vat)
  set('DBS ALIŞ TÜRÜ', 'Normal Alım')
  return out
}

export const CONVERTERS: Converter[] = [
  {
    id: 'gelen-fatura-mal-alis',
    name: 'Gelen fatura listesi → Mal Alış - Gider',
    from: 'Entegratörden indirilen "Gelen Fatura Listesi" Excel\'i (ör. "08 mal alış HAM hali")',
    to: '"Mal Alış - Gider" aktarım şablonu (ör. "07-26 Mal Alış - Gider"): KDV oranı başına bir satır, açıklamaya göre sıralı',
    fileName: (period) => (period ? `${period.slice(5, 7)}-${period.slice(2, 4)} Mal Alış - Gider` : 'Mal Alış - Gider'),
    convert: convertIncomingToDbsPurchase,
  },
]
