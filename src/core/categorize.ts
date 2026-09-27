// Yön (alış/satış), karşı taraf ve kategori tespiti.
// Öncelik: faturaya elle atanan kategori > mükellefin cari kuralı > mükellefin anahtar kelimesi > genel cari varsayılanı
// > genel anahtar kelime > kategorisiz. Mükellefin kuralları (Client.categoryRules) hep genel kurallardan önce gelir.

import { isReceipt } from './receipt/toInvoice'
import { foldTr } from './text'
import { workOf } from './work'
import type { Category, Client, ClientCategoryRules, Db, Direction, Invoice, Party } from './types'

export type CategorySource = 'manual' | 'party' | 'keyword' | 'none'

export interface Classified {
  direction: Direction
  /** Belgenin ait olduğu mükellef (yoksa atanmamış). */
  clientId?: string
  counterparty: Party
  categoryId: string | null
  categorySource: CategorySource
  matchedKeyword?: string
  /** Kategori mükellefe özel bir kuraldan geldi (cari ya da anahtar kelime). */
  clientRule?: boolean
}

/** Mükellef eşleştirmesi için dizin: VKN/TCKN -> mükellef. */
export interface ClientIndex {
  byTaxId: Map<string, string>
  ids: Set<string>
  /** Tek mükellef varsa onun kimliği (alıcısı yazmayan fişler için varsayılan). */
  only?: string
}

export function clientIndex(clients: Client[]): ClientIndex {
  const byTaxId = new Map<string, string>()
  for (const c of clients) for (const t of c.taxIds) if (t && !byTaxId.has(t)) byTaxId.set(t, c.id)
  return { byTaxId, ids: new Set(clients.map((c) => c.id)), only: clients.length === 1 ? clients[0].id : undefined }
}

export interface Assignment {
  clientId?: string
  direction: Direction
}

/**
 * Belgenin hangi mükellef(ler)e ait olduğu ve o mükellef açısından yönü.
 * - Fatura: alıcı mükellefse alış, satıcı mükellefse satış. İki taraf da (farklı) mükellefse belge iki mükellefte de görünür.
 *   Hiçbiri eşleşmezse kullanıcının seçtiği mükellef (alış) kullanılır.
 * - Yazar kasa fişi: alıcı yazmaz; seçilen mükellef, fişte geçen başka bir mükellef numarası ya da tek mükellef.
 */
export function assignClients(inv: Invoice, ix: ClientIndex): Assignment[] {
  const explicit = inv.clientId && ix.ids.has(inv.clientId) ? inv.clientId : undefined
  if (isReceipt(inv)) {
    const printed = (inv.receipt?.otherIds ?? []).filter((id) => id !== inv.seller.id).map((id) => ix.byTaxId.get(id))
    const clientId = explicit ?? printed.find(Boolean) ?? ix.only
    return [{ clientId, direction: 'in' }]
  }
  const buyer = inv.buyer.id ? ix.byTaxId.get(inv.buyer.id) : undefined
  const seller = inv.seller.id ? ix.byTaxId.get(inv.seller.id) : undefined
  const out: Assignment[] = []
  if (seller) out.push({ clientId: seller, direction: 'out' })
  if (buyer && buyer !== seller) out.push({ clientId: buyer, direction: 'in' })
  if (out.length) return out
  if (explicit) return [{ clientId: explicit, direction: 'in' }]
  return [{ direction: 'unknown' }]
}

export function counterpartyOf(inv: Invoice, direction: Direction, db: Pick<Db, 'settings'>, knownNames?: ReadonlyMap<string, string>): Party {
  const p = direction === 'out' ? inv.buyer : inv.seller
  const custom = db.settings.parties[p.id]?.name
  // Fotoğraftan okunan unvanlar OCR hatası içerebilir; aynı VKN'nin e-belgedeki unvanı tercih edilir.
  const known = inv.source.kind === 'photo' ? knownNames?.get(p.id) : undefined
  return { id: p.id, name: custom || known || p.name }
}

/**
 * Anahtar kelime eşleştirmesinde bakılan metinler. Önce kalem açıklamaları ve not, sonra karşı taraf unvanı
 * denenir; böylece "… ENERJİ DANIŞMANLIK" gibi unvanlar kalemden daha özel bir eşleşmeyi ezmez.
 */
export function matchTexts(inv: Invoice, counterparty: Party): string[] {
  const items = [inv.itemsText, inv.lines?.map((l) => l.name).join(' '), inv.note].filter(Boolean).join(' ')
  return [` ${foldTr(items)} `, ` ${foldTr(counterparty.name ?? '')} `]
}

const SOFTENING: Record<string, string> = { k: 'g', p: 'b', t: 'd' }

/** Türkçe ünsüz yumuşaması: "toprak" -> "toprağı" (katlanınca "topragi") da eşleşsin. */
export function keywordVariants(keyword: string): string[] {
  const f = foldTr(keyword)
  if (!f) return []
  const last = f[f.length - 1]
  return f.length >= 4 && SOFTENING[last] ? [f, f.slice(0, -1) + SOFTENING[last]] : [f]
}

export function parseKeywords(input: string): string[] {
  return input
    .split(/[,;\n]/)
    .map((k) => k.trim())
    .filter(Boolean)
}

function categoryApplies(c: Category, direction: Direction): boolean {
  return c.direction === 'both' || direction === 'unknown' || c.direction === direction
}

export function findKeywordMatch(
  texts: string[],
  categories: Category[],
  direction: Direction,
): { categoryId: string; keyword: string } | undefined {
  for (const text of texts) {
    if (!text.trim()) continue
    for (const c of categories) {
      if (!categoryApplies(c, direction)) continue
      for (const kw of c.keywords) {
        if (keywordVariants(kw).some((v) => text.includes(v))) return { categoryId: c.id, keyword: kw }
      }
    }
  }
  return undefined
}

/** Kategoriler, anahtar kelimeleri yerine mükellefin o kategori için yazdığı kelimelerle (yön ve sıra aynı kalır). */
export function withClientKeywords(categories: Category[], keywords: Record<string, string[]>): Category[] {
  return categories.map((c) => ({ ...c, keywords: keywords[c.id] ?? [] }))
}

/**
 * client: belgenin mükellefi (buildRows çok satırda aramamak için verir); verilmezse a.clientId ile bulunur.
 */
export function classify(inv: Invoice, db: Db, a: Assignment, knownNames?: ReadonlyMap<string, string>, client?: Client): Classified {
  const { direction, clientId } = a
  const counterparty = counterpartyOf(inv, direction, db, knownNames)
  const exists = (id: string | null | undefined) => !!id && db.categories.some((c) => c.id === id)
  const base = { direction, clientId, counterparty }

  const w = workOf(inv, clientId)
  const manual = w.categoryId !== undefined ? w.categoryId : inv.categoryId
  if (manual !== undefined) {
    if (manual === null) return { ...base, categoryId: null, categorySource: 'manual' }
    if (exists(manual)) return { ...base, categoryId: manual, categorySource: 'manual' }
  }
  const rules = clientId ? (client ?? db.settings.clients.find((c) => c.id === clientId))?.categoryRules : undefined
  const clientPartyCat = counterparty.id ? rules?.parties?.[counterparty.id] : undefined
  if (exists(clientPartyCat)) return { ...base, categoryId: clientPartyCat!, categorySource: 'party', clientRule: true }

  const texts = matchTexts(inv, counterparty)
  const clientHit = rules?.keywords && findKeywordMatch(texts, withClientKeywords(db.categories, rules.keywords), direction)
  if (clientHit) return { ...base, categoryId: clientHit.categoryId, categorySource: 'keyword', matchedKeyword: clientHit.keyword, clientRule: true }

  const partyCat = db.settings.parties[counterparty.id]?.categoryId
  if (exists(partyCat)) return { ...base, categoryId: partyCat!, categorySource: 'party' }

  const hit = findKeywordMatch(texts, db.categories, direction)
  if (hit) return { ...base, categoryId: hit.categoryId, categorySource: 'keyword', matchedKeyword: hit.keyword }
  return { ...base, categoryId: null, categorySource: 'none' }
}

/**
 * Kaydedilmiş kuralları temizler: bozuk kayıtlar, boş kelime listeleri ve (verilirse) silinmiş kategorilere
 * giden kurallar atılır. Hiç kural kalmazsa undefined.
 */
export function cleanRules(raw: unknown, isCategory: (id: string) => boolean = () => true): ClientCategoryRules | undefined {
  if (!raw || typeof raw !== 'object') return undefined
  const r = raw as { parties?: unknown; keywords?: unknown }
  const parties: Record<string, string> = {}
  if (r.parties && typeof r.parties === 'object') {
    for (const [id, cat] of Object.entries(r.parties)) if (id && typeof cat === 'string' && isCategory(cat)) parties[id] = cat
  }
  const keywords: Record<string, string[]> = {}
  if (r.keywords && typeof r.keywords === 'object') {
    for (const [cat, list] of Object.entries(r.keywords)) {
      if (!isCategory(cat) || !Array.isArray(list)) continue
      const kws = list.filter((k): k is string => typeof k === 'string' && !!k.trim())
      if (kws.length) keywords[cat] = kws
    }
  }
  const out: ClientCategoryRules = {
    ...(Object.keys(parties).length ? { parties } : {}),
    ...(Object.keys(keywords).length ? { keywords } : {}),
  }
  return Object.keys(out).length ? out : undefined
}

/** Mükellefin kategori kurallarını değiştirir; boş kalan kısımlar silinir. */
export function updateClientRules(db: Db, clientId: string, fn: (r: ClientCategoryRules) => ClientCategoryRules): Db {
  return {
    ...db,
    settings: {
      ...db.settings,
      clients: db.settings.clients.map((c) => (c.id === clientId ? withClientRules(c, cleanRules(fn(c.categoryRules ?? {}))) : c)),
    },
  }
}

export function withClientRules(c: Client, rules: ClientCategoryRules | undefined): Client {
  const { categoryRules: _old, ...rest } = c
  return rules ? { ...rest, categoryRules: rules } : rest
}

/** Cari kuralı: categoryId boşsa kural kaldırılır (genel kurallar geçerli olur). */
export function setPartyRule(r: ClientCategoryRules, partyId: string, categoryId: string | undefined): ClientCategoryRules {
  const parties = { ...r.parties }
  if (categoryId) parties[partyId] = categoryId
  else delete parties[partyId]
  return { ...r, parties }
}

export function setKeywordRule(r: ClientCategoryRules, categoryId: string, keywords: string[]): ClientCategoryRules {
  return { ...r, keywords: { ...r.keywords, [categoryId]: keywords } }
}
