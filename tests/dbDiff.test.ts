import { describe, expect, it } from 'vitest'
import { finalizeInvoice } from '../src/core/build'
import { emptyDb } from '../src/core/db'
import { applyChanges, dedupeInvoices, diffDb, isEmptyChanges } from '../src/core/dbDiff'
import type { Db, Invoice } from '../src/core/types'
import { withWork } from '../src/core/work'

function inv(key: string, p: Partial<Invoice> = {}): Invoice {
  return finalizeInvoice({
    key,
    no: key.toUpperCase().padEnd(16, '0'),
    date: '2026-07-10',
    currency: 'TRY',
    seller: { id: '3350432123', name: 'SATICI' },
    buyer: { id: '1270705309', name: 'A' },
    lineTotal: 100,
    vat: [{ rate: 20, base: 100, amount: 20 }],
    taxInclusive: 120,
    payable: 120,
    source: { kind: 'qr', file: 'a.pdf', fileName: 'a.pdf', importedAt: '2026-08-01T10:00:00.000Z' },
    issues: [],
    ...p,
  })
}

function base(): Db {
  const d = emptyDb()
  return { ...d, invoices: [inv('a'), inv('b'), inv('c')], settings: { ...d.settings, clients: [{ id: 'mA', name: 'A', taxIds: ['1270705309'] }] } }
}

describe('kayıt farkı (diffDb)', () => {
  it('aynı durum için boş fark', () => {
    const d = base()
    expect(isEmptyChanges(diffDb(d, d))).toBe(true)
    expect(isEmptyChanges(diffDb(d, { ...d }))).toBe(true)
  })

  it('yalnız değişen belgeyi gönderir (nesne kimliği)', () => {
    const d = base()
    const next = { ...d, invoices: d.invoices.map((i) => (i.key === 'b' ? withWork(i, 'mA', { status: 'done' }, new Date()) : i)) }
    const c = diffDb(d, next)
    expect(c.upsert.map((i) => i.key)).toEqual(['b'])
    expect(c.remove).toEqual([])
    expect(c.clients).toBeUndefined()
    expect(c.categories).toBeUndefined()
    expect(c.settings).toBeUndefined()
    expect(applyChanges(d, c)).toEqual(next)
  })

  it('silme, ekleme ve anahtar değişimi', () => {
    const d = base()
    // "a" silindi, "c"nin anahtarı değişti (fiş düzeltmesi), "d" eklendi
    const next = { ...d, invoices: [d.invoices[1], { ...d.invoices[2], key: 'c2' }, inv('d')] }
    const c = diffDb(d, next)
    expect(c.upsert.map((i) => i.key)).toEqual(['c2', 'd'])
    expect(c.remove.sort()).toEqual(['a', 'c'])
    expect(applyChanges(d, c).invoices.map((i) => i.key)).toEqual(['b', 'c2', 'd'])
  })

  it('mükellef, kategori, cari ve ayar değişiklikleri', () => {
    const d = base()
    const next: Db = {
      ...d,
      categories: [...d.categories, { id: 'x', name: 'Yeni', color: '#000', direction: 'in', keywords: ['kira'] }],
      settings: { ...d.settings, parties: { '3350432123': { name: 'Düzeltilmiş' } }, babsLimit: 7000 },
    }
    const c = diffDb(d, next)
    expect(c.upsert).toEqual([])
    expect(c.categories).toBe(next.categories)
    expect(c.parties).toBe(next.settings.parties)
    expect(c.clients).toBeUndefined()
    expect(c.settings).toEqual({ babsLimit: 7000 })
    expect(applyChanges(d, c)).toEqual(next)
  })

  it('aynı anahtarlı belgeleri tekilleştirir (ilk sıra, son içerik)', () => {
    const a1 = inv('a', { note: 'eski' })
    const a2 = inv('a', { note: 'yeni' })
    const list = [a1, inv('b'), a2]
    expect(dedupeInvoices(list).map((i) => `${i.key}:${i.note ?? ''}`)).toEqual(['a:yeni', 'b:'])
    const clean = [inv('x')]
    expect(dedupeInvoices(clean)).toBe(clean)
  })
})
