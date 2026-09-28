// Klavye odağı onarımı. Windows'taki Electron hatası: confirm() / alert() penceresi kapandıktan sonra yazı kutuları tıklansa da
// yazı almaz (Ctrl+K araması, liste araması). Ayrıca pencere başka programdan dönünce odak gizli portal görünümünde kalabilir.
// Çözüm: bu pencerelerden sonra ve sayfa odaksızken bir yazı kutusuna tıklanınca ana süreç pencereyi bırakıp geri alır.

import { api } from './api'

const EDITABLE = 'input:not([type="checkbox"]):not([type="radio"]):not([type="button"]), textarea, select, [contenteditable="true"]'

let installed = false

export function installFocusFix() {
  if (installed) return
  installed = true

  const nativeConfirm = window.confirm.bind(window)
  const nativeAlert = window.alert.bind(window)
  window.confirm = (message?: string) => {
    const ok = nativeConfirm(message)
    void api.fixFocus()
    return ok
  }
  window.alert = (message?: unknown) => {
    nativeAlert(message)
    void api.fixFocus()
  }

  // Sayfanın klavye odağı yokken yazı kutusuna tıklandı: odağı geri al, sonra kutuya ver
  document.addEventListener(
    'pointerdown',
    (e) => {
      const target = (e.target as HTMLElement | null)?.closest?.<HTMLElement>(EDITABLE)
      if (!target || document.hasFocus()) return
      void api.fixFocus().then(() => target.focus())
    },
    true,
  )
}
