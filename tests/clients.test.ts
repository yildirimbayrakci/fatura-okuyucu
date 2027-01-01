import { describe, expect, it } from 'vitest'
import { finalizeInvoice, mergeInvoices } from '../src/core/build'
import { assignClients, clientIndex } from '../src/core/categorize'
import { emptyDb, normalizeDb } from '../src/core/db'
import { buildRows } from '../src/core/report'
import { RECEIPT_SCENARIO } from '../src/core/receipt/toInvoice'
import type { Client, Db, Invoice } from '../src/core/types'
import { addMonths, nextOpenPeriod, statusOf, withWork } from '../src/core/work'

const A_VKN = '1099001213'
const A_TCKN = '10000000146'
const B_VKN = '0199001050'
const OTHER = '3099001440'

const A: Client = { id: 'mA', name: 'A Ltd', taxIds: [A_VKN, A_TCKN] }
const B: Client = { id: 'mB', name: 'B Tic', taxIds: [B_VKN] }

function inv(p: Partial<Invoice> & { key: string }): Invoice {
  return finalizeInvoice({
    no: p.key.toUpperCase().padEnd(16, '0'),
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

function receipt(p: Partial<Invoice> & { key: string }): Invoice {
  return inv({ scenario: RECEIPT_SCENARIO, buyer: { id: '' }, source: { kind: 'photo', file: 'f.jpg', fileName: 'f.jpg', importedAt: '' }, ...p })
}

function db(invoices: Invoice[], clients: Client[] = [A, B]): Db {
  const d = emptyDb()
  d.invoices = invoices
  d.settings.clients = clients
  return d
}

describe('mükellef eşleştirme', () => {
  const ix = clientIndex([A, B])

  it('alıcı mükellefse alış, satıcı mükellefse satış; VKN ya da TCKN ile', () => {
    expect(assignClients(inv({ key: 'a' }), ix)).toEqual([{ clientId: 'mA', direction: 'in' }])
    expect(assignClients(inv({ key: 'b', buyer: { id: A_TCKN } }), ix)).toEqual([{ clientId: 'mA', direction: 'in' }])
    expect(assignClients(inv({ key: 'c', seller: { id: B_VKN }, buyer: { id: OTHER } }), ix)).toEqual([{ clientId: 'mB', direction: 'out' }])
  })

  it('iki mükellef arasındaki fatura ikisinde de görünür (birinde satış, diğerinde alış)', () => {
    const i = inv({ key: 'x', seller: { id: B_VKN }, buyer: { id: A_VKN } })
    expect(assignClients(i, ix)).toEqual([
      { clientId: 'mB', direction: 'out' },
      { clientId: 'mA', direction: 'in' },
    ])
    const rows = buildRows(db([i]))
    expect(rows.map((r) => r.key)).toEqual([`${i.key}|mB`, `${i.key}|mA`])
  })

  it('eşleşmeyen fatura elle seçilen mükellefe (alış) gider, yoksa atanmamış kalır', () => {
    const i = inv({ key: 'n', buyer: { id: OTHER } })
    expect(assignClients(i, ix)).toEqual([{ direction: 'unknown' }])
    expect(assignClients({ ...i, clientId: 'mB' }, ix)).toEqual([{ clientId: 'mB', direction: 'in' }])
    // VKN eşleşmesi elle seçimden önce gelir
    expect(assignClients({ ...inv({ key: 'm' }), clientId: 'mB' }, ix)).toEqual([{ clientId: 'mA', direction: 'in' }])
  })

  it('fiş: seçilen mükellef, fişte basılı başka mükellef numarası ya da tek mükellef', () => {
    expect(assignClients(receipt({ key: 'r1' }), ix)).toEqual([{ clientId: undefined, direction: 'in' }])
    expect(assignClients(receipt({ key: 'r2', clientId: 'mB' }), ix)).toEqual([{ clientId: 'mB', direction: 'in' }])
    expect(assignClients(receipt({ key: 'r3', receipt: { confidence: 1, otherIds: [A_TCKN] } }), ix)).toEqual([{ clientId: 'mA', direction: 'in' }])
    expect(assignClients(receipt({ key: 'r4' }), clientIndex([A]))).toEqual([{ clientId: 'mA', direction: 'in' }])
  })
})

describe('mükellef bazında iş durumu', () => {
  it('iki mükellefin aynı faturadaki durumu ayrıdır', () => {
    let i = inv({ key: 'x', seller: { id: B_VKN }, buyer: { id: A_VKN } })
    i = withWork(i, 'mA', { status: 'done' })
    const rows = buildRows(db([i]))
    expect(rows.find((r) => r.clientId === 'mA')?.status).toBe('done')
    expect(rows.find((r) => r.clientId === 'mB')?.status).toBe('new')
  })

  it('atanmamışken girilen durum ve soru, belge mükellefe bağlanınca korunur', () => {
    let i = inv({ key: 'n', buyer: { id: OTHER } })
    i = withWork(i, undefined, { status: 'ask', question: 'Bu kimin?' })
    const assigned = buildRows(db([{ ...i, clientId: 'mA' }]))[0]
    expect(assigned).toMatchObject({ clientId: 'mA', status: 'ask', question: 'Bu kimin?' })
  })

  it('soru yalnızca "Sorulacak" durumunda tutulur; onaylı fiş "kontrol edildi" sayılır', () => {
    let i = withWork(inv({ key: 'q' }), 'mA', { status: 'ask', question: 'x' })
    i = withWork(i, 'mA', { status: 'done' })
    expect(i.work?.mA.question).toBeUndefined()
    expect(statusOf(receipt({ key: 'r', receipt: { confidence: 1, reviewed: true } }), 'mA')).toBe('checked')
  })

  it('kayıt dönemi değiştirilebilir; elle kategori mükellefe özeldir', () => {
    let i = inv({ key: 'p', itemsText: 'nakliye' })
    i = withWork(i, 'mA', { period: '2026-08', categoryId: null })
    const r = buildRows(db([i]))[0]
    expect(r.period).toBe('2026-08')
    expect(r).toMatchObject({ categoryId: null, categorySource: 'manual' })
  })

  it('kapatılmış dönem kilitlidir; kapanıştan sonra gelen belge "geç gelen" işaretlenir', () => {
    const closedA: Client = { ...A, closed: { '2026-07': '2026-07-28T00:00:00.000Z', '2026-08': '2026-08-28T00:00:00.000Z' } }
    const early = inv({ key: 'e', source: { kind: 'qr', file: 'e.pdf', fileName: 'e.pdf', importedAt: '2026-07-20T00:00:00.000Z' } })
    const late = inv({ key: 'l' })
    const rows = buildRows(db([early, late], [closedA, B]))
    expect(rows.map((r) => [r.inv.key, r.locked, r.late])).toEqual([
      [early.key, true, false],
      [late.key, true, true],
    ])
    expect(nextOpenPeriod(closedA, '2026-07')).toBe('2026-09')
    expect(addMonths('2026-12', 1)).toBe('2027-01')
  })

  it('XML aynı faturayı zenginleştirirken iş durumu ve mükellef seçimi korunur', () => {
    const old = withWork({ ...inv({ key: 'k' }), clientId: 'mB' }, 'mA', { status: 'done' })
    const xml = inv({ key: 'k', source: { kind: 'xml', file: 'a.xml', fileName: 'a.xml', importedAt: '' } })
    const merged = mergeInvoices(old, xml)
    expect(merged.work?.mA.status).toBe('done')
    expect(merged.clientId).toBe('mB')
  })
})

describe('eski veriden taşıma', () => {
  it('"Firmalarım" mükellef olur; fişler eski firmasına (yoksa ilk firmaya) bağlanır', () => {
    const legacy = {
      version: 1,
      invoices: [
        { ...receipt({ key: 'r1' }), companyId: B_VKN },
        receipt({ key: 'r2' }),
        inv({ key: 'i1' }),
      ],
      categories: [],
      settings: { companies: [{ id: A_VKN, name: 'A Ltd' }, { id: B_VKN, name: 'B Tic' }], parties: {} },
    }
    const d = normalizeDb(legacy)
    expect(d.settings.clients).toEqual([
      { id: `m_${A_VKN}`, name: 'A Ltd', taxIds: [A_VKN] },
      { id: `m_${B_VKN}`, name: 'B Tic', taxIds: [B_VKN] },
    ])
    expect(d.invoices.map((i) => i.clientId)).toEqual([`m_${B_VKN}`, `m_${A_VKN}`, undefined])
    expect(d.invoices.some((i) => 'companyId' in i)).toBe(false)
    const rows = buildRows(d)
    expect(rows.map((r) => r.clientId)).toEqual([`m_${B_VKN}`, `m_${A_VKN}`, `m_${A_VKN}`])
  })

  it('yeni biçimdeki veri olduğu gibi okunur', () => {
    const d = normalizeDb({ invoices: [], settings: { clients: [A], parties: {} } })
    expect(d.settings.clients).toEqual([A])
  })

  it('eski kayıtlarda saat (her belgede) ve fişlerde Z no kaldırılır; kayıt anahtarı korunur', () => {
    const key = `FIS|${OTHER}|2026-08-30|121|1|12000`
    const d = normalizeDb({
      invoices: [
        { ...inv({ key: 'efatura1' }), time: '14:20:19' },
        {
          ...inv({ key }),
          no: 'Z0121-F0001',
          time: '13:00',
          scenario: RECEIPT_SCENARIO,
          receipt: { zNo: '121', ekuNo: '1', fisNo: '1', confidence: 1 },
        },
      ],
      settings: { clients: [A], parties: {} },
    })
    expect(d.invoices[0]).not.toHaveProperty('time')
    expect(d.invoices[0].key).toBe('efatura1')
    const r = d.invoices[1]
    expect(r).toMatchObject({ key, no: 'F0001', receipt: { ekuNo: '1', fisNo: '1', confidence: 1 } })
    expect(r).not.toHaveProperty('time')
    expect(r.receipt).not.toHaveProperty('zNo')
  })

  it('portal hesapları: geçerliler korunur, bozuk adres / eksik kimlik atılır, şifre alanı hiç taşınmaz', () => {
    const d = normalizeDb({
      invoices: [],
      settings: {
        clients: [
          {
            ...A,
            portals: [
              { id: 'p1', kind: 'kolaysoft', url: 'https://portal.mikrokomdonusum.com/accounting/login', username: 'mk', password: 'gizli' },
              { id: 'p2', kind: 'bilinmeyen', url: 'https://ornek-entegrator.com/giris' },
              { id: 'p3', kind: 'trendyol', url: 'javascript:alert(1)' },
              { kind: 'trendyol', url: 'https://trendyolefaturam.com/portal/giris' },
            ],
          },
          { ...B, portals: 'bozuk' },
        ],
        parties: {},
      },
    })
    expect(d.settings.clients[0].portals).toEqual([
      { id: 'p1', kind: 'kolaysoft', url: 'https://portal.mikrokomdonusum.com/accounting/login', username: 'mk' },
      { id: 'p2', kind: 'other', url: 'https://ornek-entegrator.com/giris' },
    ])
    expect(d.settings.clients[1]).toEqual(B)
  })

  it('güncelleme denetimi ayarı: varsayılan açılışta, "manual" korunur, bilinmeyen değer atılır', () => {
    expect(normalizeDb({ invoices: [], settings: { clients: [], parties: {} } }).settings.updateCheck).toBeUndefined()
    expect(normalizeDb({ invoices: [], settings: { clients: [], parties: {}, updateCheck: 'manual' } }).settings.updateCheck).toBe('manual')
    expect(normalizeDb({ invoices: [], settings: { clients: [], parties: {}, updateCheck: 'sometimes' } }).settings.updateCheck).toBeUndefined()
  })

  it('sabitlenmiş mükellef: yalnız true korunur', () => {
    const d = normalizeDb({ invoices: [], settings: { clients: [{ ...A, pinned: true }, { ...B, pinned: 'evet' }], parties: {} } })
    expect(d.settings.clients[0].pinned).toBe(true)
    expect('pinned' in d.settings.clients[1]).toBe(false)
  })

  it('mükellef kategori kuralları: geçerliler korunur; silinmiş kategoriye giden, bozuk ve boş kurallar atılır', () => {
    const categories = [
      { id: 'k1', name: 'Nakliye', color: '#000', direction: 'in', keywords: [] },
      { id: 'k2', name: 'Boya', color: '#000', direction: 'in', keywords: [] },
    ]
    const rules = {
      parties: { [OTHER]: 'k1', '1111111111': 'silinmis', '': 'k1', '2222222222': 5 },
      keywords: { k2: ['boya', ' ', 7], silinmis: ['x'], k1: [], bozuk: 'boya' },
    }
    const d = normalizeDb({
      invoices: [],
      categories,
      settings: { clients: [{ ...A, categoryRules: rules }, { ...B, categoryRules: { parties: { [OTHER]: 'silinmis' } } }], parties: {} },
    })
    expect(d.settings.clients[0].categoryRules).toEqual({ parties: { [OTHER]: 'k1' }, keywords: { k2: ['boya'] } })
    expect('categoryRules' in d.settings.clients[1]).toBe(false)
  })
})
