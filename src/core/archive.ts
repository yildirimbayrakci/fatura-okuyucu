// Belgeler klasörü (Aphos\Belgeler): içe aktarılan her dosyanın okunur adlı bir kopyası mükellef / yıl / ay / Alış-Satış klasöründe.
// Burada yalnız hesap var (saf): dosyanın nerede olması gerektiği, nerede olduğu, hangi işlemlerin gerektiği. Dosya işlemlerini
// ana süreç yapar (src/main/archive.ts); sonuçlar belgelere applyArchiveResults ile yazılır.
//
// Bir dosyadan birden çok belge çıkabilir (çok faturalı PDF, çok fişli fotoğraf): bunlar bir "grup"tur ve tek dosyayı paylaşır.
// İki mükellef arasındaki belge, ikinci mükellefin klasöründe sabit bağlantı (hard link) olarak da görünür.

import type { Row } from './report'
import type { Client, Db, Invoice, StoredFile } from './types'

const MONTHS = ['Ocak', 'Şubat', 'Mart', 'Nisan', 'Mayıs', 'Haziran', 'Temmuz', 'Ağustos', 'Eylül', 'Ekim', 'Kasım', 'Aralık']

export const UNASSIGNED_FOLDER = '_Atanmamış'
/** Aphos'ta silinen belgelerin dosyaları buraya taşınır (kalıcı silme yok). */
export const TRASH_FOLDER = '_Silinenler'

/** Windows'ta dosya / klasör adı olarak güvenli metin. */
export function safeSegment(raw: string, max = 80): string {
  let s = raw
    .replace(/[<>:"/\\|?*\x00-\x1f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  s = s.slice(0, max).replace(/[. ]+$/, '')
  if (/^(con|prn|aux|nul|com\d|lpt\d)$/i.test(s)) s = `_${s}`
  return s
}

/** Mükellef klasörü: "ACME LTD (1234567890)" (unvan kısaltılır: yollar Windows'un 260 karakter sınırında kalsın). */
export function clientFolder(c: Pick<Client, 'name' | 'taxIds'>): string {
  const id = c.taxIds[0]
  return safeSegment(`${safeSegment(c.name, 48)}${id ? ` (${id})` : ''}`) || 'Mükellef'
}

/** "2026/08 Ağustos" ya da "Tarihsiz". */
export function periodFolder(period: string): string {
  if (!/^\d{4}-\d{2}$/.test(period)) return 'Tarihsiz'
  const m = Number(period.slice(5, 7))
  return `${period.slice(0, 4)}/${period.slice(5, 7)} ${MONTHS[m - 1] ?? ''}`.trim()
}

/** Satırın (belge × mükellef) klasörü. */
export function placementFolder(row: Pick<Row, 'clientId' | 'period' | 'direction'>, clients: Map<string, Client>): string {
  const c = row.clientId ? clients.get(row.clientId) : undefined
  if (!c) return `${UNASSIGNED_FOLDER}/${periodFolder(row.period)}`
  const dir = row.direction === 'in' ? 'Alış' : row.direction === 'out' ? 'Satış' : 'Diğer'
  return `${clientFolder(c)}/${periodFolder(row.period)}/${dir}`
}

export function extOf(path: string): string {
  const m = /\.[A-Za-z0-9]{1,8}$/.exec(path)
  return m ? m[0].toLowerCase() : ''
}

export function baseOf(path: string): string {
  return path.split(/[\\/]/).pop() ?? path
}

/** Tek belgeli dosya: "2026-08-12_TÜRK TELEKOM_ABC2026000001234.pdf". */
export function documentFileName(inv: Pick<Invoice, 'date' | 'no'>, counterparty: string | undefined, ext: string): string {
  const parts = [inv.date || 'tarihsiz', safeSegment(counterparty ?? '', 40), safeSegment(inv.no ?? '', 30)].filter((p) => !!p && !!p.trim())
  return `${safeSegment(parts.join('_'), 100) || 'belge'}${ext}`
}

/** Çok belgeli dosya: en erken tarih + özgün ad ("2026-07-01_Gelen E-Arşivler.pdf"). */
export function multiFileName(invs: Pick<Invoice, 'date'>[], original: string, ext: string): string {
  const dates = invs.map((i) => i.date).filter(Boolean).sort()
  const stem = baseOf(original).replace(/\.[A-Za-z0-9]{1,8}$/, '')
  return `${safeSegment(`${dates[0] ?? 'tarihsiz'}_${stem}`, 90) || 'belgeler'}${ext}`
}

/** Tam yol Windows'un 260 karakter sınırına yaklaşmasın: gerekirse dosya adını (uzantıyı koruyarak) kısaltır. */
export function fitName(name: string, room: number): string {
  const max = Math.max(24, room)
  if (name.length <= max) return name
  const ext = extOf(name)
  return `${safeSegment(name.slice(0, max - ext.length), max - ext.length) || 'belge'}${ext}`
}

/** Kök + klasör + ad bu uzunluğu aşmasın (bağlantılar ve "(2)" eki için pay bırakılır). */
export const MAX_PATH_LEN = 240

/** Belgeler kökü + göreli yol (Windows). */
export function joinArchive(root: string, rel: string): string {
  return `${root.replace(/[\\/]+$/, '')}\\${rel.split('/').join('\\')}`
}

/** Mutlak yol Belgeler kökünün içindeyse göreli yolu ("/" ile). */
export function relativeToArchive(root: string, path: string): string | undefined {
  const r = root.replace(/[\\/]+$/, '').toLowerCase() + '\\'
  const p = path.replace(/\//g, '\\')
  return p.toLowerCase().startsWith(r) ? p.slice(r.length).split('\\').join('/') : undefined
}

/** Bir dosyayı paylaşan belgelerin ortak anahtarı. */
export function groupKey(inv: Invoice): string {
  const s = inv.source
  return s.stored ? `s:${s.stored.rel}` : `f:${s.file}|${s.entry ?? ''}`
}

/** "ad (2).pdf" gibi çakışma ekini yok sayarak aynı yer mi. */
export function sameTarget(rel: string, want: string): boolean {
  const strip = (p: string) => p.replace(/ \(\d+\)(?=\.[A-Za-z0-9]{1,8}$|$)/, '').toLocaleLowerCase('tr')
  return strip(rel) === strip(want)
}

export interface ArchiveAction {
  /** Grup anahtarı */
  id: string
  kind: 'store' | 'move'
  /** store: kaynak dosya ve ZIP girişi */
  source?: string
  entry?: string
  /** move: şimdiki yer (göreli) ve bulunamazsa aramak için parmak izi */
  from?: string
  sha256?: string
  size?: number
  /** Hedef klasör (göreli) ve dosya adı */
  folder: string
  name: string
  /** Aynı dosyanın görüneceği diğer klasörler */
  links: string[]
  /** Kaldırılacak eski bağlantılar (göreli) */
  oldLinks?: string[]
}

export interface ArchiveResult {
  id: string
  ok: boolean
  error?: string
  rel?: string
  links?: string[]
  sha256?: string
  size?: number
}

export interface ArchivePlan {
  actions: ArchiveAction[]
  /** Kök değiştiyse (başka bilgisayar) yalnız yolun düzeltilmesi: belge anahtarı -> yeni mutlak yol */
  fixes: { key: string; file: string }[]
  /** Grup anahtarı -> belge anahtarları */
  groups: Map<string, string[]>
  /** Henüz klasöre alınmamış (eski) grup sayısı; includeOld olmadan alınmaz */
  pendingOld: number
}

export interface PlanOptions {
  root: string
  /** Bu andan (ISO) sonra yüklenenler kendiliğinden toplanır */
  since?: string
  /** Eski yüklemeleri de topla ("Belgeleri Aphos klasörüne topla") */
  includeOld?: boolean
  /** Geçici olarak atlanacak gruplar (başarısız, bekleme süresinde) */
  skip?: (id: string) => boolean
  /** Bir turda en çok bu kadar işlem */
  limit?: number
}

/** Dosya işlemleri planı: yeni dosyaları topla, yeri değişenleri taşı, kök değiştiyse yolları düzelt. */
export function planArchive(db: Db, rows: Row[], opts: PlanOptions): ArchivePlan {
  const limit = opts.limit ?? 100
  const clients = new Map(db.settings.clients.map((c) => [c.id, c]))
  const rowsByInv = new Map<string, Row[]>()
  for (const r of rows) {
    const list = rowsByInv.get(r.inv.key)
    if (list) list.push(r)
    else rowsByInv.set(r.inv.key, [r])
  }
  const groupsInv = new Map<string, Invoice[]>()
  for (const inv of db.invoices) {
    if (!inv.source?.file) continue
    const id = groupKey(inv)
    const list = groupsInv.get(id)
    if (list) list.push(inv)
    else groupsInv.set(id, [inv])
  }

  const actions: ArchiveAction[] = []
  const fixes: ArchivePlan['fixes'] = []
  const groups = new Map<string, string[]>()
  let pendingOld = 0
  for (const [id, invs] of groupsInv) {
    const first = invs[0]
    const stored = first.source.stored
    if (stored) {
      const abs = joinArchive(opts.root, stored.rel)
      for (const inv of invs) if (inv.source.file !== abs) fixes.push({ key: inv.key, file: abs })
    } else {
      const fresh = !!opts.since && (first.source.importedAt ?? '') >= opts.since
      if (!fresh && !opts.includeOld) {
        pendingOld++
        continue
      }
    }
    if (actions.length >= limit || opts.skip?.(id)) continue

    const rs = invs.flatMap((inv) => rowsByInv.get(inv.key) ?? [])
    const folders = [...new Set(rs.map((r) => placementFolder(r, clients)))]
    if (!folders.length) continue
    const ext = extOf(stored ? stored.rel : (first.source.entry ?? first.source.file))
    const name =
      invs.length === 1
        ? documentFileName(first, rs[0]?.counterparty.name || rs[0]?.counterparty.id, ext)
        : multiFileName(invs, first.source.entry ?? first.source.fileName ?? first.source.file, ext)
    const room = MAX_PATH_LEN - opts.root.length - 1 - Math.max(...folders.map((f) => f.length)) - 1
    const fitted = fitName(name, room)
    const [folder, ...links] = folders
    groups.set(
      id,
      invs.map((i) => i.key),
    )
    if (!stored) {
      actions.push({ id, kind: 'store', source: first.source.file, entry: first.source.entry, folder, name: fitted, links })
      continue
    }
    const want = `${folder}/${fitted}`
    const wantLinks = links.map((l) => `${l}/${fitted}`)
    const have = stored.links ?? []
    const linksOk = have.length === wantLinks.length && wantLinks.every((w) => have.some((h) => sameTarget(h, w)))
    if (!sameTarget(stored.rel, want) || !linksOk) {
      actions.push({ id, kind: 'move', from: stored.rel, sha256: stored.sha256, size: stored.size, folder, name: fitted, links, oldLinks: have })
    }
  }
  return { actions, fixes, groups, pendingOld }
}

/** İşlem sonuçlarını belgelere yazar. Bu arada değişmiş (başka dosyaya geçmiş) belgelere dokunulmaz. */
export function applyArchiveResults(db: Db, plan: Pick<ArchivePlan, 'groups' | 'fixes'>, results: ArchiveResult[], root: string): Db {
  const byKey = new Map<string, ArchiveResult>()
  for (const r of results) {
    if (!r.ok || !r.rel || !r.sha256) continue
    for (const key of plan.groups.get(r.id) ?? []) byKey.set(key, r)
  }
  const fixes = new Map(plan.fixes.map((f) => [f.key, f.file]))
  if (!byKey.size && !fixes.size) return db
  let changed = false
  const invoices = db.invoices.map((inv) => {
    const r = byKey.get(inv.key)
    if (r && groupKey(inv) === r.id) {
      changed = true
      const prev = inv.source
      const stored: StoredFile = {
        rel: r.rel!,
        sha256: r.sha256!,
        size: r.size ?? 0,
        ...(r.links?.length ? { links: r.links } : {}),
        original: prev.stored?.original ?? (prev.entry ? `${prev.file} › ${prev.entry}` : prev.file),
      }
      const { entry, ...rest } = prev
      return { ...inv, source: { ...rest, file: joinArchive(root, r.rel!), ...(entry ? { fileName: baseOf(entry) } : {}), stored } }
    }
    const f = fixes.get(inv.key)
    if (f && inv.source.stored && inv.source.file !== f) {
      changed = true
      return { ...inv, source: { ...inv.source, file: f } }
    }
    return inv
  })
  return changed ? { ...db, invoices } : db
}

/** Silinen belgelerin artık hiçbir belgenin kullanmadığı dosyaları (Aphos'un _Silinenler klasörüne taşınır). */
export function releasedFiles(prev: Db, next: Db): Pick<StoredFile, 'rel' | 'links'>[] {
  const still = new Set(next.invoices.map((i) => i.source?.stored?.rel).filter(Boolean))
  const out = new Map<string, Pick<StoredFile, 'rel' | 'links'>>()
  for (const inv of prev.invoices) {
    const s = inv.source?.stored
    if (s && !still.has(s.rel) && !out.has(s.rel)) out.set(s.rel, { rel: s.rel, links: s.links })
  }
  return [...out.values()]
}

/** Dosyası başka yerde bulunan belgeyi (ve aynı dosyayı paylaşanları) yeni yola bağlar. */
export function relinkGroup(db: Db, inv: Invoice, path: string, root: string): Db {
  const id = groupKey(inv)
  const rel = relativeToArchive(root, path)
  return {
    ...db,
    invoices: db.invoices.map((i) => {
      if (groupKey(i) !== id) return i
      const { stored, ...rest } = i.source
      // Belgeler klasöründeyse yeri güncellenir; dışarıdaysa dosya "henüz toplanmamış" sayılır
      return { ...i, source: rel && stored ? { ...rest, file: path, stored: { ...stored, rel } } : { ...rest, file: path } }
    }),
  }
}
