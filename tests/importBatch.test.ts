import { describe, expect, it } from 'vitest'
import { finalizeInvoice } from '../src/core/build'
import { emptyDb, mergeIntoDb } from '../src/core/db'
import { addBatch, QUIET_MERGE_MS, summarizeBatch, type ImportBatch } from '../src/core/importBatch'
import { buildRows } from '../src/core/report'
import type { Client, Invoice } from '../src/core/types'

const A: Client = { id: 'mA', name: 'A Ltd', taxIds: ['1099001213'] }
const B: Client = { id: 'mB', name: 'B Tic', taxIds: ['0199001050'] }

function inv(key: string, buyer: string, p: Partial<Invoice> = {}): Invoice {
  return finalizeInvoice({
    key,
    no: 'ABC2026' + key.padStart(9, '0'),
    date: '2026-09-10',
    currency: 'TRY',
    seller: { id: '3099001440', name: 'SATICI' },
    buyer: { id: buyer },
    lineTotal: 100,
    vat: [{ rate: 20, base: 100, amount: 20 }],
    taxInclusive: 120,
    payable: 120,
    source: { kind: 'qr', file: 'C:/x.pdf', fileName: 'x.pdf', importedAt: '' },
    issues: [],
    ...p,
  })
}

function batch(p: Partial<ImportBatch>): ImportBatch {
  return { id: 'b1', startedAt: 0, updatedAt: 0, origin: 'manual', files: 1, keys: [], newKeys: [], problems: [], ...p }
}

describe('Son yükleme partileri', () => {
  it('elle yüklemeler ayrı parti; telefondan kısa aralıkla gelenler aynı mükellefte birleşir', () => {
    let list = addBatch([], batch({ id: 'b1', origin: 'phone', clientId: 'mA', startedAt: 1000, updatedAt: 2000, keys: ['k1'], newKeys: ['k1'] }))
    list = addBatch(list, batch({ id: 'b2', origin: 'phone', clientId: 'mA', startedAt: 5000, updatedAt: 6000, keys: ['k2', 'k1'], newKeys: ['k2'] }))
    expect(list).toHaveLength(1)
    expect(list[0]).toMatchObject({ id: 'b1', files: 2, keys: ['k1', 'k2'], newKeys: ['k1', 'k2'], updatedAt: 6000 })
    // Başka mükellef, uzun ara ya da elle yükleme: yeni parti
    list = addBatch(list, batch({ id: 'b3', origin: 'phone', clientId: 'mB', startedAt: 7000 }))
    list = addBatch(list, batch({ id: 'b4', origin: 'phone', clientId: 'mB', startedAt: 7000 + QUIET_MERGE_MS + 1 }))
    list = addBatch(list, batch({ id: 'b5', origin: 'manual', clientId: 'mB', startedAt: 8000 + QUIET_MERGE_MS }))
    expect(list.map((b) => b.id)).toEqual(['b5', 'b4', 'b3', 'b1'])
    for (let i = 0; i < 20; i++) list = addBatch(list, batch({ id: `m${i}` }))
    expect(list).toHaveLength(10)
  })

  it('özet: yeni / zaten kayıtlı / seçilen mükellef yerine başka yere giden', () => {
    const db = { ...emptyDb(), invoices: [inv('k1', A.taxIds[0]), inv('k2', B.taxIds[0]), inv('k3', '9999999999')], settings: { clients: [A, B], parties: {} } }
    db.invoices[2].clientId = 'mA'
    const rows = buildRows(db)
    const b = batch({ clientId: 'mA', keys: ['k1', 'k2', 'k3'], newKeys: ['k1', 'k2'] })
    // k2'nin alıcısı B: A seçilse de B'ye gider
    expect(summarizeBatch(b, rows)).toEqual({ docs: 3, fresh: 2, existing: 1, elsewhere: 1 })
  })

  it('zaten kayıtlı ama mükellefsiz belge, yüklerken seçilen mükellefe atanır; atanmış olana dokunulmaz', () => {
    const loose = inv('k1', '9999999999')
    const owned = { ...inv('k2', '9999999999'), clientId: 'mB' }
    const { invoices, stats } = mergeIntoDb([loose, owned], [
      { ...loose, clientId: 'mA' },
      { ...owned, clientId: 'mA' },
    ])
    expect(stats.duplicates).toBe(2)
    expect(invoices.find((i) => i.key === 'k1')?.clientId).toBe('mA')
    expect(invoices.find((i) => i.key === 'k2')?.clientId).toBe('mB')
  })
})
