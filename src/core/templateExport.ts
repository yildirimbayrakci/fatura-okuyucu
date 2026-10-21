// Belgeler sayfasının Excel çıktısında dönüştürücü şablonları (Araçlar › Excel dönüştürücü'nün hedef şablonları): listedeki
// alışlar İşletme Gider Şablonu'na ("Mal Alış - Gider"), satışlar İşletme Satışlar Şablonu'na ("SATIŞLAR EARŞİV") yazılır. Satır
// kuralları convert.ts'te (giderSheet / satisSheet); burada Aphos belgesi -> TemplateDoc (BELGE TÜRÜ kodu, KDV oranı başına
// satırlar, DBS gider türü için kalem adları) ve belgeye özgü uyarılar.

import type { Converter, ConvertIssue, RateTotal, SheetSpec, TemplateDoc, TemplateLine } from './convert'
import { awaitsReview, DOC_KIND_LABEL, docKind } from './docTypes'
import { round2 } from './money'
import type { Row } from './report'
import type { Invoice } from './types'

export interface TemplateExportIssue {
  no: string
  /** Karşı taraf unvanı (yoksa VKN) */
  party: string
  text: string
  level: ConvertIssue['level']
}

export interface TemplateExport {
  sheet: SheetSpec
  totals: RateTotal[]
  /** Şablona yazılan belge sayısı */
  docs: number
  /** Şablonun yönünde olmayan belgeler (alış şablonunda satışlar, satış şablonunda alışlar); yazılmadı */
  otherSide: number
  /** Mükellefe atanmamış, yönü belli olmayan belgeler; yazılmadı */
  unknownSide: number
  /** Tutarı olmayan belgeler; yazılmadı (uyarılarda) */
  empty: number
  /** Yazılan belgelerin ayrı mükellef sayısı */
  clients: number
  issues: TemplateExportIssue[]
  /** En çok görülen kayıt dönemi (YYYY-MM); dosya adı için */
  period?: string
}

/**
 * BELGE TÜRÜ kodu. Şablon örneklerinde e-Fatura "EFAT", e-Arşiv "EAFAT"; fiş, noter makbuzu, e-SMM ve araç satış sözleşmesinin
 * kodu bilinmiyor: null (boş bırakılır, uyarılır).
 */
export function templateDocCode(inv: Pick<Invoice, 'scenario'>): string | null {
  if (docKind(inv) !== 'fatura') return null
  return inv.scenario === 'EARSIVFATURA' ? 'EAFAT' : 'EFAT'
}

/** Önerilen dosya adı (uzantısız), kayıt günüyle: "İşletme Satışlar Raporu 27_09_2026". */
export function templateExportFileName(conv: Pick<Converter, 'exportFile'>, day = new Date()): string {
  const p = (n: number) => String(n).padStart(2, '0')
  return `${conv.exportFile} ${p(day.getDate())}_${p(day.getMonth() + 1)}_${day.getFullYear()}`
}

function money(n: number): string {
  return n.toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
}

/** KDV satırları oran başına toplanır; matrahı ve KDV'si sıfır olan oran alınmaz. */
function rateLines(inv: Invoice): TemplateLine[] {
  const byRate = new Map<number, TemplateLine>()
  for (const v of inv.vat) {
    const x = byRate.get(v.rate) ?? { rate: v.rate, base: 0, vat: 0 }
    x.base += v.base
    x.vat += v.amount
    byRate.set(v.rate, x)
  }
  return [...byRate.values()]
    .map((x) => ({ rate: x.rate, base: round2(x.base), vat: round2(x.vat) }))
    .filter((x) => x.base || x.vat)
    .sort((a, b) => a.rate - b.rate)
}

/** Kalem adları: XML / fiş kalemleri, yoksa PDF'ten okunan kalem metni (" | " ile ayrılmış). Belge notu alınmaz. */
function itemNames(inv: Invoice): string[] {
  if (inv.lines?.length) return inv.lines.map((l) => l.name)
  return inv.itemsText?.split('|').map((s) => s.trim()).filter(Boolean) ?? []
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

/**
 * Listedeki belgeleri dönüştürücünün hedef şablonuna yazar: alış şablonuna alışlar, satış şablonuna satışlar (tarih, belge no
 * sırasıyla; gider şablonu kendi sırasını kullanır). Kodu bilinmeyen belge türü, kontrol edilmemiş fotoğraf, tarihsiz, döviz,
 * tevkifat, stopaj ve diğer vergiler uyarılır.
 */
export function buildTemplateExport(conv: Converter, rows: Row[]): TemplateExport {
  const direction = conv.kind === 'purchase' ? 'in' : 'out'
  const picked = rows
    .filter((r) => r.direction === direction)
    .sort((a, b) => a.inv.date.localeCompare(b.inv.date) || collator.compare(a.inv.no, b.inv.no))

  const docs: TemplateDoc[] = []
  // Yazılan belgeler (TemplateDoc.row - 1 sırasıyla)
  const used: Row[] = []
  const usedAt: number[] = []
  // Uyarılar belge sırasıyla: at = picked içindeki sıra
  const issues: (TemplateExportIssue & { at: number })[] = []
  const ref = (r: Row) => ({ no: r.inv.no, party: r.counterparty.name || r.counterparty.id })
  let empty = 0

  for (const [at, r] of picked.entries()) {
    const inv = r.inv
    const issue = (text: string, level: ConvertIssue['level'] = 'warn') => issues.push({ ...ref(r), text, level, at })

    let lines = rateLines(inv)
    if (!lines.length) {
      if (!inv.lineTotal) {
        empty++
        issue('Tutar yok: yazılmadı')
        continue
      }
      lines = [{ rate: 0, base: round2(inv.lineTotal), vat: 0 }]
      issue('KDV satırı yok: mal/hizmet tutarı %0 satırı olarak yazıldı')
    }

    const kind = docKind(inv)
    const code = templateDocCode(inv)
    if (code === null) issue(`${DOC_KIND_LABEL[kind]}: BELGE TÜRÜ kodu bilinmiyor, boş bırakıldı`)
    if (awaitsReview(inv)) issue('Fotoğraftan okundu, henüz kontrol edilmedi')
    if (r.status === 'excluded') issue('Hariç tutulan belge')
    if (!inv.date) issue('Tarihsiz belge: tarih boş bırakıldı')
    const currency = (inv.currency || 'TRY').toLocaleUpperCase('tr')
    if (currency !== 'TRY' && currency !== 'TL') issue(`${currency} belgesi: tutarlar ${currency} cinsinden yazıldı (kur yok)`)
    if (inv.withholding) issue(`Tevkifatlı fatura, tevkifat ${money(inv.withholding)}: tevkifat sütunlarını elle doldurun`)
    if (inv.incomeTaxWithholding) issue(`G.V. stopajı ${money(inv.incomeTaxWithholding)}: stopaj sütunlarını elle doldurun`)
    if (inv.otherTaxes) issue(`Diğer vergiler ${money(inv.otherTaxes)} (ÖİV vb.) yeni dosyaya aktarılmadı`, 'info')

    used.push(r)
    usedAt.push(at)
    docs.push({
      row: used.length,
      no: inv.no,
      date: inv.date || undefined,
      // Tip yalnız faturalarda (fiş, makbuz, sözleşme kendi tipini taşır)
      type: kind === 'fatura' ? (inv.type ?? '') : '',
      party: { taxId: r.counterparty.id, name: r.counterparty.name ?? '' },
      lines,
      code,
      items: itemNames(inv),
    })
  }

  const t = conv.build(docs)
  for (const i of t.issues) issues.push({ ...ref(used[i.row - 1]), text: i.text, level: i.level, at: usedAt[i.row - 1] })
  return {
    sheet: t.sheet,
    totals: t.totals,
    docs: docs.length,
    otherSide: rows.filter((r) => r.direction !== direction && r.direction !== 'unknown').length,
    unknownSide: rows.filter((r) => r.direction === 'unknown').length,
    empty,
    clients: new Set(used.map((r) => r.clientId ?? '_')).size,
    issues: issues.sort((a, b) => a.at - b.at).map((i) => ({ no: i.no, party: i.party, text: i.text, level: i.level })),
    period: mostCommon(used.map((r) => r.period)),
  }
}
