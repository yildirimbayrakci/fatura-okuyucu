// Renk teması: Antrasit (varsayılan) ya da Kobalt. Tercih bu bilgisayarda saklanır.
// Eski "açık / koyu / sistem" tercihleri Antrasit'e döner (koyu tema şimdilik yok).

import { useSyncExternalStore } from 'react'
import { api } from './api'
import { DEFAULT_THEME, isThemeId, THEMES, themeVars, type ThemeId } from './themes'

const KEY = 'aphos.theme'

let current: ThemeId = load()
const listeners = new Set<() => void>()

function load(): ThemeId {
  try {
    const v = localStorage.getItem(KEY)
    return isThemeId(v) ? v : DEFAULT_THEME
  } catch {
    return DEFAULT_THEME
  }
}

function apply() {
  const root = document.documentElement
  root.dataset.theme = current
  for (const [name, value] of Object.entries(themeVars(THEMES[current].seeds))) root.style.setProperty(name, value)
}

/** Uygulama açılırken (ilk çizimden önce) çağrılır. */
export function initTheme() {
  apply()
  void api.setTheme(current).catch(() => undefined)
}

export function setTheme(id: ThemeId) {
  current = id
  try {
    localStorage.setItem(KEY, id)
  } catch {
    // depolama yoksa yalnız bu oturum için
  }
  apply()
  void api.setTheme(id).catch(() => undefined)
  listeners.forEach((l) => l())
}

function subscribe(l: () => void) {
  listeners.add(l)
  return () => listeners.delete(l)
}

export function useTheme(): ThemeId {
  return useSyncExternalStore(subscribe, () => current)
}
