import { describe, expect, it } from 'vitest'
import { finalizeInvoice } from '../src/core/build'
import { inPeriod, openCount, periodOverview, previousMonth, shiftPeriod, sortByWork } from '../src/core/dashboard'
import { emptyDb } from '../src/core/db'
import { RECEIPT_SCENARIO } from '../src/core/receipt/toInvoice'
import { buildRows } from '../src/core/report'
import type { Client, Db, Invoice } from '../src/core/types'
import { withWork } from '../src/core/work'

const A_VKN = '1099001213'
const B_VKN = '0199001050'
const OTHER = '3099001440'
const A: Client = { id: 'mA', name: 'A Ltd', taxIds: [A_VKN], closed: { '2026-07': '2026-08-20T10:00:00.000Z' } }
const B: Client = { id: 'mB', name: 'B Tic', taxIds: [B_VKN] }
const C: Client = { id: 'mC', name: 'C Boş', taxIds: ['3333333333'] }

function inv(key: string, p: Partial<Invoice> = {}): Invoice {
  return finalizeInvoice({
    key,
    no: key.toUpperCase().padEnd(16, '0'),
    date: '2026-07-10',
    currency: 'TRY',
    seller: { id: OTHER, name: 'SATICI' },
    buyer: { id: A_VKN, name: 'A' },
    lineTotal: 100,
    vat: [{ rate: 20, base: 100, amount: 20 }],
    taxInclusive: 120,
    payable: 120,
    source: { kind: 'qr', file: 'a.pdf', fileName: 'a.pdf', importedAt: '2026-08-01T10:00:00.000Z' },
    issues: [],
    ...p,
  })
}

function db(): Db {
  const d = emptyDb()
  d.settings.clients = [A, B, C]
  d.invoices = [
    withWork(inv('a1'), 'mA', { status: 'done' }),
    withWork(inv('a2'), 'mA', { status: 'ask' }),
    inv('a3', { issues: [{ level: 'warn', msg: 'KDV tutmuyor' }] }),
    withWork(inv('a4'), 'mA', { status: 'excluded' }),
    inv('a5', { date: '2026-08-02' }),
    inv('b1', { buyer: { id: B_VKN } }),
    inv('fis', { scenario: RECEIPT_SCENARIO, buyer: { id: '' }, clientId: 'mB', receipt: { confidence: 0.9 } }),
    inv('yok', { buyer: { id: '9999999999' } }),
    inv('tarihsiz', { date: '' }),
  ]
  return d
}

describe('dönem panosu', () => {
  it('dönem seçimi: ay, yıl, tarihsiz, tümü', () => {
    expect(inPeriod('2026-07', '2026-07')).toBe(true)
    expect(inPeriod('2026-07', '2026')).toBe(true)
    expect(inPeriod('2026-07', '2026-08')).toBe(false)
    expect(inPeriod('', 'none')).toBe(true)
    expect(inPeriod('', '2026')).toBe(false)
    expect(inPeriod('', 'all')).toBe(true)
  })

  it('oklar ve bir önceki ay', () => {
    expect(shiftPeriod('2026-01', -1)).toBe('2025-12')
    expect(shiftPeriod('2026', 1)).toBe('2027')
    expect(shiftPeriod('all', 1)).toBe('all')
    expect(previousMonth(new Date(2026, 8, 26))).toBe('2026-08')
    expect(previousMonth(new Date(2026, 0, 5))).toBe('2025-12')
  })

  it('mükellef başına ay durumu; hariç sayılmaz, kapalı ay işaretlenir', () => {
    const d = db()
    const rows = buildRows(d)
    const july = periodOverview(rows, d.settings.clients, '2026-07')
    const a = july.byClient.get('mA')!
    expect(a).toMatchObject({ total: 3, done: 1, ask: 1, waiting: 1, warnings: 1, closed: true })
    expect(openCount(a)).toBe(2)
    const b = july.byClient.get('mB')!
    expect(b).toMatchObject({ total: 2, review: 1, closed: false })
    expect(july.byClient.get('mC')!.total).toBe(0)
    expect(july.unassigned).toBe(1)

    const aug = periodOverview(rows, d.settings.clients, '2026-08')
    expect(aug.byClient.get('mA')!.total).toBe(1)
    expect(aug.byClient.get('mA')!.closed).toBe(false)
    expect(periodOverview(rows, d.settings.clients, '2026').byClient.get('mA')!.total).toBe(4)
    const undated = periodOverview(rows, d.settings.clients, 'none')
    expect(undated.byClient.get('mA')!.total).toBe(1)
    expect(undated.unassigned).toBe(0)
  })

  it('panoda açık işi çok olan önce', () => {
    const d = db()
    const { byClient } = periodOverview(buildRows(d), d.settings.clients, '2026-07')
    expect(sortByWork(d.settings.clients, byClient).map((c) => c.id)).toEqual(['mA', 'mB', 'mC'])
  })
})
