// Belgeler klasörünün dosya işlemleri (planı renderer yapar: src/core/archive.ts). Electron'a bağlı değil; kökler dışarıdan verilir.
// - Toplama: dosya kopyalanır; Aphos'un kendi gelen klasörlerindeyse (telefon, portal, gelen kutusu) ya da zaten Belgeler'deyse taşınır.
//   ZIP içindeki belge ayrı dosya olarak çıkarılır. Aynı içerik hedefte varsa yeniden yazılmaz.
// - Taşıma: belgenin mükellefi / dönemi / tarihi değişince. Dosya yerinde yoksa parmak iziyle (SHA-256) Belgeler içinde aranır.
// - Silme yok: silinen belgelerin dosyaları Belgeler\_Silinenler\<gün> altına taşınır.

import { createHash } from 'node:crypto'
import { constants, createReadStream } from 'node:fs'
import { copyFile, link, mkdir, readdir, readFile, rename, rmdir, stat, unlink, writeFile } from 'node:fs/promises'
import { basename, dirname, extname, join, relative, resolve, sep } from 'node:path'
import JSZip from 'jszip'
import { safeSegment, TRASH_FOLDER, type ArchiveAction, type ArchiveResult } from '../core/archive'
import { localDay } from './fileNames'

export interface ArchiveRoots {
  /** Belgeler klasörü */
  root: string
  /** Aphos'un kendi gelen klasörleri: buradan gelen dosya kopyalanmaz, taşınır */
  incoming: string[]
}

const norm = (p: string) => resolve(p).toLowerCase()

export function isInside(dir: string, p: string): boolean {
  const d = norm(dir)
  const x = norm(p)
  return x === d || x.startsWith(d + sep)
}

async function exists(p: string): Promise<boolean> {
  try {
    await stat(p)
    return true
  } catch {
    return false
  }
}

export async function hashFile(path: string): Promise<{ sha256: string; size: number }> {
  const h = createHash('sha256')
  let size = 0
  await new Promise<void>((ok, fail) => {
    createReadStream(path)
      .on('data', (c) => {
        size += c.length
        h.update(c)
      })
      .on('end', () => ok())
      .on('error', fail)
  })
  return { sha256: h.digest('hex'), size }
}

const hashBytes = (b: Uint8Array) => createHash('sha256').update(b).digest('hex')

/** Göreli klasör yolunu güvenli parçalara ayırıp kök altına yerleştirir (dışarı çıkamaz). */
function safeDir(root: string, folder: string): string {
  const parts = folder
    .split('/')
    .map((p) => safeSegment(p))
    .filter((p) => p && p !== '.' && p !== '..')
  const dir = join(root, ...parts)
  if (!isInside(root, dir)) throw new Error('Geçersiz klasör')
  return dir
}

const toRel = (root: string, p: string) => relative(root, p).split(sep).join('/')

/**
 * Hedef yol: yoksa ad olduğu gibi; aynı içerik zaten varsa o dosya (yazılmaz); farklıysa "ad (2).uzantı".
 * skip: kendisiyle çakışmasın (taşımada kaynak dosya).
 */
async function target(dir: string, name: string, sha256: string, skip?: string): Promise<{ path: string; same: boolean }> {
  const ext = extname(name)
  const stem = name.slice(0, name.length - ext.length)
  for (let i = 1; i < 1000; i++) {
    const path = join(dir, i === 1 ? name : `${stem} (${i})${ext}`)
    if (skip && norm(path) === norm(skip)) return { path, same: true }
    if (!(await exists(path))) return { path, same: false }
    if ((await hashFile(path)).sha256 === sha256) return { path, same: true }
  }
  throw new Error('Uygun dosya adı bulunamadı')
}

/** Dosya taşıma; farklı sürücüdeyse kopyala + sil. */
async function moveFile(from: string, to: string) {
  try {
    await rename(from, to)
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'EXDEV') throw err
    await copyFile(from, to, constants.COPYFILE_EXCL)
    await unlink(from)
  }
}

/** Sabit bağlantılar (aynı dosya, ek yer kaplamaz); desteklenmezse kopya. */
async function makeLinks(root: string, file: string, folders: string[], sha256: string): Promise<string[]> {
  const out: string[] = []
  for (const folder of folders) {
    const dir = safeDir(root, folder)
    await mkdir(dir, { recursive: true })
    const t = await target(dir, basename(file), sha256)
    if (!t.same) {
      try {
        await link(file, t.path)
      } catch {
        await copyFile(file, t.path)
      }
    }
    out.push(toRel(root, t.path))
  }
  return out
}

/** Boşalan klasörleri kök altında yukarı doğru siler. */
async function pruneEmpty(root: string, dir: string) {
  let d = dir
  while (isInside(root, d) && norm(d) !== norm(root)) {
    try {
      if ((await readdir(d)).length) return
      await rmdir(d)
    } catch {
      return
    }
    d = dirname(d)
  }
}

/** Kök (ve ek klasörler) altındaki tüm dosyalar; _Silinenler hariç. */
export async function walkFiles(dir: string, out: string[] = [], max = 300_000): Promise<string[]> {
  let entries
  try {
    entries = await readdir(dir, { withFileTypes: true })
  } catch {
    return out
  }
  for (const e of entries) {
    if (out.length >= max) break
    const full = join(dir, e.name)
    if (e.isDirectory()) {
      if (e.name === TRASH_FOLDER) continue
      await walkFiles(full, out, max)
    } else if (e.isFile()) out.push(full)
  }
  return out
}

/** Kaybolan dosyayı arar: parmak izi varsa aynı boyuttakiler özetlenir; yoksa tek eşleşen ad. */
export async function locateFile(dirs: string[], want: { name?: string; size?: number; sha256?: string }): Promise<string | undefined> {
  const files: string[] = []
  for (const d of dirs) await walkFiles(d, files)
  if (want.sha256) {
    for (const f of files) {
      if (want.size !== undefined && (await stat(f).catch(() => undefined))?.size !== want.size) continue
      if ((await hashFile(f)).sha256 === want.sha256) return f
    }
    return undefined
  }
  if (!want.name) return undefined
  const byName = files.filter((f) => basename(f).toLowerCase() === want.name!.toLowerCase())
  return byName.length === 1 ? byName[0] : undefined
}

async function storeAction(roots: ArchiveRoots, a: ArchiveAction): Promise<ArchiveResult> {
  if (!a.source) throw new Error('Kaynak dosya yok')
  const dir = safeDir(roots.root, a.folder)
  await mkdir(dir, { recursive: true })
  const name = safeSegment(a.name, 180) || 'belge'
  let out: { path: string; sha256: string; size: number }
  if (a.entry) {
    // ZIP içindeki belge ayrı dosya olarak çıkarılır; ZIP'in kendisine dokunulmaz
    const zip = await JSZip.loadAsync(await readFile(a.source))
    const file = zip.file(a.entry)
    if (!file) throw new Error(`ZIP içinde bulunamadı: ${a.entry}`)
    const bytes = await file.async('uint8array')
    const sha256 = hashBytes(bytes)
    const t = await target(dir, name, sha256)
    if (!t.same) await writeFile(t.path, bytes, { flag: 'wx' })
    out = { path: t.path, sha256, size: bytes.length }
  } else {
    const { sha256, size } = await hashFile(a.source)
    const own = isInside(roots.root, a.source) || roots.incoming.some((d) => isInside(d, a.source!))
    const t = await target(dir, name, sha256, own ? a.source : undefined)
    if (norm(t.path) !== norm(a.source)) {
      if (own) {
        if (t.same) await unlink(a.source)
        else await moveFile(a.source, t.path)
        await pruneEmpty(roots.root, dirname(a.source))
      } else if (!t.same) {
        await copyFile(a.source, t.path, constants.COPYFILE_EXCL)
      }
    }
    out = { path: t.path, sha256, size }
  }
  const links = await makeLinks(roots.root, out.path, a.links, out.sha256)
  return { id: a.id, ok: true, rel: toRel(roots.root, out.path), links, sha256: out.sha256, size: out.size }
}

async function moveAction(roots: ArchiveRoots, a: ArchiveAction): Promise<ArchiveResult> {
  if (!a.from) throw new Error('Kaynak yok')
  let src = join(roots.root, ...a.from.split('/'))
  if (!isInside(roots.root, src)) throw new Error('Geçersiz yol')
  if (!(await exists(src))) {
    // Klasörde elle taşınmış / adı değiştirilmiş olabilir: parmak iziyle ara
    const found = a.sha256 ? await locateFile([roots.root], { sha256: a.sha256, size: a.size }) : undefined
    if (!found) throw new Error(`Dosya bulunamadı: ${a.from}`)
    src = found
  }
  const { sha256, size } = a.sha256 && a.size !== undefined ? { sha256: a.sha256, size: a.size } : await hashFile(src)
  const dir = safeDir(roots.root, a.folder)
  await mkdir(dir, { recursive: true })
  const t = await target(dir, safeSegment(a.name, 180) || 'belge', sha256, src)
  const oldDirs = new Set([dirname(src)])
  if (norm(t.path) !== norm(src)) {
    if (t.same) await unlink(src)
    else await moveFile(src, t.path)
  }
  // Eski bağlantılar kaldırılır (yeni yerle aynı değilse), yenileri kurulur
  for (const l of a.oldLinks ?? []) {
    const p = join(roots.root, ...l.split('/'))
    if (!isInside(roots.root, p) || norm(p) === norm(t.path)) continue
    oldDirs.add(dirname(p))
    await unlink(p).catch(() => undefined)
  }
  const links = await makeLinks(roots.root, t.path, a.links, sha256)
  for (const d of oldDirs) await pruneEmpty(roots.root, d)
  return { id: a.id, ok: true, rel: toRel(roots.root, t.path), links, sha256, size }
}

/** Planı sırayla uygular; her işlemin sonucu ayrı (biri başarısız olsa da diğerleri yapılır). */
export async function applyArchiveActions(roots: ArchiveRoots, actions: ArchiveAction[]): Promise<ArchiveResult[]> {
  const results: ArchiveResult[] = []
  for (const a of actions) {
    try {
      results.push(a.kind === 'store' ? await storeAction(roots, a) : await moveAction(roots, a))
    } catch (err) {
      results.push({ id: a.id, ok: false, error: (err as Error).message })
    }
  }
  return results
}

/** Silinen belgelerin dosyaları: Belgeler\_Silinenler\<gün>\ altına (bağlantılar kaldırılır). */
export async function trashStored(root: string, items: { rel: string; links?: string[] }[], now = new Date()): Promise<number> {
  const bin = join(root, TRASH_FOLDER, localDay(now))
  let moved = 0
  for (const it of items) {
    const p = join(root, ...it.rel.split('/'))
    if (!isInside(root, p) || isInside(join(root, TRASH_FOLDER), p)) continue
    for (const l of it.links ?? []) {
      const lp = join(root, ...l.split('/'))
      if (isInside(root, lp)) {
        await unlink(lp).catch(() => undefined)
        await pruneEmpty(root, dirname(lp))
      }
    }
    if (!(await exists(p))) continue
    await mkdir(bin, { recursive: true })
    const { sha256 } = await hashFile(p)
    const t = await target(bin, basename(p), sha256)
    if (t.same) await unlink(p)
    else await moveFile(p, t.path)
    await pruneEmpty(root, dirname(p))
    moved++
  }
  return moved
}

/** Yollar var mı, boyutları (önizleme ve dosya denetimi). */
export async function probeFiles(paths: string[]): Promise<{ exists: boolean; size: number }[]> {
  return Promise.all(
    paths.map(async (p) => {
      const s = await stat(p).catch(() => undefined)
      return { exists: !!s?.isFile(), size: s?.size ?? 0 }
    }),
  )
}

/** Belgeler'deki dosyalar (göreli), _Silinenler hariç: hiçbir belgenin kullanmadığı dosyaları bulmak için. */
export async function listArchive(root: string): Promise<string[]> {
  return (await walkFiles(root)).map((p) => toRel(root, p))
}

/** Seçilen belgelerin dosyalarını bir klasöre kopyalar (ad çakışırsa "(2)"). */
export async function copyFilesTo(paths: string[], folder: string): Promise<{ copied: number; missing: number }> {
  let copied = 0
  let missing = 0
  for (const p of [...new Set(paths)]) {
    if (!(await exists(p))) {
      missing++
      continue
    }
    const { sha256 } = await hashFile(p)
    const t = await target(folder, basename(p), sha256)
    if (!t.same) await copyFile(p, t.path, constants.COPYFILE_EXCL)
    copied++
  }
  return { copied, missing }
}
