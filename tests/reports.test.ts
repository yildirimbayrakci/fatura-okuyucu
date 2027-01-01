import ExcelJS from 'exceljs'
import { describe, expect, it } from 'vitest'
import { finalizeInvoice } from '../src/core/build'
import { emptyDb } from '../src/core/db'
import { buildRows } from '../src/core/report'
import { babsReport, invoiceNumberGaps, periodChecklist, periodRows, vatReport, type ReportPayload } from '../src/core/reports'
import { RECEIPT_SCENARIO } from '../src/core/receipt/toInvoice'
import type { Db, Invoice } from '../src/core/types'
import { withWork } from '../src/core/work'
import { buildReportWorkbook } from '../src/main/excel'
import { DEFAULT_FILTERS, rowMatches } from '../src/renderer/src/filters'

const ME = '1099001213'
const S1 = '0199001050'
const S2 = '3099001440'
const C1 = '6099001816'

let n = 0
function inv(p: Partial<Invoice>): Invoice {
  n++
  return finalizeInvoice({
    key: `k${n}`,
    no: `ABC2026${String(n).padStart(9, '0')}`,
    date: '2026-07-10',
    currency: 'TRY',
    seller: { id: S1, name: 'SATICI 1' },
    buyer: { id: ME, name: 'BİZ' },
    lineTotal: 1000,
    vat: [{ rate: 20, base: 1000, amount: 200 }],
    taxInclusive: 1200,
    payable: 1200,
    source: { kind: 'qr', file: 'a.pdf', fileName: 'a.pdf', importedAt: '' },
    issues: [],
    ...p,
  })
}

function sale(no: string, p: Partial<Invoice> = {}): Invoice {
  return inv({ no, seller: { id: ME, name: 'BİZ' }, buyer: { id: C1, name: 'MÜŞTERİ' }, ...p })
}

function db(invoices: Invoice[]): Db {
  const d = emptyDb()
  d.invoices = invoices
  d.settings.clients = [{ id: 'm1', name: 'BİZ', taxIds: [ME] }]
  return d
}

describe('KDV özeti', () => {
  it('satış KDV − alıcının tevkifatı − indirilecek KDV; KDV-2 ayrı; fişler indirime dahil', () => {
    const d = db([
      sale('ABC2026000000001', { vat: [{ rate: 20, base: 10000, amount: 2000 }], withholding: 1000, taxInclusive: 12000, payable: 11000 }),
      inv({ vat: [{ rate: 20, base: 3000, amount: 600 }], withholding: 300 }),
      inv({ seller: { id: S2 }, vat: [{ rate: 10, base: 500, amount: 50 }] }),
      inv({ scenario: RECEIPT_SCENARIO, buyer: { id: '' }, clientId: 'm1', vat: [{ rate: 10, base: 100, amount: 10 }] }),
      inv({ currency: 'USD', vat: [{ rate: 20, base: 99, amount: 19.8 }] }),
    ])
    const v = vatReport(periodRows(buildRows(d), 'm1', '2026-07'))
    expect(v.out.total).toMatchObject({ base: 10000, vat: 2000, withholding: 1000 })
    expect(v.withheldBySales).toBe(1000)
    expect(v.outputDue).toBe(1000)
    expect(v.in.rates.map((r) => [r.rate, r.count, r.base, r.vat])).toEqual([
      [20, 1, 3000, 600],
      [10, 2, 600, 60],
    ])
    expect(v.in.receipts).toBe(1)
    expect(v.kdv2).toBe(300)
    expect(v.net).toBe(340)
    expect(v.foreign).toBe(1)
  })

  it('"Hariç" belgeler ve başka dönemler rapora girmez', () => {
    const a = withWork(inv({}), 'm1', { status: 'excluded' })
    const b = inv({ date: '2026-08-02' })
    const c = withWork(inv({ date: '2026-07-30' }), 'm1', { period: '2026-08' })
    const rows = periodRows(buildRows(db([a, b, c])), 'm1', '2026-08')
    expect(rows.map((r) => r.inv.key).sort()).toEqual([b.key, c.key].sort())
    expect(periodChecklist(rows)).toMatchObject({ total: 2, waiting: 2, done: 0 })
  })
})

describe('Ba / Bs', () => {
  it('aynı karşı tarafla aylık KDV hariç toplam sınırı aşınca listelenir; fişler varsayılan olarak dışarıda', () => {
    const d = db([
      inv({ vat: [{ rate: 20, base: 3000, amount: 600 }] }),
      inv({ vat: [{ rate: 20, base: 2500, amount: 500 }] }),
      inv({ seller: { id: S2 }, vat: [{ rate: 20, base: 4999, amount: 999.8 }] }),
      sale('ABC2026000000005', { vat: [{ rate: 20, base: 7000, amount: 1400 }] }),
      inv({ scenario: RECEIPT_SCENARIO, seller: { id: S2 }, buyer: { id: '' }, clientId: 'm1', vat: [{ rate: 20, base: 10, amount: 2 }] }),
    ])
    const rows = periodRows(buildRows(d), 'm1', '2026-07')
    const r = babsReport(rows, d)
    expect(r.limit).toBe(5000)
    expect(r.ba.map((x) => [x.id, x.count, x.base])).toEqual([[S1, 2, 5500]])
    expect(r.baBelow.map((x) => x.id)).toEqual([S2])
    expect(r.bs.map((x) => [x.id, x.count, x.base])).toEqual([[C1, 1, 7000]])
    expect(r.receiptsSkipped).toBe(1)
    const withReceipts = babsReport(rows, d, { includeReceipts: true })
    expect(withReceipts.ba.map((x) => [x.id, x.base])).toEqual([
      [S1, 5500],
      [S2, 5009],
    ])
    d.settings.babsLimit = 6000
    expect(babsReport(rows, d).ba).toEqual([])
  })
})

describe('satış faturası numara boşlukları', () => {
  it('seri + yıl bazında atlanan numaraları bulur', () => {
    const d = db([
      sale('ABC2026000000001'),
      sale('ABC2026000000002'),
      sale('ABC2026000000005'),
      sale('XYZ2026000000010'),
      sale('XYZ2026000000011'),
      inv({ no: 'DEF2026000000001' }),
    ])
    const gaps = invoiceNumberGaps(buildRows(d))
    expect(gaps.map((g) => [g.series, g.count, g.missingCount, g.missing])).toEqual([
      ['ABC2026', 3, 2, ['ABC2026000000003', 'ABC2026000000004']],
      ['XYZ2026', 2, 0, []],
    ])
  })
})

describe('tarihsiz belgeler', () => {
  it('dönemi boş belge yalnız "Tarihsiz" filtresinde görünür', () => {
    const r = buildRows(db([inv({ date: '' })]))[0]
    expect(r.period).toBe('')
    expect(rowMatches(r, { ...DEFAULT_FILTERS, period: 'none' })).toBe(true)
    expect(rowMatches(r, { ...DEFAULT_FILTERS, period: '2026' })).toBe(false)
    expect(rowMatches(r, DEFAULT_FILTERS)).toBe(true)
  })
})

describe('dönem raporu Excel', () => {
  it('Özet, Ba, Bs ve numara boşlukları sayfalarını üretir', async () => {
    const d = db([inv({ vat: [{ rate: 20, base: 6000, amount: 1200 }] }), sale('ABC2026000000001'), sale('ABC2026000000003')])
    const rows = buildRows(d)
    const pr = periodRows(rows, 'm1', '2026-07')
    const payload: ReportPayload = {
      title: 'Dönem Raporu',
      clientName: 'BİZ',
      clientIds: [ME],
      period: '2026-07',
      periodLabel: 'Temmuz 2026',
      generatedAt: '2026-09-24T10:00:00Z',
      checklist: periodChecklist(pr),
      vat: vatReport(pr),
      babs: babsReport(pr, d),
      gaps: invoiceNumberGaps(rows),
    }
    const buf = await buildReportWorkbook(payload).xlsx.writeBuffer()
    const wb = new ExcelJS.Workbook()
    await wb.xlsx.load(buf as ArrayBuffer)
    expect(wb.worksheets.map((w) => w.name)).toEqual(['Özet', 'Form Ba (alış)', 'Form Bs (satış)', 'Numara Boşlukları'])
    const ba = wb.getWorksheet('Form Ba (alış)')!
    expect(ba.getRow(2).getCell(1).value).toBe(S1)
    expect(ba.getRow(2).getCell(4).value).toBe(6000)
    const gaps = wb.getWorksheet('Numara Boşlukları')!
    expect(gaps.getRow(2).getCell(6).value).toBe('ABC2026000000002')
  })
})
