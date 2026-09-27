// Veritabanı varsayılanları, birleştirme (mükerrer kontrolü) ve sürüm uyumu.

import { mergeInvoices } from './build'
import { cleanRules } from './categorize'
import { normalizePortals } from './portals'
import { RECEIPT_SCENARIO } from './receipt/toInvoice'
import type { Category, Client, Db, Invoice, Settings } from './types'

export const CATEGORY_COLORS = [
  '#2563eb',
  '#16a34a',
  '#d97706',
  '#dc2626',
  '#7c3aed',
  '#0891b2',
  '#db2777',
  '#65a30d',
  '#ea580c',
  '#4f46e5',
  '#0d9488',
  '#9333ea',
]

export function newId(prefix = 'c'): string {
  return `${prefix}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`
}

/** İlk açılışta örnek kategoriler (kullanıcı düzenleyebilir/silebilir). */
export function defaultCategories(): Category[] {
  const seed: [string, Category['direction'], string[]][] = [
    ['Nakliye / Taşıma', 'in', ['nakliye', 'taşıma', 'lojistik', 'yük taşımacılığı']],
    ['Elektrik / Enerji', 'in', ['elektrik', 'enerji', 'enerjisa', 'dağıtım bedeli']],
    ['Akaryakıt', 'in', ['akaryakıt', 'motorin', 'benzin', 'otogaz', 'lpg', 'diesel']],
    ['Tohum / Gübre / Bitki Besini', 'in', ['tohum', 'gübre', 'bitki besini', 'medline', 'torf']],
    ['Maden / Toprak / Agrega', 'in', ['pomza', 'curuf', 'dökme', 'agrega', 'toprak', 'hurda cocopeat', 'granit', 'dolomit']],
    ['Laboratuvar / Analiz', 'in', ['laboratuvar', 'analiz']],
    ['Aidat / Yönetim', 'in', ['aidat', 'yönetim kurulu']],
    ['Yedek Parça / Bakım', 'in', ['yedek parça', 'lastik', 'servis', 'bakım', 'aksesuar', 'motor yağı', 'boya']],
    ['Yemek / Gıda', 'in', ['yiyecek', 'yemek', 'gıda', 'menü', 'restoran', 'kafeterya', 'pide', 'kebap', 'ekmek', 'lokanta']],
    ['Satış', 'out', []],
  ]
  return seed.map(([name, direction, keywords], i) => ({
    id: `cat_${i + 1}`,
    name,
    direction,
    keywords,
    color: CATEGORY_COLORS[i % CATEGORY_COLORS.length],
  }))
}

export function emptyDb(): Db {
  return {
    version: 1,
    invoices: [],
    categories: defaultCategories(),
    settings: { clients: [], parties: {} },
  }
}

type LegacyInvoice = Invoice & { companyId?: string }
type LegacySettings = { companies?: { id: string; name?: string }[]; clients?: Client[] }

/** isCategory: mükellef kurallarında yalnız var olan kategoriler kalır. */
function normalizeClients(raw: unknown, isCategory: (id: string) => boolean): Client[] {
  if (!Array.isArray(raw)) return []
  return raw
    .filter((c): c is Client => !!c && typeof c === 'object' && typeof (c as Client).id === 'string')
    .map(({ portals, pinned, categoryRules, ...c }) => {
      const p = normalizePortals(portals)
      const rules = cleanRules(categoryRules, isCategory)
      return {
        ...c,
        name: c.name || c.id,
        taxIds: Array.isArray(c.taxIds) ? c.taxIds.filter((t) => typeof t === 'string') : [],
        ...(p ? { portals: p } : {}),
        ...(pinned === true ? { pinned: true } : {}),
        ...(rules ? { categoryRules: rules } : {}),
      }
    })
}

/**
 * 0.8.1 ve öncesi: saat hiçbir belgede tutulmaz; fişlerde Z no da gösterilmez (belge no "Z0121-F0001" -> "F0001",
 * receipt.zNo silinir). Kayıt anahtarı değişmez: aynı belge yeniden içe aktarılınca mükerrer sayılmaya devam eder.
 */
function dropTimeAndZ<T extends LegacyInvoice>(inv: T): T {
  const { time: _time, ...rest } = inv as T & { time?: string }
  if (inv.scenario !== RECEIPT_SCENARIO) return rest as T
  const receipt = inv.receipt ? { ...inv.receipt } : undefined
  if (receipt) delete (receipt as { zNo?: string }).zNo
  return { ...rest, no: inv.no.replace(/^Z\d+-(?=F)/, ''), ...(receipt ? { receipt } : {}) } as T
}

function normalizeArchive(raw: unknown): { archive?: Settings['archive'] } {
  if (!raw || typeof raw !== 'object') return {}
  const a = raw as NonNullable<Settings['archive']>
  const archive = { ...(a.off === true ? { off: true as const } : {}), ...(typeof a.since === 'string' ? { since: a.since } : {}) }
  return Object.keys(archive).length ? { archive } : {}
}

/** Diskten okunan veriyi güvenli biçimde Db'ye çevirir (eksik alanları tamamlar, eski sürümleri taşır). */
export function normalizeDb(raw: unknown): Db {
  const base = emptyDb()
  if (!raw || typeof raw !== 'object') return base
  const r = raw as Partial<Db> & { settings?: LegacySettings }
  let invoices: LegacyInvoice[] = Array.isArray(r.invoices)
    ? r.invoices.map((i) => dropTimeAndZ({ ...i, issues: i.issues ?? [], vat: i.vat ?? [] }))
    : []
  const categories = Array.isArray(r.categories) ? r.categories : base.categories
  const categoryIds = new Set(categories.map((c) => c.id))
  let clients = normalizeClients(r.settings?.clients, (id) => categoryIds.has(id))

  // 0.3 ve öncesi: "Firmalarım" (kendi VKN/TCKN'ler) -> mükellefler. Fişler eskiden ilk firmaya sayılırdı.
  const legacy = r.settings?.companies
  if (!Array.isArray(r.settings?.clients) && Array.isArray(legacy)) {
    clients = legacy.filter((c) => c?.id).map((c) => ({ id: `m_${c.id}`, name: c.name || c.id, taxIds: [c.id] }))
    const byTaxId = new Map(clients.map((c) => [c.taxIds[0], c.id]))
    invoices = invoices.map(({ companyId, ...inv }) => {
      if (inv.scenario !== 'OKCFIS' || !clients.length) return inv
      return { ...inv, clientId: (companyId && byTaxId.get(companyId)) || clients[0].id }
    })
  }

  return {
    version: 1,
    invoices,
    categories,
    settings: {
      clients,
      parties: r.settings?.parties && typeof r.settings.parties === 'object' ? r.settings.parties : {},
      ...(typeof r.settings?.babsLimit === 'number' && r.settings.babsLimit > 0 ? { babsLimit: r.settings.babsLimit } : {}),
      ...(r.settings?.receiptOcr === 'suspicious' || r.settings?.receiptOcr === 'all' ? { receiptOcr: r.settings.receiptOcr } : {}),
      ...(r.settings?.updateCheck === 'manual' ? { updateCheck: 'manual' as const } : {}),
      ...normalizeArchive(r.settings?.archive),
      ...(r.settings?.inbox === 'off' ? { inbox: 'off' as const } : {}),
    },
  }
}

export interface MergeStats {
  added: number
  updated: number
  duplicates: number
}

/** Yeni okunan faturaları mevcut listeye ekler; aynı anahtarlı kayıtlar birleştirilir. */
export function mergeIntoDb(existing: Invoice[], incoming: Invoice[]): { invoices: Invoice[]; stats: MergeStats } {
  const byKey = new Map(existing.map((i) => [i.key, i]))
  const stats: MergeStats = { added: 0, updated: 0, duplicates: 0 }
  for (const inv of incoming) {
    const old = byKey.get(inv.key)
    if (!old) {
      byKey.set(inv.key, inv)
      stats.added++
      continue
    }
    const rank = { xml: 3, qr: 2, text: 1, photo: 0 } as const
    if (rank[inv.source.kind] > rank[old.source.kind]) {
      byKey.set(inv.key, mergeInvoices(old, inv))
      stats.updated++
    } else {
      // Zaten kayıtlı ama mükellefi yoksa, yüklerken seçilen mükellefe atanır (başka mükellefe atanmışsa dokunulmaz)
      if (!old.clientId && inv.clientId) byKey.set(inv.key, { ...old, clientId: inv.clientId })
      stats.duplicates++
    }
  }
  return { invoices: [...byKey.values()], stats }
}
