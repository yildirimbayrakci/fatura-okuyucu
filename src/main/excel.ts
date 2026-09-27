// ExcelJS ile rapor dosyası: Faturalar, Kategori Özeti, KDV Özeti, (varsa) Kalemler. Ayrıca mükellef listesi okuma ve
// Excel dönüştürücünün okuma / yazma işleri.

import ExcelJS from 'exceljs'
import type { SheetCell, SheetSpec } from '../core/convert'
import type { ExportPayload } from '../core/exportPayload'
import type { ReportPayload } from '../core/reports'
import { formatRate } from '../core/money'

const MONEY = '#,##0.00;[Red]-#,##0.00'
const HEADER_FILL: ExcelJS.Fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1E3A5F' } }
const TOTAL_FILL: ExcelJS.Fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE8EEF6' } }
const SECTION_FILL: ExcelJS.Fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF1F5F9' } }

function toExcelDate(iso: string): Date | string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso)
  return m ? new Date(Date.UTC(+m[1], +m[2] - 1, +m[3])) : iso
}

function styleHeader(row: ExcelJS.Row) {
  row.font = { bold: true, color: { argb: 'FFFFFFFF' } }
  row.alignment = { vertical: 'middle', wrapText: true }
  row.height = 30
  row.eachCell((c) => {
    c.fill = HEADER_FILL
  })
}

function colLetter(n: number): string {
  let s = ''
  while (n > 0) {
    const m = (n - 1) % 26
    s = String.fromCharCode(65 + m) + s
    n = Math.floor((n - 1) / 26)
  }
  return s
}

function addInvoicesSheet(wb: ExcelJS.Workbook, p: ExportPayload) {
  const ws = wb.addWorksheet('Faturalar', { views: [{ state: 'frozen', ySplit: 1, xSplit: 2 }] })
  type Col = { header: string; key: string; width: number; money?: boolean; date?: boolean; sum?: boolean }
  const cols: Col[] = [
    { header: 'Yön', key: 'direction', width: 13 },
    { header: 'Mükellef', key: 'client', width: 22 },
    { header: 'Dönem', key: 'period', width: 9 },
    { header: 'Durum', key: 'status', width: 13 },
    { header: 'Belge Türü', key: 'docType', width: 14 },
    { header: 'Tarih', key: 'date', width: 11, date: true },
    { header: 'Fatura No', key: 'no', width: 18 },
    { header: 'Senaryo', key: 'scenario', width: 14 },
    { header: 'Tip', key: 'type', width: 11 },
    { header: 'Karşı Taraf VKN/TCKN', key: 'counterpartyId', width: 14 },
    { header: 'Karşı Taraf Unvanı', key: 'counterpartyName', width: 40 },
    { header: 'Kategori', key: 'category', width: 22 },
    { header: 'Para Birimi', key: 'currency', width: 8 },
    { header: 'Mal/Hizmet Tutarı', key: 'lineTotal', width: 15, money: true, sum: true },
  ]
  for (const rate of p.rates) {
    const r = formatRate(rate)
    cols.push({ header: `KDV Matrahı %${r}`, key: `base_${r}`, width: 15, money: true, sum: true })
    cols.push({ header: `KDV %${r}`, key: `vat_${r}`, width: 13, money: true, sum: true })
  }
  cols.push(
    { header: 'KDV Toplam', key: 'vat', width: 14, money: true, sum: true },
    { header: 'Diğer Vergiler', key: 'otherTaxes', width: 12, money: true, sum: true },
    { header: 'Vergiler Dahil', key: 'taxInclusive', width: 15, money: true, sum: true },
    { header: 'Tevkifat', key: 'withholding', width: 12, money: true, sum: true },
    { header: 'G.V. Stopajı', key: 'incomeTaxWithholding', width: 12, money: true, sum: true },
    { header: 'Ödenecek', key: 'payable', width: 15, money: true, sum: true },
    { header: 'Kaynak', key: 'source', width: 10 },
    { header: 'Uyarılar', key: 'issues', width: 40 },
    { header: 'ETTN', key: 'ettn', width: 38 },
    { header: 'Dosya', key: 'file', width: 60 },
  )
  ws.columns = cols.map((c) => ({
    header: c.header,
    key: c.key,
    width: c.width,
    style: c.money ? { numFmt: MONEY } : c.date ? { numFmt: 'dd.mm.yyyy' } : {},
  }))
  styleHeader(ws.getRow(1))

  for (const inv of p.invoices) {
    const row: Record<string, unknown> = { ...inv, date: toExcelDate(inv.date) }
    delete row.perRate
    for (const rate of p.rates) {
      const r = formatRate(rate)
      row[`base_${r}`] = inv.perRate[r]?.base ?? null
      row[`vat_${r}`] = inv.perRate[r]?.vat ?? null
    }
    ws.addRow(row)
  }

  const first = 2
  const last = p.invoices.length + 1
  ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: cols.length } }
  if (p.invoices.length) {
    // SUBTOTAL(109): Excel'de filtre uygulandığında yalnızca görünen satırları toplar.
    const totalRow = ws.addRow({ direction: 'TOPLAM', counterpartyName: `${p.invoices.length} fatura (filtreye göre değişir)` })
    cols.forEach((c, i) => {
      if (!c.sum) return
      const L = colLetter(i + 1)
      totalRow.getCell(i + 1).value = { formula: `SUBTOTAL(109,${L}${first}:${L}${last})` }
    })
    totalRow.font = { bold: true }
    totalRow.eachCell({ includeEmpty: true }, (c) => {
      c.fill = TOTAL_FILL
    })
  }
}

function addCategorySheet(wb: ExcelJS.Workbook, p: ExportPayload) {
  const ws = wb.addWorksheet('Kategori Özeti')
  ws.columns = [
    { key: 'a', width: 34 },
    { key: 'b', width: 10 },
    { key: 'c', width: 8 },
    { key: 'd', width: 16, style: { numFmt: MONEY } },
    { key: 'e', width: 15, style: { numFmt: MONEY } },
    { key: 'f', width: 16, style: { numFmt: MONEY } },
    { key: 'g', width: 13, style: { numFmt: MONEY } },
    { key: 'h', width: 16, style: { numFmt: MONEY } },
  ]
  ws.addRow([p.title]).font = { bold: true, size: 14 }
  ws.addRow([`Oluşturma: ${new Date(p.generatedAt).toLocaleString('tr-TR')}`])
  ws.addRow([`Filtre: ${p.filterDescription}`])
  ws.addRow([])

  const directions = [...new Set(p.categorySummary.map((s) => s.directionLabel))]
  for (const dir of directions) {
    const section = ws.addRow([dir])
    section.font = { bold: true, size: 12 }
    section.getCell(1).fill = SECTION_FILL
    styleHeader(ws.addRow(['Kategori', 'Para Birimi', 'Adet', 'KDV Matrahı', 'KDV', 'Vergiler Dahil', 'Tevkifat', 'Ödenecek']))
    const items = p.categorySummary.filter((s) => s.directionLabel === dir)
    const start = ws.rowCount + 1
    for (const s of items) ws.addRow([s.category, s.currency, s.count, s.base, s.vat, s.taxInclusive, s.withholding, s.payable])
    const end = ws.rowCount
    const total = ws.addRow(['Toplam', '', { formula: `SUM(C${start}:C${end})` }])
    for (const col of ['D', 'E', 'F', 'G', 'H']) ws.getCell(`${col}${total.number}`).value = { formula: `SUM(${col}${start}:${col}${end})` }
    total.font = { bold: true }
    total.eachCell({ includeEmpty: true }, (c) => {
      c.fill = TOTAL_FILL
    })
    ws.addRow([])
  }
  if (p.categorySummary.some((s) => s.category === 'İade Faturaları')) {
    ws.addRow(['Not: İade faturaları kategorilere karıştırılmadan ayrı satırda toplanmıştır.']).font = { italic: true }
  }
  if (new Set(p.categorySummary.map((s) => s.currency)).size > 1) {
    ws.addRow(['Not: Farklı para birimleri ayrı satırlarda gösterilir; toplam satırı para birimlerini karıştırır.']).font = { italic: true }
  }
}

function addVatSheet(wb: ExcelJS.Workbook, p: ExportPayload) {
  const ws = wb.addWorksheet('KDV Özeti', { views: [{ state: 'frozen', ySplit: 1 }] })
  ws.columns = [
    { header: 'Yön', key: 'directionLabel', width: 16 },
    { header: 'KDV Oranı', key: 'rate', width: 10 },
    { header: 'Para Birimi', key: 'currency', width: 10 },
    { header: 'Fatura Adedi', key: 'count', width: 12 },
    { header: 'KDV Matrahı', key: 'base', width: 18, style: { numFmt: MONEY } },
    { header: 'KDV', key: 'vat', width: 16, style: { numFmt: MONEY } },
  ]
  styleHeader(ws.getRow(1))
  for (const v of p.vatSummary) ws.addRow({ ...v, rate: `%${formatRate(v.rate)}` })
}

function addLinesSheet(wb: ExcelJS.Workbook, p: ExportPayload) {
  if (!p.lines.length) return
  const ws = wb.addWorksheet('Kalemler', { views: [{ state: 'frozen', ySplit: 1 }] })
  ws.columns = [
    { header: 'Fatura No', key: 'no', width: 18 },
    { header: 'Tarih', key: 'date', width: 11, style: { numFmt: 'dd.mm.yyyy' } },
    { header: 'Karşı Taraf', key: 'counterpartyName', width: 34 },
    { header: 'Kalem', key: 'name', width: 44 },
    { header: 'Miktar', key: 'quantity', width: 10 },
    { header: 'Birim', key: 'unit', width: 8 },
    { header: 'Birim Fiyat', key: 'unitPrice', width: 14, style: { numFmt: MONEY } },
    { header: 'Tutar', key: 'amount', width: 15, style: { numFmt: MONEY } },
    { header: 'KDV %', key: 'vatRate', width: 8 },
    { header: 'KDV', key: 'vatAmount', width: 13, style: { numFmt: MONEY } },
  ]
  styleHeader(ws.getRow(1))
  for (const l of p.lines) ws.addRow({ ...l, date: toExcelDate(l.date) })
  ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: 10 } }
}

export function buildWorkbook(p: ExportPayload): ExcelJS.Workbook {
  const wb = new ExcelJS.Workbook()
  wb.creator = 'Aphos'
  wb.created = new Date(p.generatedAt)
  addInvoicesSheet(wb, p)
  addCategorySheet(wb, p)
  addVatSheet(wb, p)
  addLinesSheet(wb, p)
  return wb
}

export async function writeWorkbook(p: ExportPayload, path: string): Promise<void> {
  await buildWorkbook(p).xlsx.writeFile(path)
}

// ---------------------------------------------------------------- Dönem raporu (Raporlar sayfası)

function sectionRow(ws: ExcelJS.Worksheet, text: string) {
  const r = ws.addRow([text])
  r.font = { bold: true, size: 12 }
  r.getCell(1).fill = SECTION_FILL
}

function totalRow(r: ExcelJS.Row) {
  r.font = { bold: true }
  r.eachCell({ includeEmpty: true }, (c) => {
    c.fill = TOTAL_FILL
  })
}

function addReportSummarySheet(wb: ExcelJS.Workbook, p: ReportPayload) {
  const ws = wb.addWorksheet('Özet')
  ws.columns = [
    { key: 'a', width: 44 },
    { key: 'b', width: 10 },
    { key: 'c', width: 18, style: { numFmt: MONEY } },
    { key: 'd', width: 16, style: { numFmt: MONEY } },
    { key: 'e', width: 16, style: { numFmt: MONEY } },
  ]
  ws.addRow([p.title]).font = { bold: true, size: 14 }
  ws.addRow([`Mükellef: ${p.clientName} (${p.clientIds.join(', ')})`])
  ws.addRow([`Dönem: ${p.periodLabel}`])
  ws.addRow([`Oluşturma: ${new Date(p.generatedAt).toLocaleString('tr-TR')}`])
  ws.addRow([])

  sectionRow(ws, 'Dönem durumu')
  const c = p.checklist
  for (const [label, n] of [
    ['Belge (hariç tutulanlar dışında)', c.total],
    ['İşlendi', c.done],
    ['Bekleyen (yeni / kontrol edildi)', c.waiting],
    ['Sorulacak', c.ask],
    ['Kategorisiz', c.uncategorized],
    ['Uyarılı', c.warnings],
    ['Kontrol bekleyen fiş', c.unreviewedReceipts],
    ['Kontrol bekleyen araç satış sözleşmesi', c.unreviewedContracts ?? 0],
    ['TL dışı para birimi', c.foreign],
  ] as const)
    ws.addRow([label, n])
  ws.addRow([])

  const side = (title: string, s: ReportPayload['vat']['out']) => {
    sectionRow(ws, title)
    styleHeader(ws.addRow(['KDV oranı', 'Adet', 'KDV Matrahı', 'KDV', 'Tevkifat']))
    for (const r of s.rates) ws.addRow([`%${formatRate(r.rate)}`, r.count, r.base, r.vat, r.withholding])
    totalRow(ws.addRow(['Toplam', s.docs, s.total.base, s.total.vat, s.total.withholding]))
    const notes = [s.receipts && `${s.receipts} yazar kasa fişi dahil`, s.returns && `${s.returns} iade faturası dahil`].filter(Boolean)
    if (notes.length) ws.addRow([notes.join(' · ')]).font = { italic: true }
    ws.addRow([])
  }
  side('Hesaplanan KDV (satışlar)', p.vat.out)
  side('İndirilecek KDV (alışlar)', p.vat.in)

  sectionRow(ws, 'KDV hesabı')
  const lines: [string, number][] = [
    ['Satışlardaki KDV', p.vat.out.total.vat],
    ['− Alıcının tevkif ettiği KDV', p.vat.withheldBySales],
    ['= Beyan edilecek hesaplanan KDV', p.vat.outputDue],
    ['− İndirilecek KDV', p.vat.in.total.vat],
    [p.vat.net >= 0 ? '= Bu dönemin ödenecek KDV farkı' : '= Sonraki döneme devreden (bu dönem)', Math.abs(p.vat.net)],
    ['KDV-2 (alışlardaki tevkifat, sorumlu sıfatıyla)', p.vat.kdv2],
  ]
  for (const [label, v] of lines) {
    const r = ws.addRow([label, '', v])
    if (label.startsWith('=')) r.font = { bold: true }
  }
  ws.addRow([])
  ws.addRow(['Not: Önceki dönemden devreden KDV dahil değildir. Kontrol amaçlıdır; beyanname öncesi muhasebe kayıtlarıyla karşılaştırın.']).font = {
    italic: true,
  }
  if (p.vat.foreign) ws.addRow([`Not: TL dışı para birimindeki ${p.vat.foreign} belge toplamlara katılmadı.`]).font = { italic: true }
}

function addBabsSheet(wb: ExcelJS.Workbook, name: string, above: ReportPayload['babs']['ba'], below: ReportPayload['babs']['ba'], limit: number) {
  const ws = wb.addWorksheet(name, { views: [{ state: 'frozen', ySplit: 1 }] })
  ws.columns = [
    { header: 'VKN / TCKN', key: 'id', width: 14 },
    { header: 'Unvan', key: 'name', width: 48 },
    { header: 'Belge Sayısı', key: 'count', width: 12 },
    { header: 'KDV Hariç Tutar', key: 'base', width: 18, style: { numFmt: MONEY } },
  ]
  styleHeader(ws.getRow(1))
  for (const r of above) ws.addRow({ id: r.id, name: r.name ?? '', count: r.count, base: r.base })
  if (!above.length) ws.addRow({ name: `Sınırı (${limit.toLocaleString('tr-TR')} TL) aşan karşı taraf yok` }).font = { italic: true }
  if (below.length) {
    ws.addRow([])
    ws.addRow(['', `Sınırın altında kalanlar (bildirilmez, bilgi için)`]).font = { italic: true, color: { argb: 'FF6B7482' } }
    for (const r of below) ws.addRow({ id: r.id, name: r.name ?? '', count: r.count, base: r.base }).font = { color: { argb: 'FF6B7482' } }
  }
}

function addGapsSheet(wb: ExcelJS.Workbook, p: ReportPayload) {
  const ws = wb.addWorksheet('Numara Boşlukları', { views: [{ state: 'frozen', ySplit: 1 }] })
  ws.columns = [
    { header: 'Seri + Yıl', key: 'series', width: 12 },
    { header: 'İlk Numara', key: 'first', width: 20 },
    { header: 'Son Numara', key: 'last', width: 20 },
    { header: 'Fatura', key: 'count', width: 9 },
    { header: 'Eksik', key: 'missingCount', width: 9 },
    { header: 'Eksik Numaralar', key: 'missing', width: 90 },
  ]
  styleHeader(ws.getRow(1))
  for (const g of p.gaps)
    ws.addRow({ ...g, missing: g.missing.join(', ') + (g.missingCount > g.missing.length ? ` … (+${g.missingCount - g.missing.length})` : '') })
  ws.addRow([])
  ws.addRow(['Not: Boşluk, iptal edilmiş ya da uygulamaya henüz aktarılmamış satış faturasını gösterebilir.']).font = { italic: true }
}

export function buildReportWorkbook(p: ReportPayload): ExcelJS.Workbook {
  const wb = new ExcelJS.Workbook()
  wb.creator = 'Aphos'
  wb.created = new Date(p.generatedAt)
  addReportSummarySheet(wb, p)
  addBabsSheet(wb, 'Form Ba (alış)', p.babs.ba, p.babs.baBelow, p.babs.limit)
  addBabsSheet(wb, 'Form Bs (satış)', p.babs.bs, p.babs.bsBelow, p.babs.limit)
  addGapsSheet(wb, p)
  return wb
}

export async function writeReportWorkbook(p: ReportPayload, path: string): Promise<void> {
  await buildReportWorkbook(p).xlsx.writeFile(path)
}

/** İlk dolu sayfanın hücre metinleri (Excel satır 1 = dizi 0); mükellef listesi yüklemede kullanılır. */
export async function readSheetRows(path: string): Promise<string[][]> {
  const wb = new ExcelJS.Workbook()
  try {
    await wb.xlsx.readFile(path)
  } catch (err) {
    throw openError(err)
  }
  const ws = wb.worksheets.find((w) => w.actualRowCount > 0)
  if (!ws) return []
  const rows: string[][] = []
  for (let r = 1; r <= ws.rowCount; r++) {
    const row = ws.getRow(r)
    const cells: string[] = []
    for (let c = 1; c <= row.cellCount; c++) cells.push(row.getCell(c).text.trim())
    rows.push(cells)
  }
  return rows
}

function openError(err: unknown): Error {
  if ((err as NodeJS.ErrnoException).code) return new Error(`Dosya açılamadı: ${(err as Error).message}`)
  return new Error('Dosya okunamadı. Yalnız .xlsx desteklenir; eski .xls dosyasını Excel\'de "Excel Çalışma Kitabı (.xlsx)" olarak kaydedin.')
}

/** Hücre değeri: sayı sayı olarak kalır, tarih "YYYY-MM-DDTHH:mm" metni, formül sonucu, zengin metin düz metin. */
function cellValue(cell: ExcelJS.Cell): SheetCell {
  const v = cell.value
  if (v === null || v === undefined) return null
  if (typeof v === 'number') return Number.isFinite(v) ? v : null
  if (typeof v === 'string') return v
  if (typeof v === 'boolean') return v ? 'DOĞRU' : 'YANLIŞ'
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? null : v.toISOString().slice(0, 16)
  if (typeof v === 'object' && 'result' in v) {
    const r = v.result
    if (r instanceof Date) return r.toISOString().slice(0, 16)
    if (typeof r === 'number' || typeof r === 'string') return r
    return null
  }
  return cell.text || null
}

/** Excel dönüştürücü: ilk dolu sayfanın değerleri (Excel satır 1 = dizi 0). */
export async function readSheetValues(path: string): Promise<SheetCell[][]> {
  const wb = new ExcelJS.Workbook()
  try {
    await wb.xlsx.readFile(path)
  } catch (err) {
    throw openError(err)
  }
  const ws = wb.worksheets.find((w) => w.actualRowCount > 0)
  if (!ws) return []
  const rows: SheetCell[][] = []
  for (let r = 1; r <= ws.rowCount; r++) {
    const row = ws.getRow(r)
    const cells: SheetCell[] = []
    for (let c = 1; c <= row.cellCount; c++) cells.push(cellValue(row.getCell(c)))
    rows.push(cells)
  }
  return rows
}

/** Excel dönüştürücü: şablon biçiminde sayfa (başlıklar ortalı + kaydırmalı, sütun genişlikleri ve sayı biçimleri). */
export async function writeSheetSpec(spec: SheetSpec, path: string): Promise<void> {
  const wb = new ExcelJS.Workbook()
  const ws = wb.addWorksheet(spec.name || 'Sayfa1')
  ws.columns = spec.columns.map((c) => ({ width: c.width ?? 12, style: c.numFmt ? { numFmt: c.numFmt } : {} }))
  const head = ws.addRow(spec.columns.map((c) => c.header))
  head.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true }
  if (spec.headerBold) head.font = { bold: true }
  if (spec.headerHeight) head.height = spec.headerHeight
  for (const r of spec.rows) ws.addRow(r.map((v) => (v === null ? undefined : v)))
  await wb.xlsx.writeFile(path)
}

export async function writeSheetRows(path: string, rows: (string | number)[][], sheetName = 'Sayfa1'): Promise<void> {
  const wb = new ExcelJS.Workbook()
  const ws = wb.addWorksheet(sheetName)
  for (const r of rows) ws.addRow(r)
  await wb.xlsx.writeFile(path)
}
