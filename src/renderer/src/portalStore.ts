// Portal görünümlerinin durumu (adres, yükleniyor, geri / ileri) ve bu oturumdaki indirmeler. Ana süreç olayları App'te bir kez
// dinlenir; portal bölümü (araç çubuğu, indirme şeridi) buradan okur.

import { useSyncExternalStore } from 'react'
import type { PortalDownload, PortalState } from '../../shared/api'

export type DownloadStatus = 'downloading' | 'reading' | 'imported' | 'existing' | 'problem' | 'saved' | 'failed' | 'cancelled'

export interface DownloadEntry extends PortalDownload {
  status: DownloadStatus
  /** Dosyadan okunan belge sayısı */
  docs?: number
  /** Yeni eklenen belge sayısı */
  added?: number
  message?: string
  /** "Son yükleme" partisi (Göster) */
  batchId?: string
  at: number
}

interface Snapshot {
  states: Record<string, PortalState>
  downloads: DownloadEntry[]
}

let snap: Snapshot = { states: {}, downloads: [] }
const listeners = new Set<() => void>()

function set(next: Snapshot) {
  snap = next
  for (const l of listeners) l()
}

export function setPortalState(s: PortalState) {
  set({ ...snap, states: { ...snap.states, [s.accountId]: s } })
}

/** İndirmeyi ekler ya da günceller (en yeni başta; en çok 50 tutulur). */
export function upsertDownload(id: string, patch: Partial<DownloadEntry> & Partial<PortalDownload>) {
  const cur = snap.downloads.find((d) => d.id === id)
  const downloads = cur
    ? snap.downloads.map((d) => (d.id === id ? { ...d, ...patch } : d))
    : [{ status: 'downloading', at: Date.now(), ...patch } as DownloadEntry, ...snap.downloads].slice(0, 50)
  set({ ...snap, downloads })
}

export function clearDownloads(accountId: string) {
  set({ ...snap, downloads: snap.downloads.filter((d) => d.accountId !== accountId || d.status === 'downloading' || d.status === 'reading') })
}

const subscribe = (l: () => void) => {
  listeners.add(l)
  return () => listeners.delete(l)
}

export function usePortalStore(): Snapshot {
  return useSyncExternalStore(subscribe, () => snap)
}
