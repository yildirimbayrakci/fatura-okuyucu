// Güncelleme: GitHub'daki herkese açık "aphos-releases" deposundan (electron-updater, ücretsiz; kaynak kod ayrı ve gizli depoda).
// Uygulama yalnız sürüm dosyasını (latest.yml) indirip karşılaştırır; hiçbir veri gönderilmez.
// Yeni sürüm arka planda indirilir ve SHA-512 ile doğrulanır; "Yeniden başlat" ile ya da uygulama kapanınca kurulur.
// Taşınabilir sürüm kendini güncelleyemez: yalnız haber verir, indirme sayfası açılır.

import { app, shell } from 'electron'
import { autoUpdater } from 'electron-updater'
import type { UpdateStatus } from '../shared/api'

export const RELEASES_URL = 'https://github.com/yildirimbayrakci/aphos-releases/releases/latest'

/** electron-builder'ın taşınabilir başlatıcısı bu değişkeni koyar. */
const portable = !!process.env.PORTABLE_EXECUTABLE_DIR
// APHOS_UPDATE_TEST_CONFIG: yalnız testte; GitHub yerine yerel sunucuyu gösteren app-update.yml (paketlenmemiş uygulamada da çalışır)
const testConfig = process.env.APHOS_UPDATE_TEST_CONFIG

let status: UpdateStatus = { state: 'idle' }
let send: (s: UpdateStatus) => void = () => undefined
let wired = false

function set(s: UpdateStatus) {
  status = s
  send(s)
}

function friendly(err: unknown): string {
  const text = err instanceof Error ? err.message : String(err)
  if (/ENOTFOUND|EAI_AGAIN|ECONNREFUSED|ECONNRESET|ETIMEDOUT|net::ERR_/i.test(text)) return 'İnternete ya da GitHub\'a ulaşılamadı.'
  if (/404|Cannot find latest|No published versions|Unable to find latest version/i.test(text)) return 'Henüz yayımlanmış sürüm bulunamadı.'
  if (/sha512 checksum mismatch/i.test(text)) return 'İndirilen dosya doğrulanamadı (bozuk ya da değiştirilmiş); güncelleme kurulmadı.'
  return text.split('\n')[0].slice(0, 200)
}

function wire() {
  if (wired) return
  wired = true
  autoUpdater.logger = null
  autoUpdater.autoDownload = !portable
  // Testte indirilen dosya kapanışta kurulmasın (bu bilgisayara kurulum yapılmaz)
  autoUpdater.autoInstallOnAppQuit = !testConfig
  if (testConfig) {
    autoUpdater.forceDevUpdateConfig = true
    autoUpdater.updateConfigPath = testConfig
  }
  autoUpdater.on('checking-for-update', () => set({ state: 'checking' }))
  autoUpdater.on('update-not-available', () => set({ state: 'none' }))
  autoUpdater.on('update-available', (i) => set({ state: portable ? 'available' : 'downloading', version: i.version, percent: 0, portable }))
  autoUpdater.on('download-progress', (p) => set({ ...status, state: 'downloading', percent: Math.round(p.percent) }))
  autoUpdater.on('update-downloaded', (i) => set({ state: 'ready', version: i.version }))
  autoUpdater.on('error', (err) => set({ ...status, state: 'error', message: friendly(err) }))
}

/** Durum değişince pencereye bildirilecek fonksiyon (ana pencere açılınca bir kez). */
export function initUpdater(onStatus: (s: UpdateStatus) => void) {
  send = onStatus
}

export function updateStatus(): UpdateStatus {
  return status
}

export async function checkForUpdates(): Promise<UpdateStatus> {
  if (!app.isPackaged && !testConfig) {
    set({ state: 'unsupported', message: 'Geliştirme sürümünde güncelleme denetlenmez.' })
    return status
  }
  if (status.state === 'checking' || status.state === 'downloading' || status.state === 'ready') return status
  wire()
  try {
    await autoUpdater.checkForUpdates()
  } catch (err) {
    set({ state: 'error', message: friendly(err) })
  }
  return status
}

/** İndirilen güncellemeyi sessizce kurar ve uygulamayı yeniden başlatır. */
export function installUpdate() {
  if (status.state === 'ready') autoUpdater.quitAndInstall(true, true)
}

export function openReleasesPage() {
  return shell.openExternal(RELEASES_URL)
}
