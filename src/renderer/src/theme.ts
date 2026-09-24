// Görünüm teması: açık / koyu / sistem (Windows ayarını izler). Tercih bu bilgisayarda saklanır.

import { useSyncExternalStore } from 'react'
import { api } from './api'

export type ThemePref = 'light' | 'dark' | 'system'

const KEY = 'aphos.theme'
const media = () => window.matchMedia('(prefers-color-scheme: dark)')

let pref: ThemePref = load()
const listeners = new Set<() => void>()

function load(): ThemePref {
  try {
    const v = localStorage.getItem(KEY)
    return v === 'dark' || v === 'system' ? v : 'light'
  } catch {
    return 'light'
  }
}

export function resolvedTheme(p: ThemePref = pref): 'light' | 'dark' {
  return p === 'system' ? (media().matches ? 'dark' : 'light') : p
}

function apply() {
  document.documentElement.dataset.theme = resolvedTheme()
}

/** Uygulama açılırken (ilk çizimden önce) çağrılır. */
export function initTheme() {
  apply()
  media().addEventListener('change', () => {
    if (pref === 'system') {
      apply()
      listeners.forEach((l) => l())
    }
  })
  void api.setTheme(pref).catch(() => undefined)
}

export function setThemePref(p: ThemePref) {
  pref = p
  try {
    localStorage.setItem(KEY, p)
  } catch {
    // depolama yoksa yalnız bu oturum için
  }
  apply()
  void api.setTheme(p).catch(() => undefined)
  listeners.forEach((l) => l())
}

function subscribe(l: () => void) {
  listeners.add(l)
  return () => listeners.delete(l)
}

/** [tercih, uygulanan tema] */
export function useTheme(): { pref: ThemePref; resolved: 'light' | 'dark' } {
  const p = useSyncExternalStore(subscribe, () => pref)
  const resolved = useSyncExternalStore(subscribe, () => resolvedTheme())
  return { pref: p, resolved }
}
