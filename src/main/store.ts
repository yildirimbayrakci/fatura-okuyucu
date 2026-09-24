// Yerel JSON veritabanı: %APPDATA%/Aphos/fatura-veritabani.json
// Yazma işlemleri sıraya alınır; önce geçici dosyaya yazılıp yeniden adlandırılır, eski sürüm .bak olarak tutulur.

import { app } from 'electron'
import { access, copyFile, mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'

export function dataFilePath(): string {
  return join(app.getPath('userData'), 'fatura-veritabani.json')
}

async function readJson(path: string): Promise<unknown> {
  return JSON.parse(await readFile(path, 'utf8'))
}

export async function loadDb(): Promise<unknown | null> {
  const path = dataFilePath()
  try {
    return await readJson(path)
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null
    // Bozuk dosya: yedekten dene.
    try {
      return await readJson(path + '.bak')
    } catch {
      throw err
    }
  }
}

const LEGACY_APP_FOLDER = 'Fatura Okuyucu'

async function exists(p: string): Promise<boolean> {
  try {
    await access(p)
    return true
  } catch {
    return false
  }
}

/**
 * Program eskiden "Fatura Okuyucu" adıyla %APPDATA%/Fatura Okuyucu altına yazıyordu.
 * Yeni klasörde veri yoksa eskisi kopyalanır (eski dosyalar silinmez).
 */
export async function migrateLegacyData(legacyDirOverride?: string): Promise<boolean> {
  const target = dataFilePath()
  if (await exists(target)) return false
  const legacyDir = legacyDirOverride || join(app.getPath('appData'), LEGACY_APP_FOLDER)
  const legacy = join(legacyDir, 'fatura-veritabani.json')
  if (!(await exists(legacy))) return false
  await mkdir(dirname(target), { recursive: true })
  await copyFile(legacy, target)
  if (await exists(legacy + '.bak')) await copyFile(legacy + '.bak', target + '.bak')
  return true
}

let queue: Promise<void> = Promise.resolve()

export function saveDb(db: unknown): Promise<void> {
  const path = dataFilePath()
  const json = JSON.stringify(db)
  queue = queue
    .catch(() => undefined)
    .then(async () => {
      await mkdir(dirname(path), { recursive: true })
      const tmp = path + '.tmp'
      await writeFile(tmp, json, 'utf8')
      try {
        await copyFile(path, path + '.bak')
      } catch {
        // ilk kayıt: yedeklenecek dosya yok
      }
      await rename(tmp, path)
    })
  return queue
}
