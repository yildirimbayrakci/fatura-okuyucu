// Gizli sürpriz ("blerp"): açıkken bir yükleme, dışa aktarma ya da İşleme modu bitince kısa bir video sesli olarak bir kez
// ekranın ortasında oynar ve solup kaybolur (tıklayınca hemen kapanır). Açıp kapatmak: kenar çubuğundaki "A" logosuna art arda
// 5 kez tıklamak (App.tsx). Ayar bu bilgisayarda localStorage'da durur (aphos.okuyom); varsayılan kapalı.

import { useCallback, useEffect, useRef, useState } from 'react'
import clip from './assets/okuyom.mp4'

const STORAGE_KEY = 'aphos.okuyom'
const PLAY_EVENT = 'aphos:okuyom'
/** Solma süresi (styles.css .blerp-out ile aynı) */
const FADE_MS = 450
/** Video takılırsa / hiç başlamazsa yine de kaybolsun */
const SAFETY_MS = 8000

export interface BlerpOptions {
  /** Kapalıyken de oynat (açılış onayı, otomatik test) */
  force?: boolean
  /** Sessiz oynat (otomatik test) */
  muted?: boolean
}

export function blerpEnabled(): boolean {
  try {
    return localStorage.getItem(STORAGE_KEY) === '1'
  } catch {
    return false
  }
}

/** Sürprizi açar / kapatır; yeni durumu döndürür. */
export function toggleBlerp(): boolean {
  const on = !blerpEnabled()
  try {
    if (on) localStorage.setItem(STORAGE_KEY, '1')
    else localStorage.removeItem(STORAGE_KEY)
  } catch {
    // localStorage yazılamadıysa sürpriz kapalı kalır
  }
  return on
}

/** Bir iş bitti: sürpriz açıksa videoyu oynatır. Video oynarken gelen istekler yok sayılır. */
export function celebrate(opts: BlerpOptions = {}): void {
  if (opts.force || blerpEnabled()) window.dispatchEvent(new CustomEvent<BlerpOptions>(PLAY_EVENT, { detail: opts }))
}

export function Blerp() {
  const [play, setPlay] = useState<{ id: number; muted: boolean; leaving: boolean } | null>(null)
  const busy = useRef(false)
  const videoRef = useRef<HTMLVideoElement>(null)

  useEffect(() => {
    const onPlay = (e: Event) => {
      if (busy.current) return
      busy.current = true
      setPlay({ id: Date.now(), muted: !!(e as CustomEvent<BlerpOptions>).detail?.muted, leaving: false })
    }
    window.addEventListener(PLAY_EVENT, onPlay)
    return () => window.removeEventListener(PLAY_EVENT, onPlay)
  }, [])

  const leave = useCallback(() => setPlay((p) => (p && !p.leaving ? { ...p, leaving: true } : p)), [])

  // Solma bitince kaldır; oynarken de bir emniyet süresi
  useEffect(() => {
    if (!play) return
    const t = play.leaving
      ? setTimeout(() => {
          busy.current = false
          setPlay(null)
        }, FADE_MS)
      : setTimeout(leave, SAFETY_MS)
    return () => clearTimeout(t)
  }, [play, leave])

  // Sesli başlat; tarayıcı sesli oynatmaya izin vermezse sessiz dene, o da olmazsa kapan
  const id = play?.id
  useEffect(() => {
    const v = videoRef.current
    if (!v || id === undefined) return
    v.currentTime = 0
    v.play()
      .catch(() => {
        v.muted = true
        return v.play()
      })
      .catch(leave)
  }, [id, leave])

  if (!play) return null
  return (
    <div className={`blerp${play.leaving ? ' blerp-out' : ''}`} onClick={leave} aria-hidden="true">
      <video key={play.id} ref={videoRef} src={clip} muted={play.muted} playsInline preload="auto" onEnded={leave} onError={leave} />
    </div>
  )
}
