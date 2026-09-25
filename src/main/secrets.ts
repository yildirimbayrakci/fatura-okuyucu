// Portal şifreleri: veritabanından ayrı dosyada, Windows kullanıcı hesabına bağlı şifrelemeyle (Electron safeStorage / DPAPI).
// Arayüze hiçbir zaman geri verilmez; yalnız ana süreç giriş formunu doldururken okur. Yedeğe (JSON) girmez.

import { app, safeStorage } from 'electron'
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const file = () => join(app.getPath('userData'), 'portal-sifreleri.bin')

function load(): Record<string, string> {
  if (!existsSync(file()) || !safeStorage.isEncryptionAvailable()) return {}
  try {
    const map = JSON.parse(safeStorage.decryptString(readFileSync(file())))
    return map && typeof map === 'object' ? map : {}
  } catch (err) {
    console.error('Portal şifreleri okunamadı', err)
    return {}
  }
}

function save(map: Record<string, string>) {
  const tmp = file() + '.tmp'
  writeFileSync(tmp, safeStorage.encryptString(JSON.stringify(map)))
  renameSync(tmp, file())
}

/** Şifreyi kaydeder (null: siler). Şifreleme bu bilgisayarda yoksa kaydetmez. */
export function setPortalPassword(accountId: string, password: string | null): boolean {
  if (!safeStorage.isEncryptionAvailable()) return false
  const map = load()
  if (password) map[accountId] = password
  else delete map[accountId]
  save(map)
  return true
}

export function getPortalPassword(accountId: string): string | undefined {
  return load()[accountId]
}

/** Arayüz için yalnız "şifre kayıtlı mı" bilgisi. */
export function portalPasswordStatus(accountIds: string[]): Record<string, boolean> {
  const map = load()
  return Object.fromEntries(accountIds.map((id) => [id, !!map[id]]))
}
