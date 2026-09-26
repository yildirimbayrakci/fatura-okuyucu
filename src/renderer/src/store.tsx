// Uygulama durumu: veritabanı (otomatik kayıt), türetilmiş satırlar ve bildirimler.
// Kayıt: son kaydedilen durumla fark alınır, yalnız değişen belgeler ana sürece gönderilir (nesne kimliğiyle; durum değişmezdir).

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { emptyDb, normalizeDb } from '../../core/db'
import { diffDb, isEmptyChanges } from '../../core/dbDiff'
import { buildRows, type Row } from '../../core/report'
import type { Db } from '../../core/types'
import { api } from './api'

export type ToastKind = 'info' | 'success' | 'error'

export interface Toast {
  id: number
  kind: ToastKind
  text: string
  action?: { label: string; run: () => void }
}

interface StoreValue {
  db: Db
  ready: boolean
  loadError?: string
  rows: Row[]
  update: (fn: (db: Db) => Db) => void
  /** Son durumu eşzamanlı okur (olay işleyicileri için). */
  getDb: () => Db
  replaceDb: (db: Db) => void
  /** Bekleyen kaydı hemen yazar. */
  flush: () => Promise<void>
  /** Kaydı durdurur / yeniden açar (otomatik yedekten geri yükleme sırasında). */
  suspendSaving: (on: boolean) => void
  toasts: Toast[]
  toast: (text: string, kind?: ToastKind, action?: Toast['action']) => void
  dismissToast: (id: number) => void
}

const StoreContext = createContext<StoreValue | null>(null)

// Pencere kapanırken ana süreç bekleyen kaydı ister; dinleyici bir kez kurulur (StrictMode), güncel kayıt işlevi buradan çağrılır.
let flushRegistered = false
let flushNow: () => Promise<void> = async () => undefined

export function StoreProvider({ children }: { children: ReactNode }) {
  const [db, setDb] = useState<Db>(emptyDb)
  const [ready, setReady] = useState(false)
  const [loadError, setLoadError] = useState<string>()
  const [toasts, setToasts] = useState<Toast[]>([])
  const dirty = useRef(false)
  const latest = useRef(db)
  latest.current = db
  const nextToast = useRef(1)
  /** Son kaydedilen durum; null ise sonraki kayıt tüm veriyi yazar (ilk kayıt, geri yükleme, kayıt hatası). */
  const saved = useRef<Db | null>(null)
  /** Kayıt kapalı: veri okunamadı (bozuk dosyanın üzerine yazılmasın) ya da geri yükleme sürüyor. */
  const blocked = useRef(false)
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const inflight = useRef<Promise<void>>(Promise.resolve())

  useEffect(() => {
    api
      .loadDb()
      .then((raw) => {
        const next = normalizeDb(raw)
        saved.current = raw ? next : null
        setDb(next)
        setReady(true)
      })
      .catch((err: Error) => {
        blocked.current = true
        setLoadError(err.message)
        setReady(true)
      })
  }, [])

  const dismissToast = useCallback((id: number) => setToasts((t) => t.filter((x) => x.id !== id)), [])

  const toast = useCallback(
    (text: string, kind: ToastKind = 'info', action?: Toast['action']) => {
      const id = nextToast.current++
      setToasts((t) => [...t.slice(-3), { id, kind, text, action }])
      setTimeout(() => dismissToast(id), action ? 9000 : 5000)
    },
    [dismissToast],
  )

  const flush = useCallback((): Promise<void> => {
    clearTimeout(timer.current)
    timer.current = undefined
    if (blocked.current || !dirty.current) return inflight.current
    dirty.current = false
    const next = latest.current
    const base = saved.current
    saved.current = next
    const run = inflight.current
      .then(async () => {
        if (!base) return api.saveDb(next)
        const changes = diffDb(base, next)
        if (!isEmptyChanges(changes)) await api.saveChanges(changes)
      })
      .catch((err: Error) => {
        // Veritabanı bu durumdan geride kalmış olabilir: sonraki kayıt (en geç kapanışta) tümünü yazar
        saved.current = null
        dirty.current = true
        toast(`Kayıt hatası: ${err.message}`, 'error')
      })
    inflight.current = run
    return run
  }, [toast])

  useEffect(() => {
    flushNow = flush
  }, [flush])

  useEffect(() => {
    if (flushRegistered) return
    flushRegistered = true
    api.onFlushRequest(() => void flushNow().finally(() => api.flushDone()))
  }, [])

  // Değişikliklerden kısa süre sonra diske yaz.
  useEffect(() => {
    if (!ready || !dirty.current || blocked.current) return
    timer.current = setTimeout(() => void flush(), 400)
    return () => clearTimeout(timer.current)
  }, [db, ready, flush])

  const update = useCallback((fn: (db: Db) => Db) => {
    dirty.current = true
    setDb((d) => fn(d))
  }, [])

  const replaceDb = useCallback((next: Db) => {
    blocked.current = false
    saved.current = null
    dirty.current = true
    setDb(next)
  }, [])

  const suspendSaving = useCallback((on: boolean) => {
    blocked.current = on
    if (on) clearTimeout(timer.current)
  }, [])

  const getDb = useCallback(() => latest.current, [])

  const rows = useMemo(() => buildRows(db), [db])

  const value = useMemo<StoreValue>(
    () => ({ db, ready, loadError, rows, update, getDb, replaceDb, flush, suspendSaving, toasts, toast, dismissToast }),
    [db, ready, loadError, rows, update, getDb, replaceDb, flush, suspendSaving, toasts, toast, dismissToast],
  )
  return <StoreContext.Provider value={value}>{children}</StoreContext.Provider>
}

export function useStore(): StoreValue {
  const v = useContext(StoreContext)
  if (!v) throw new Error('StoreProvider eksik')
  return v
}
