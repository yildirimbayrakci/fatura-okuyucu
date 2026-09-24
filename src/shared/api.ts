// Renderer <-> main süreci arasındaki API sözleşmesi (preload bunu window.api olarak açar).

import type { Db } from '../core/types'
import type { ExportPayload } from '../core/exportPayload'
import type { ReportPayload } from '../core/reports'
import type { OcrResult } from '../ocr/paddle'

export interface AppInfo {
  version: string
  dataFile: string
  selfTest: boolean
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

export interface SelfTestConfig {
  paths: string[]
  excelPath: string
}

export interface AppApi {
  loadDb(): Promise<unknown | null>
  saveDb(db: Db): Promise<void>
  pickFiles(): Promise<string[]>
  pickFolder(): Promise<string[]>
  /** Klasörleri alt klasörleriyle açar; yalnızca PDF / XML / ZIP dosyalarını döndürür. */
  expandPaths(paths: string[]): Promise<string[]>
  readFile(path: string): Promise<Uint8Array>
  /** Fotoğrafta OCR (arka planda, ayrı süreçte). */
  ocrImage(path: string): Promise<OcrResult>
  /** Fiş bölgelerini tam çözünürlükten büyük boyutta (gerekirse iyileştirerek) yeniden okur. */
  ocrRegions(path: string, regions: { x: number; y: number; w: number; h: number }[]): Promise<OcrResult[][]>
  /** Sunucuyu başlatır (çalışıyorsa mükellef listesini günceller). */
  phoneStart(clients: PhoneClient[], defaultClientId?: string, opts?: { maxSide?: number }): Promise<PhoneServerInfo>
  phoneStop(): Promise<PhoneServerInfo>
  phoneStatus(): Promise<PhoneServerInfo>
  /** Telefondan yeni fotoğraf geldiğinde çağrılır (telefonda seçilen mükellefle). */
  onPhoneFile(cb: (path: string, clientId?: string) => void): void
  copyText(text: string): Promise<void>
  openPath(path: string): Promise<string>
  showInFolder(path: string): Promise<void>
  /** Kaydetme penceresi açar; iptal edilirse null. targetPath verilirse doğrudan oraya yazar. */
  exportExcel(payload: ExportPayload, suggestedName: string, targetPath?: string): Promise<string | null>
  /** Dönem raporunu (KDV özeti, Ba/Bs, numara boşlukları) Excel'e yazar. */
  exportReport(payload: ReportPayload, suggestedName: string, targetPath?: string): Promise<string | null>
  /** Pencere çerçevesi ve yerel denetimler için tema (Electron nativeTheme). */
  setTheme(theme: 'light' | 'dark' | 'system'): Promise<void>
  exportBackup(db: Db): Promise<string | null>
  importBackup(): Promise<unknown | null>
  appInfo(): Promise<AppInfo>
  openDataFolder(): Promise<void>
  getPathForFile(file: File): string
  /** Otomatik test modunda yapılandırma, normal kullanımda null. */
  selfTestConfig(): Promise<SelfTestConfig | null>
  selfTestShot(name: string): Promise<void>
  selfTestDone(summary: unknown): Promise<void>
}

export const IPC = {
  loadDb: 'db:load',
  saveDb: 'db:save',
  pickFiles: 'files:pick',
  pickFolder: 'files:pickFolder',
  expandPaths: 'files:expand',
  readFile: 'files:read',
  ocrImage: 'ocr:run',
  ocrRegions: 'ocr:regions',
  phoneStart: 'phone:start',
  phoneStop: 'phone:stop',
  phoneStatus: 'phone:status',
  phoneFile: 'phone:file',
  copyText: 'clipboard:write',
  openPath: 'files:open',
  showInFolder: 'files:showInFolder',
  exportExcel: 'excel:export',
  exportReport: 'report:export',
  setTheme: 'app:setTheme',
  exportBackup: 'backup:export',
  importBackup: 'backup:import',
  appInfo: 'app:info',
  openDataFolder: 'app:openDataFolder',
  selfTestConfig: 'selftest:config',
  selfTestShot: 'selftest:shot',
  selfTestDone: 'selftest:done',
} as const
