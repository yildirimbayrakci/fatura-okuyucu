// Uygulama durumu: veritabanı (otomatik kayıt), türetilmiş satırlar ve bildirimler.

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { emptyDb, normalizeDb } from '../../core/db'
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
  toasts: Toast[]
  toast: (text: string, kind?: ToastKind, action?: Toast['action']) => void
  dismissToast: (id: number) => void
}

const StoreContext = createContext<StoreValue | null>(null)

export function StoreProvider({ children }: { children: ReactNode }) {
  const [db, setDb] = useState<Db>(emptyDb)
  const [ready, setReady] = useState(false)
  const [loadError, setLoadError] = useState<string>()
  const [toasts, setToasts] = useState<Toast[]>([])
  const dirty = useRef(false)
  const latest = useRef(db)
  latest.current = db
  const nextToast = useRef(1)

  useEffect(() => {
    api
      .loadDb()
      .then((raw) => {
        setDb(normalizeDb(raw))
        setReady(true)
      })
      .catch((err: Error) => {
        setLoadError(err.message)
        setReady(true)
      })
  }, [])

  // Değişikliklerden kısa süre sonra diske yaz.
  useEffect(() => {
    if (!ready || !dirty.current) return
    const t = setTimeout(() => {
      dirty.current = false
      api.saveDb(db).catch((err: Error) => toast(`Kayıt hatası: ${err.message}`, 'error'))
    }, 400)
    return () => clearTimeout(t)
  }, [db, ready])

  const update = useCallback((fn: (db: Db) => Db) => {
    dirty.current = true
    setDb((d) => fn(d))
  }, [])

  const replaceDb = useCallback((next: Db) => {
    dirty.current = true
    setDb(next)
  }, [])

  const getDb = useCallback(() => latest.current, [])

  const dismissToast = useCallback((id: number) => setToasts((t) => t.filter((x) => x.id !== id)), [])

  const toast = useCallback(
    (text: string, kind: ToastKind = 'info', action?: Toast['action']) => {
      const id = nextToast.current++
      setToasts((t) => [...t.slice(-3), { id, kind, text, action }])
      setTimeout(() => dismissToast(id), action ? 9000 : 5000)
    },
    [dismissToast],
  )

  const rows = useMemo(() => buildRows(db), [db])

  const value = useMemo<StoreValue>(
    () => ({ db, ready, loadError, rows, update, getDb, replaceDb, toasts, toast, dismissToast }),
    [db, ready, loadError, rows, update, getDb, replaceDb, toasts, toast, dismissToast],
  )
  return <StoreContext.Provider value={value}>{children}</StoreContext.Provider>
}

export function useStore(): StoreValue {
  const v = useContext(StoreContext)
  if (!v) throw new Error('StoreProvider eksik')
  return v
}
