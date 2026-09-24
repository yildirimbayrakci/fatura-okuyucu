// Güncelleme durumu: ana süreçten gelen olaylar; kenar çubuğu ve Ayarlar aynı durumu okur.

import { useSyncExternalStore } from 'react'
import type { UpdateStatus } from '../../shared/api'
import { api } from './api'

let current: UpdateStatus = { state: 'idle' }
const listeners = new Set<() => void>()
// StrictMode dinleyicileri iki kez kaydeder; ana süreç dinleyicisi yalnız bir kez eklenmeli
let registered = false

function set(s: UpdateStatus) {
  current = s
  for (const l of listeners) l()
}

function ensureListening() {
  if (registered) return
  registered = true
  api.onUpdateStatus(set)
  void api.updateStatus().then(set)
}

export function useUpdateStatus(): UpdateStatus {
  ensureListening()
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb)
      return () => listeners.delete(cb)
    },
    () => current,
  )
}

/** Durum satırı (Ayarlar ve kenar çubuğu ipucu). */
export function updateText(s: UpdateStatus, version: string): string {
  switch (s.state) {
    case 'checking':
      return 'Denetleniyor…'
    case 'none':
      return `Güncel (${version}).`
    case 'available':
      return s.portable
        ? `Yeni sürüm ${s.version} var. Taşınabilir sürüm kendini güncelleyemez: kurulum sürümünü indirip bir kez kurun, sonraki güncellemeler otomatik gelir.`
        : `Yeni sürüm ${s.version} var.`
    case 'downloading':
      return `Yeni sürüm ${s.version} indiriliyor… %${s.percent ?? 0}`
    case 'ready':
      return `Yeni sürüm ${s.version} indirildi. Yeniden başlatınca kurulur (uygulamayı kapatınca da kurulur).`
    case 'error':
      return `Denetlenemedi: ${s.message ?? 'bilinmeyen hata'}`
    case 'unsupported':
      return s.message ?? 'Bu sürümde güncelleme denetlenmez.'
    default:
      return ''
  }
}
