// Gelen kutusu: %USERPROFILE%\Aphos\Gelen Kutusu. Gezginde buraya yapıştırılan dosyalar kendiliğinden içe aktarılır.
// Mükellefin klasörüne ("ACME LTD (1234567890)") konan dosya o mükellefe, kök klasöre konan mükellefsiz (VKN'ye göre) aktarılır.
// Aktarılan dosyayı Belgeler klasörüne taşıma işi arşivin; okunamayan / zaten kayıtlı olan "_Okunamadı" / "_Zaten kayıtlı" alt
// klasörüne alınır ki tekrar tekrar denenmesin. "_" ile başlayan klasörlere bakılmaz. Electron'a bağlı değil.

import { watch, type FSWatcher } from 'node:fs'
import { mkdir, rename, stat } from 'node:fs/promises'
import { basename, dirname, extname, join, relative, sep } from 'node:path'
import { foldTr } from '../core/text'
import { walkFiles } from './archive'
import { uniqueFileName } from './fileNames'

export interface InboxClient {
  id: string
  /** Klasör adı (core/archive clientFolder) */
  folder: string
  name: string
  taxIds: string[]
}

export const INBOX_EXT = new Set(['.pdf', '.xml', '.zip', '.jpg', '.jpeg', '.png', '.webp', '.bmp', '.tif', '.tiff', '.heic', '.heif'])

/** Kökten göreli yol -> mükellef: klasör adı, parantezdeki VKN/TCKN ya da unvan. Kökteki dosya mükellefsiz. */
export function inboxClientFor(rel: string, clients: InboxClient[]): string | undefined {
  const parts = rel.split(/[\\/]/).filter(Boolean)
  if (parts.length < 2) return undefined
  const folder = parts[0]
  const f = foldTr(folder)
  const exact = clients.find((c) => foldTr(c.folder) === f)
  if (exact) return exact.id
  const id = /\((\d{10,11})\)\s*$/.exec(folder)?.[1]
  if (id) {
    const byId = clients.find((c) => c.taxIds.includes(id))
    if (byId) return byId.id
  }
  return clients.find((c) => foldTr(c.name) === f)?.id
}

/** Bu yol izlenir mi: desteklenen uzantı, "_" ile başlayan klasörde değil. */
export function inboxWatches(rel: string): boolean {
  const parts = rel.split(/[\\/]/).filter(Boolean)
  if (!parts.length || parts.slice(0, -1).some((p) => p.startsWith('_'))) return false
  const name = parts[parts.length - 1]
  return !name.startsWith('~$') && !name.startsWith('.') && INBOX_EXT.has(extname(name).toLowerCase())
}

export class Inbox {
  private watcher?: FSWatcher
  private clients: InboxClient[] = []
  private pending = new Map<string, ReturnType<typeof setTimeout>>()
  /** Bildirilmiş dosyalar (yol|değişme zamanı): aynı dosya iki kez aktarılmasın */
  private seen = new Set<string>()

  constructor(
    readonly root: string,
    private onFile: (path: string, clientId?: string) => void,
  ) {}

  get running(): boolean {
    return !!this.watcher
  }

  setClients(clients: InboxClient[]) {
    this.clients = clients
  }

  async start() {
    if (this.watcher) return
    await mkdir(this.root, { recursive: true })
    this.watcher = watch(this.root, { recursive: true }, (_event, filename) => {
      if (filename) this.schedule(join(this.root, filename.toString()))
    })
    this.watcher.on('error', () => this.stop())
    // Aphos kapalıyken konanlar
    for (const f of await walkFiles(this.root)) this.schedule(f)
  }

  stop() {
    this.watcher?.close()
    this.watcher = undefined
    for (const t of this.pending.values()) clearTimeout(t)
    this.pending.clear()
  }

  /** Kopyalama sürüyor olabilir: boyut iki denetimde aynı kalınca bildirilir. */
  private schedule(path: string, tries = 0, lastSize = -1) {
    const rel = relative(this.root, path)
    if (rel.startsWith('..') || !inboxWatches(rel)) return
    const prev = this.pending.get(path)
    if (prev && tries === 0) return
    if (prev) clearTimeout(prev)
    const timer = setTimeout(async () => {
      this.pending.delete(path)
      const s = await stat(path).catch(() => undefined)
      if (!s?.isFile()) return
      if (s.size === 0 || s.size !== lastSize) {
        if (tries < 60) this.schedule(path, tries + 1, s.size)
        return
      }
      const key = `${path}|${s.mtimeMs}`
      if (this.seen.has(key)) return
      this.seen.add(key)
      this.onFile(path, inboxClientFor(rel, this.clients))
    }, tries === 0 ? 400 : 1200)
    this.pending.set(path, timer)
  }

  /** Aktarılmayan dosyayı aynı klasördeki "_<etiket>" alt klasörüne alır. */
  async setAside(path: string, label: string): Promise<string | undefined> {
    const rel = relative(this.root, path)
    if (rel.startsWith('..') || rel.includes(`${sep}_`)) return undefined
    const dir = join(dirname(path), `_${label}`)
    await mkdir(dir, { recursive: true })
    const to = join(dir, uniqueFileName(dir, basename(path)))
    await rename(path, to).catch(() => undefined)
    return to
  }

  /** Mükellefin gelen kutusu klasörü (yoksa oluşturulur). */
  async clientDir(folder: string): Promise<string> {
    const dir = join(this.root, folder)
    await mkdir(dir, { recursive: true })
    return dir
  }
}
