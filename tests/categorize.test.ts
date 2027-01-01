import { describe, expect, it } from 'vitest'
import { finalizeInvoice } from '../src/core/build'
import { assignClients, classify, clientIndex, setKeywordRule, setPartyRule, updateClientRules } from '../src/core/categorize'
import { emptyDb, mergeIntoDb } from '../src/core/db'
import { buildRows, suggestClients, summarizeByCategory, summarizeVat } from '../src/core/report'
import type { Db, Invoice } from '../src/core/types'

const OWN = '10000000146'

function inv(p: Partial<Invoice> & { key: string }): Invoice {
  return finalizeInvoice({
    no: p.key.toUpperCase().padEnd(16, '0'),
    date: '2026-07-01',
    currency: 'TRY',
    seller: { id: '1099001213', name: 'ÖRNEK LOJİSTİK' },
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
    expect(a.counterparty.id).toBe('1099001213')
    const b = cl(inv({ key: 'b', seller: { id: OWN }, buyer: { id: '0199001050', name: 'MÜŞTERİ' } }), d)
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
    d.settings.parties['1099001213'] = { categoryId: 'cat_6' }
    const i = inv({ key: 'a', itemsText: 'nakliye' })
    expect(cl(i, d).categorySource).toBe('party')
    i.categoryId = 'cat_3'
    expect(cl(i, d)).toMatchObject({ categoryId: 'cat_3', categorySource: 'manual' })
    i.categoryId = null
    expect(cl(i, d)).toMatchObject({ categoryId: null, categorySource: 'manual' })
  })

  it('yalnız alışa ait kategori satışta eşleşmez', () => {
    const d = db([])
    const c = cl(inv({ key: 'a', seller: { id: OWN }, buyer: { id: '0199001050' }, itemsText: 'nakliye' }), d)
    expect(c.categoryId).toBeNull()
  })
})

describe('mükellefe özel kurallar', () => {
  const OTHER = '0199001050'
  const cat = (d: Db, id: string | null) => d.categories.find((x) => x.id === id)?.name ?? null

  it('aynı anahtar kelime bir mükellefte genel kategoriye, diğerinde kendi kategorisine gider', () => {
    const d = db([])
    d.settings.clients.push({ id: 'm2', name: 'SERA', taxIds: [OTHER], categoryRules: { keywords: { cat_4: ['toprak'] } } })
    const forM1 = cl(inv({ key: 'a', itemsText: 'bahçe toprağı' }), d)
    expect([cat(d, forM1.categoryId), forM1.clientRule]).toEqual(['Maden / Toprak / Agrega', undefined])
    const forM2 = cl(inv({ key: 'b', buyer: { id: OTHER }, itemsText: 'bahçe toprağı' }), d)
    expect(forM2).toMatchObject({ categoryId: 'cat_4', categorySource: 'keyword', matchedKeyword: 'toprak', clientRule: true })
  })

  it('öncelik: elle seçim > mükellefin cari kuralı > mükellefin kelimesi > genel cari varsayılanı > genel kelime', () => {
    const d = db([])
    const i = inv({ key: 'a', itemsText: 'nakliye boya' })
    expect(cl(i, d)).toMatchObject({ categoryId: 'cat_1', categorySource: 'keyword' })
    d.settings.parties['1099001213'] = { categoryId: 'cat_6' }
    expect(cl(i, d)).toMatchObject({ categoryId: 'cat_6', categorySource: 'party' })
    d.settings.clients[0].categoryRules = { keywords: { cat_8: ['boya'] } }
    expect(cl(i, d)).toMatchObject({ categoryId: 'cat_8', categorySource: 'keyword', clientRule: true })
    d.settings.clients[0].categoryRules.parties = { '1099001213': 'cat_2' }
    expect(cl(i, d)).toMatchObject({ categoryId: 'cat_2', categorySource: 'party', clientRule: true })
    i.categoryId = 'cat_3'
    expect(cl(i, d)).toMatchObject({ categoryId: 'cat_3', categorySource: 'manual' })
  })

  it('iki mükellef arasındaki faturada her satır kendi mükellefinin kuralını kullanır', () => {
    const d = db([inv({ key: 'a', seller: { id: OTHER, name: 'SERA' }, itemsText: 'toprak' })])
    d.settings.clients.push({ id: 'm2', name: 'SERA', taxIds: [OTHER], categoryRules: { keywords: { cat_4: ['toprak'] } } })
    d.categories.find((c) => c.id === 'cat_4')!.direction = 'both'
    const rows = buildRows(d)
    expect(rows.map((r) => [r.clientId, r.direction, r.categoryId])).toEqual([
      ['m2', 'out', 'cat_4'],
      ['m1', 'in', 'cat_5'],
    ])
  })

  it('kural düzenleme: boş kalan kurallar silinir, diğer mükelleflere dokunulmaz', () => {
    const d = db([])
    const other = { id: 'm2', name: 'SERA', taxIds: [OTHER] }
    d.settings.clients.push(other)
    let next = updateClientRules(d, 'm1', (r) => setKeywordRule(setPartyRule(r, OTHER, 'cat_2'), 'cat_4', ['toprak']))
    expect(next.settings.clients[0].categoryRules).toEqual({ parties: { [OTHER]: 'cat_2' }, keywords: { cat_4: ['toprak'] } })
    expect(next.settings.clients[1]).toBe(other)
    next = updateClientRules(next, 'm1', (r) => setKeywordRule(setPartyRule(r, OTHER, undefined), 'cat_4', []))
    expect('categoryRules' in next.settings.clients[0]).toBe(false)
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
    const d = db([inv({ key: 'a' }), inv({ key: 'b', seller: { id: '0199001050' } })])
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
      inv({ key: 'a', seller: { id: '6099001816', name: 'NİSA PEYZAJ ENERJİ DANIŞMANLIK' }, itemsText: 'pomza' }),
      d
    )
    expect(d.categories.find((x) => x.id === c.categoryId)?.name).toBe('Maden / Toprak / Agrega')
    const byName = cl(inv({ key: 'b', seller: { id: '3099001440', name: 'ENERJİSA ELEKTRİK' } }), d)
    expect(d.categories.find((x) => x.id === byName.categoryId)?.name).toBe('Elektrik / Enerji')
  })
})
