import { describe, expect, it } from 'vitest'
import { finalizeInvoice } from '../src/core/build'
import { assignClients, classify, clientIndex } from '../src/core/categorize'
import { emptyDb, mergeIntoDb } from '../src/core/db'
import { buildRows, suggestClients, summarizeByCategory, summarizeVat } from '../src/core/report'
import type { Db, Invoice } from '../src/core/types'

const OWN = '10000000146'

function inv(p: Partial<Invoice> & { key: string }): Invoice {
  return finalizeInvoice({
    no: p.key.toUpperCase().padEnd(16, '0'),
    date: '2026-07-01',
    currency: 'TRY',
    seller: { id: '1270705309', name: 'ÖRNEK LOJİSTİK' },
    buyer: { id: OWN, name: 'BİZ' },
    lineTotal: 100,
    vat: [{ rate: 20, base: 100, amount: 20 }],
    taxInclusive: 120,
    payable: 120,
    source: { kind: 'qr', file: 'a.pdf', fileName: 'a.pdf', importedAt: '' },
    issues: [],
    ...p,
  })
}

function db(invoices: Invoice[]): Db {
  const d = emptyDb()
  d.invoices = invoices
  d.settings.clients = [{ id: 'm1', name: 'BİZ', taxIds: [OWN] }]
  return d
}

/** Faturanın (ilk) mükellef ataması ile sınıflandırma. */
function cl(i: Invoice, d: Db) {
  return classify(i, d, assignClients(i, clientIndex(d.settings.clients))[0])
}

describe('kategorilendirme', () => {
  it('yönü ve karşı tarafı belirler', () => {
    const d = db([])
    const a = cl(inv({ key: 'a' }), d)
    expect(a.direction).toBe('in')
    expect(a.counterparty.id).toBe('1270705309')
    const b = cl(inv({ key: 'b', seller: { id: OWN }, buyer: { id: '0690043212', name: 'MÜŞTERİ' } }), d)
    expect(b.direction).toBe('out')
    expect(b.counterparty.name).toBe('MÜŞTERİ')
  })

  it('anahtar kelime Türkçe karakterden bağımsız eşleşir', () => {
    const d = db([])
    const c = cl(inv({ key: 'a', itemsText: 'NAKLİYE BEDELİ' }), d)
    expect(c.categorySource).toBe('keyword')
    expect(d.categories.find((x) => x.id === c.categoryId)?.name).toBe('Nakliye / Taşıma')
  })

  it('öncelik: elle seçim > cari varsayılanı > anahtar kelime', () => {
    const d = db([])
    d.settings.parties['1270705309'] = { categoryId: 'cat_6' }
    const i = inv({ key: 'a', itemsText: 'nakliye' })
    expect(cl(i, d).categorySource).toBe('party')
    i.categoryId = 'cat_3'
    expect(cl(i, d)).toMatchObject({ categoryId: 'cat_3', categorySource: 'manual' })
    i.categoryId = null
    expect(cl(i, d)).toMatchObject({ categoryId: null, categorySource: 'manual' })
  })

  it('yalnız alışa ait kategori satışta eşleşmez', () => {
    const d = db([])
    const c = cl(inv({ key: 'a', seller: { id: OWN }, buyer: { id: '0690043212' }, itemsText: 'nakliye' }), d)
    expect(c.categoryId).toBeNull()
  })
})

describe('özetler', () => {
  it('kategori ve KDV özetleri; iade ayrı satırda', () => {
    const d = db([
      inv({ key: 'a', itemsText: 'nakliye' }),
      inv({ key: 'b', itemsText: 'nakliye', vat: [{ rate: 10, base: 100, amount: 10 }], taxInclusive: 110, payable: 110 }),
      inv({ key: 'c', type: 'IADE', itemsText: 'nakliye' }),
    ])
    const rows = buildRows(d)
    const cats = summarizeByCategory(rows)
    expect(cats.map((c) => [c.category, c.count, c.base, c.vat])).toEqual([
      ['Nakliye / Taşıma', 2, 200, 30],
      ['İade Faturaları', 1, 100, 20],
    ])
    expect(summarizeVat(rows).map((v) => [v.rate, v.base, v.vat])).toEqual([
      [20, 200, 40],
      [10, 100, 10],
    ])
  })

  it('mükerrer faturayı eklemez, XML gelirse zenginleştirir ve elle seçimi korur', () => {
    const a = inv({ key: 'k1' })
    a.categoryId = 'cat_2'
    const again = inv({ key: 'k1' })
    const xml = inv({ key: 'k1', source: { kind: 'xml', file: 'a.xml', fileName: 'a.xml', importedAt: '' }, lines: [{ name: 'X' }] })
    const r1 = mergeIntoDb([a], [again])
    expect(r1.stats).toEqual({ added: 0, updated: 0, duplicates: 1 })
    const r2 = mergeIntoDb([a], [xml])
    expect(r2.stats.updated).toBe(1)
    expect(r2.invoices[0].lines).toEqual([{ name: 'X' }])
    expect(r2.invoices[0].categoryId).toBe('cat_2')
  })

  it('mükellefle eşleşmeyen belgelerde en sık geçen kimliği önerir', () => {
    const d = db([inv({ key: 'a' }), inv({ key: 'b', seller: { id: '0690043212' } })])
    d.settings.clients = []
    expect(suggestClients(d)[0].id).toBe(OWN)
    d.settings.clients = [{ id: 'm1', name: 'BİZ', taxIds: [OWN] }]
    expect(suggestClients(d)).toEqual([])
  })
})

describe('anahtar kelime ayrıntıları', () => {
  it('Türkçe ünsüz yumuşamasını tanır (toprak -> TOPRAĞI)', () => {
    const d = db([])
    const c = cl(inv({ key: 'a', itemsText: 'FİDE DİKİM TOPRAĞI' }), d)
    expect(d.categories.find((x) => x.id === c.categoryId)?.name).toBe('Maden / Toprak / Agrega')
  })

  it('kalem açıklaması, karşı taraf unvanından önce gelir', () => {
    const d = db([])
    const c = cl(
      inv({ key: 'a', seller: { id: '6311997497', name: 'NİSA PEYZAJ ENERJİ DANIŞMANLIK' }, itemsText: 'pomza' }),
      d
    )
    expect(d.categories.find((x) => x.id === c.categoryId)?.name).toBe('Maden / Toprak / Agrega')
    const byName = cl(inv({ key: 'b', seller: { id: '3350432123', name: 'ENERJİSA ELEKTRİK' } }), d)
    expect(d.categories.find((x) => x.id === byName.categoryId)?.name).toBe('Elektrik / Enerji')
  })
})
