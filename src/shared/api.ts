// Renderer <-> main süreci arasındaki API sözleşmesi (preload bunu window.api olarak açar).

import type { Db, PortalKind } from '../core/types'
import type { DbChanges } from '../core/dbDiff'
import type { ArchiveAction, ArchiveResult } from '../core/archive'
import type { SheetCell, SheetSpec } from '../core/convert'
import type { InboxClient } from '../main/inbox'
import type { ExportPayload } from '../core/exportPayload'
import type { ReportPayload } from '../core/reports'
import type { OcrResult } from '../ocr/paddle'

export interface AppInfo {
  version: string
  dataFile: string
  /** Telefondan / portaldan gelen belgelerin klasörü (kullanıcı klasörü\Aphos) */
  incomingFolder: string
  selfTest: boolean
}

/** Veri deposunun durumu (Ayarlar › Veri). */
export interface StorageInfo {
  /** sqlite: veritabanı · json: taşıma yapılamadı, eski dosyayla devam · failed: açılamadı, kayıt yapılmıyor */
  engine: 'sqlite' | 'json' | 'failed'
  path: string
  sizeBytes: number
  documents?: number
  /** JSON dosyasından taşındıysa zamanı (ISO) */
  migratedAt?: string
  /** json / failed durumunun nedeni */
  problem?: string
  backupFolder: string
  lastBackup?: BackupEntry
}

/** Belgeler klasörü ve gelen kutusu yerleri. */
export interface ArchiveInfo {
  root: string
  inboxRoot: string
}

/** Otomatik yedek dosyası. */
export interface BackupEntry {
  name: string
  /** Alındığı an (ISO) */
  at: string
  size: number
}

export interface PhoneServerInfo {
  running: boolean
  urls: string[]
  folder: string
  received: number
}

/** Telefon sayfasında seçilebilen mükellef. */
export interface PhoneClient {
  id: string
  name: string
}

/** Mükellef listesi için seçilen Excel dosyası: ilk dolu sayfanın hücre metinleri. */
export interface ClientSheet {
  fileName: string
  rows: string[][]
}

/** Excel dönüştürücü için okunan dosya: ilk dolu sayfanın değerleri. */
export interface SheetFile {
  fileName: string
  path: string
  rows: SheetCell[][]
}

/** Portal penceresini açmak için gerekenler (şifre ana süreçte, şifreli dosyadan okunur). */
export interface PortalOpenRequest {
  accountId: string
  clientId: string
  clientName: string
  kind: PortalKind
  url: string
  username?: string
}

/** Portal görünümünün yeri (arayüz pikseli, pencerenin sol üstüne göre). */
export interface PortalBounds {
  x: number
  y: number
  width: number
  height: number
}

/** Portal görünümündeki sayfanın durumu (araç çubuğu için). */
export interface PortalState {
  accountId: string
  url: string
  title: string
  loading: boolean
  canGoBack: boolean
  canGoForward: boolean
}

/** Portaldan indirme: başladı / ilerliyor / bitti. importable: XML / ZIP / PDF (bitince o mükellefe aktarılır). */
export interface PortalDownload {
  id: string
  accountId: string
  clientId: string
  fileName: string
  path: string
  state: 'progress' | 'completed' | 'cancelled' | 'failed'
  received: number
  total: number
  importable: boolean
}

export type PortalNavAction = 'back' | 'forward' | 'reload' | 'stop' | 'home'

/** Ana süreçten gelen kısayollar (portal görünümünde ya da menünün yakaladığı tuşlarda). */
export type AppShortcut = 'closeTab' | 'nextTab' | 'prevTab' | 'newTab' | 'palette'

export type UpdateState = 'idle' | 'checking' | 'none' | 'available' | 'downloading' | 'ready' | 'error' | 'unsupported'

/** Güncelleme durumu (ana süreç bildirir). */
export interface UpdateStatus {
  state: UpdateState
  /** Bulunan yeni sürüm */
  version?: string
  /** İndirme yüzdesi */
  percent?: number
  message?: string
  /** Taşınabilir sürüm kendini güncelleyemez; indirme sayfası açılır. */
  portable?: boolean
}

export interface SelfTestConfig {
  paths: string[]
  excelPath: string
  /** APHOS_UPDATE_TEST_CONFIG verildiyse güncelleme de denenir (yerel sunucudan, kurmadan). */
  updateTest: boolean
  /** Sahte entegratör portalının adresi (portal penceresi, doldurma, indirme + içe aktarma denenir). */
  portalUrl?: string
  /** Örnek klasördeki Excel dönüştürücü örnekleri (ham listeler); varsa dönüştürücü de denenir. */
  convertSamples: string[]
}

export interface AppApi {
  loadDb(): Promise<unknown | null>
  /** Tüm veriyi yazar (ilk kayıt, JSON yedeğinden geri yükleme, kayıt hatasından sonra). */
  saveDb(db: Db): Promise<void>
  /** Yalnız değişen belgeleri / listeleri yazar. */
  saveChanges(changes: DbChanges): Promise<void>
  storageInfo(): Promise<StorageInfo>
  /** Otomatik yedek klasörüne hemen yedek alır. */
  backupNow(): Promise<BackupEntry>
  listBackups(): Promise<BackupEntry[]>
  /** Otomatik yedeği geri yükler; ardından pencere yeniden yüklenmeli. */
  restoreBackup(name: string): Promise<void>
  /** Pencere kapanırken bekleyen kayıtları yazması istenir; bitince flushDone çağrılır. */
  onFlushRequest(cb: () => void): void
  flushDone(): void
  archiveInfo(): Promise<ArchiveInfo>
  /** Belgeler klasörü: dosyaları topla / taşı (plan renderer'da) */
  archiveApply(actions: ArchiveAction[]): Promise<ArchiveResult[]>
  /** Silinen belgelerin dosyaları Belgeler\_Silinenler'e */
  archiveTrash(items: { rel: string; links?: string[] }[]): Promise<number>
  /** Kaybolan dosyayı Belgeler ve gelen klasörlerinde arar */
  archiveLocate(want: { name?: string; size?: number; sha256?: string }): Promise<string | null>
  archiveProbe(paths: string[]): Promise<{ exists: boolean; size: number }[]>
  /** Belgeler'deki tüm dosyalar (göreli) */
  archiveList(): Promise<string[]>
  archiveHash(path: string): Promise<{ sha256: string; size: number }>
  /** Klasör seçtirip dosyaları kopyalar; iptal edilirse null */
  copyFilesTo(paths: string[]): Promise<{ folder: string; copied: number; missing: number } | null>
  /** Satırları Gezgin'e sürükleme: dosyaların kendisi sürüklenir */
  startDrag(paths: string[]): void
  /** Gelen kutusunu başlatır (çalışıyorsa mükellef listesini günceller) */
  inboxStart(clients: InboxClient[]): Promise<void>
  inboxStop(): Promise<void>
  /** Aktarılmayan dosyayı "_<etiket>" alt klasörüne alır */
  inboxSetAside(path: string, label: string): Promise<void>
  /** Gelen kutusunu (verilirse mükellefin klasörünü) Gezgin'de açar */
  inboxOpen(folder?: string): Promise<void>
  onInboxFile(cb: (path: string, clientId?: string) => void): void
  pickFiles(): Promise<string[]>
  pickFolder(): Promise<string[]>
  /** Klasörleri alt klasörleriyle açar; yalnızca PDF / XML / ZIP dosyalarını döndürür. */
  expandPaths(paths: string[]): Promise<string[]>
  readFile(path: string): Promise<Uint8Array>
  /** Fotoğrafta OCR (arka planda, ayrı süreçte). */
  ocrImage(path: string): Promise<OcrResult>
  /** Fiş bölgelerini tam çözünürlükten büyük boyutta (gerekirse iyileştirerek) yeniden okur. */
  ocrRegions(path: string, regions: { x: number; y: number; w: number; h: number }[]): Promise<OcrResult[][]>
  /** Bölgedeki yalnız mavi mürekkebi okur (araç satış sözleşmesinin belge no damgası). */
  ocrStamp(path: string, region: { x: number; y: number; w: number; h: number }): Promise<OcrResult>
  /** Sunucuyu başlatır (çalışıyorsa mükellef listesini günceller). */
  phoneStart(clients: PhoneClient[], defaultClientId?: string, opts?: { maxSide?: number }): Promise<PhoneServerInfo>
  phoneStop(): Promise<PhoneServerInfo>
  phoneStatus(): Promise<PhoneServerInfo>
  /** Telefondan yeni fotoğraf geldiğinde çağrılır (telefonda seçilen mükellefle). */
  onPhoneFile(cb: (path: string, clientId?: string) => void): void
  copyText(text: string): Promise<void>
  /** Klavye odağını pencereye geri verir (confirm() sonrası yazı kutuları odak almıyorsa) */
  fixFocus(): Promise<void>
  openPath(path: string): Promise<string>
  showInFolder(path: string): Promise<void>
  /** Kaydetme penceresi açar; iptal edilirse null. targetPath verilirse doğrudan oraya yazar. */
  exportExcel(payload: ExportPayload, suggestedName: string, targetPath?: string): Promise<string | null>
  /** Dönem raporunu (KDV özeti, Ba/Bs, numara boşlukları) Excel'e yazar. */
  exportReport(payload: ReportPayload, suggestedName: string, targetPath?: string): Promise<string | null>
  /** Seçilen renk teması (themes.ts ThemeId); ana süreç açılıştaki pencere zeminini buna göre seçer. */
  setTheme(theme: string): Promise<void>
  /** Mükellef listesi Excel'i seçtirir ve okur; iptal edilirse null. */
  pickClientSheet(): Promise<ClientSheet | null>
  /** Excel dönüştürücü: path verilmezse dosya seçtirir (iptal: null), verilirse (sürükle-bırak) o dosyayı okur. */
  openSheet(path?: string): Promise<SheetFile | null>
  /** Excel dönüştürücü: kaydetme penceresi açar (Raporlar), iptal: null. targetPath yalnız otomatik testte. */
  saveSheet(spec: SheetSpec, suggestedName: string, targetPath?: string): Promise<string | null>
  exportBackup(db: Db): Promise<string | null>
  importBackup(): Promise<unknown | null>
  /** Entegratör portalını hazırlar (hesap başına kalıcı oturum); görünüm portalShow ile mükellef sekmesinde gösterilir. */
  portalOpen(req: PortalOpenRequest): Promise<{ ok: boolean; error?: string }>
  /** Portal görünümünü verilen yere yerleştirir, diğerlerini gizler; focus: klavye portala geçer. */
  portalShow(accountId: string, bounds: PortalBounds, focus?: boolean): Promise<boolean>
  /** Portal görünümünü gizler (kapatmaz: sayfa ve oturum korunur); hesap verilmezse hepsi. */
  portalHide(accountId?: string): Promise<void>
  /** Görünen portal sayfasının görüntüsü (JPEG data URL; görünür değilse null) */
  portalSnapshot(accountId: string): Promise<string | null>
  portalNav(accountId: string, action: PortalNavAction): Promise<void>
  onPortalState(cb: (s: PortalState) => void): void
  /** Şifreyi şifreli dosyaya yazar (null: siler); şifreleme yoksa false. Şifre arayüze hiç geri verilmez. */
  portalSetPassword(accountId: string, password: string | null): Promise<boolean>
  portalPasswordStatus(accountIds: string[]): Promise<Record<string, boolean>>
  /** Hesap silinince: şifre, pencere ve oturum verileri silinir. */
  portalForget(accountId: string): Promise<void>
  /** Portaldan indirme olayları (indirme şeridi, bildirim; biten belge o mükellefe aktarılır). */
  onPortalDownload(cb: (d: PortalDownload) => void): void
  /** Ana süreçten gelen sekme kısayolları */
  onShortcut(cb: (s: AppShortcut) => void): void
  /** GitHub'da yeni sürüm var mı bakar; varsa (kurulu sürümde) arka planda indirir. */
  updateCheck(): Promise<UpdateStatus>
  updateStatus(): Promise<UpdateStatus>
  onUpdateStatus(cb: (s: UpdateStatus) => void): void
  /** İndirilen güncellemeyi kurar ve uygulamayı yeniden başlatır. */
  updateInstall(): Promise<void>
  /** Sürümlerin indirme sayfası (taşınabilir sürüm için). */
  openReleasesPage(): Promise<void>
  appInfo(): Promise<AppInfo>
  openDataFolder(): Promise<void>
  getPathForFile(file: File): string
  /** Otomatik test modunda yapılandırma, normal kullanımda null. */
  selfTestConfig(): Promise<SelfTestConfig | null>
  selfTestShot(name: string): Promise<void>
  selfTestDone(summary: unknown): Promise<void>
  /** Otomatik test: portal görünümündeki doldurulmuş değerleri okur ve "XML indir"e tıklar. */
  selfTestPortalProbe(accountId: string): Promise<unknown>
  /** Otomatik test: gelen kutusuna (mükellef klasörüne) bir dosya kopyalar */
  selfTestInboxDrop(source: string, folder: string): Promise<string>
}

export const IPC = {
  loadDb: 'db:load',
  saveDb: 'db:save',
  saveChanges: 'db:saveChanges',
  storageInfo: 'db:info',
  backupNow: 'db:backupNow',
  listBackups: 'db:listBackups',
  restoreBackup: 'db:restoreBackup',
  flushRequest: 'db:flushRequest',
  flushDone: 'db:flushDone',
  archiveInfo: 'archive:info',
  archiveApply: 'archive:apply',
  archiveTrash: 'archive:trash',
  archiveLocate: 'archive:locate',
  archiveProbe: 'archive:probe',
  archiveList: 'archive:list',
  archiveHash: 'archive:hash',
  copyFilesTo: 'files:copyTo',
  startDrag: 'files:startDrag',
  inboxStart: 'inbox:start',
  inboxStop: 'inbox:stop',
  inboxSetAside: 'inbox:setAside',
  inboxOpen: 'inbox:open',
  inboxFile: 'inbox:file',
  selfTestInboxDrop: 'selftest:inboxDrop',
  pickFiles: 'files:pick',
  pickFolder: 'files:pickFolder',
  expandPaths: 'files:expand',
  readFile: 'files:read',
  ocrImage: 'ocr:run',
  ocrRegions: 'ocr:regions',
  ocrStamp: 'ocr:stamp',
  phoneStart: 'phone:start',
  phoneStop: 'phone:stop',
  phoneStatus: 'phone:status',
  phoneFile: 'phone:file',
  copyText: 'clipboard:write',
  fixFocus: 'window:fixFocus',
  openPath: 'files:open',
  showInFolder: 'files:showInFolder',
  exportExcel: 'excel:export',
  exportReport: 'report:export',
  setTheme: 'app:setTheme',
  pickClientSheet: 'clients:pickSheet',
  openSheet: 'convert:openSheet',
  saveSheet: 'convert:saveSheet',
  exportBackup: 'backup:export',
  importBackup: 'backup:import',
  portalOpen: 'portal:open',
  portalSetPassword: 'portal:setPassword',
  portalPasswordStatus: 'portal:passwordStatus',
  portalForget: 'portal:forget',
  portalShow: 'portal:show',
  portalHide: 'portal:hide',
  portalSnapshot: 'portal:snapshot',
  portalNav: 'portal:nav',
  portalState: 'portal:state',
  portalDownload: 'portal:download',
  shortcut: 'app:shortcut',
  selfTestPortalProbe: 'selftest:portalProbe',
  updateCheck: 'update:check',
  updateStatus: 'update:status',
  updateEvent: 'update:event',
  updateInstall: 'update:install',
  openReleasesPage: 'update:openReleases',
  appInfo: 'app:info',
  openDataFolder: 'app:openDataFolder',
  selfTestConfig: 'selftest:config',
  selfTestShot: 'selftest:shot',
  selfTestDone: 'selftest:done',
} as const
