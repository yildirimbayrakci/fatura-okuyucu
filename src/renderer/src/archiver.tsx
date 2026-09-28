// Belgeler klasörü (arka plan): belgeler değiştikçe dosyaları toplar ve yerleştirir. Plan core/archive'da (saf), dosya işlemleri
// ana süreçte. Yeni yüklenenler kendiliğinden toplanır; eski yüklemeler yalnız "Belgeleri Aphos klasörüne topla" ile.
// Belgenin mükellefi / dönemi / tarihi değişince dosyası da taşınır; silinen belgenin dosyası Belgeler\_Silinenler'e gider.

import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import { applyArchiveResults, planArchive, releasedFiles, relinkGroup } from '../../core/archive'
import { buildRows, type Row } from '../../core/report'
import type { Invoice } from '../../core/types'
import type { ArchiveInfo } from '../../shared/api'
import { api } from './api'
import { ask } from './components/dialogs'
import { useStore } from './store'

/** Başarısız işlem bu kadar sonra yeniden denenir (ör. dosya başka programda açık). */
const RETRY_MS = 5 * 60_000
const BATCH = 50

export interface ArchiveStatus {
  busy: boolean
  /** Henüz Belgeler'de olmayan eski yüklemeler (dosya grubu) */
  pendingOld: number
  /** Son turlarda başarısız olan dosyalar */
  failed: number
  lastError?: string
  /** "Topla" sürerken */
  progress?: { done: number }
}

interface ArchiverValue {
  info?: ArchiveInfo
  enabled: boolean
  status: ArchiveStatus
  /** Eski yüklemelerin dosyalarını da Belgeler'e toplar */
  collectOld: () => Promise<{ stored: number; failed: number }>
  /** Belgeleri siler; artık hiçbir belgenin kullanmadığı dosyaları _Silinenler'e taşır */
  removeInvoices: (keep: (inv: Invoice) => boolean) => void
  /** Kaybolan dosyayı yeni yoluyla bağlar */
  relink: (inv: Invoice, path: string) => void
}

const ArchiverContext = createContext<ArchiverValue | null>(null)

export function ArchiverProvider({ children }: { children: ReactNode }) {
  const { db, ready, loadError, update, getDb, toast } = useStore()
  const [info, setInfo] = useState<ArchiveInfo>()
  const [status, setStatus] = useState<ArchiveStatus>({ busy: false, pendingOld: 0, failed: 0 })
  const running = useRef(false)
  const again = useRef(false)
  const backoff = useRef(new Map<string, number>())
  const enabled = !!info && ready && !loadError && !db.settings.archive?.off

  useEffect(() => {
    api.archiveInfo().then(setInfo).catch(() => undefined)
  }, [])

  // İlk açılış: bu andan sonra yüklenenler kendiliğinden toplanır (eskiler istenince)
  useEffect(() => {
    if (!enabled || db.settings.archive?.since) return
    update((d) => ({ ...d, settings: { ...d.settings, archive: { ...d.settings.archive, since: new Date().toISOString() } } }))
  }, [enabled, db.settings.archive?.since, update])

  /** Bir tur ya da (includeOld) hepsi bitene kadar: plan -> ana süreç -> sonuçları belgelere yaz. */
  const runPass = useCallback(
    async (includeOld: boolean, onProgress?: (n: number) => void) => {
      if (!info) return { stored: 0, failed: 0 }
      const done = new Set<string>()
      let stored = 0
      let failed = 0
      let lastError: string | undefined
      let pendingOld = 0
      for (;;) {
        const d = getDb()
        const now = Date.now()
        const plan = planArchive(d, buildRows(d), {
          root: info.root,
          since: d.settings.archive?.since,
          includeOld,
          limit: BATCH,
          skip: (id) => done.has(id) || (backoff.current.get(id) ?? 0) > now,
        })
        pendingOld = plan.pendingOld
        const results = plan.actions.length ? await api.archiveApply(plan.actions) : []
        if (plan.actions.length || plan.fixes.length) update((cur) => applyArchiveResults(cur, plan, results, info.root))
        for (const r of results) {
          done.add(r.id)
          if (r.ok) {
            stored++
            backoff.current.delete(r.id)
          } else {
            failed++
            lastError = r.error
            backoff.current.set(r.id, Date.now() + RETRY_MS)
          }
        }
        onProgress?.(stored + failed)
        if (!plan.actions.length) break
        // Belgeler güncellensin (sonraki plan yeni yolları görsün)
        await new Promise((r) => setTimeout(r, 30))
      }
      setStatus((s) => ({ ...s, pendingOld: includeOld ? 0 : pendingOld, failed: backoff.current.size, lastError: lastError ?? s.lastError }))
      return { stored, failed }
    },
    [info, getDb, update],
  )

  const tick = useCallback(async () => {
    if (running.current) {
      again.current = true
      return
    }
    running.current = true
    setStatus((s) => ({ ...s, busy: true }))
    try {
      do {
        again.current = false
        await runPass(false)
      } while (again.current)
    } catch (err) {
      setStatus((s) => ({ ...s, lastError: (err as Error).message }))
    } finally {
      running.current = false
      setStatus((s) => ({ ...s, busy: false }))
    }
  }, [runPass])

  // Belgeler ya da mükellefler değiştikçe (içe aktarma, atama, dönem, tarih düzeltme, unvan) kısa bir gecikmeyle
  useEffect(() => {
    if (!enabled) return
    const t = setTimeout(() => void tick(), 1500)
    return () => clearTimeout(t)
  }, [db.invoices, db.settings.clients, db.settings.archive, enabled, tick])

  const collectOld = useCallback(async () => {
    while (running.current) await new Promise((r) => setTimeout(r, 200))
    running.current = true
    setStatus((s) => ({ ...s, busy: true, progress: { done: 0 } }))
    try {
      return await runPass(true, (n) => setStatus((s) => ({ ...s, progress: { done: n } })))
    } finally {
      running.current = false
      setStatus((s) => ({ ...s, busy: false, progress: undefined }))
    }
  }, [runPass])

  const removeInvoices = useCallback(
    (keep: (inv: Invoice) => boolean) => {
      const prev = getDb()
      const next = { ...prev, invoices: prev.invoices.filter(keep) }
      update((d) => ({ ...d, invoices: d.invoices.filter(keep) }))
      const items = releasedFiles(prev, next)
      if (items.length && info)
        void api
          .archiveTrash(items)
          .then((n) => n && toast(`${n} dosya Belgeler\\_Silinenler klasörüne taşındı`, 'info'))
          .catch((err: Error) => toast(`Dosyalar taşınamadı: ${err.message}`, 'error'))
    },
    [getDb, update, info, toast],
  )

  const relink = useCallback(
    (inv: Invoice, path: string) => {
      if (!info) return
      update((d) => relinkGroup(d, inv, path, info.root))
    },
    [info, update],
  )

  return (
    <ArchiverContext.Provider value={{ info, enabled, status, collectOld, removeInvoices, relink }}>{children}</ArchiverContext.Provider>
  )
}

export function useArchiver(): ArchiverValue {
  const v = useContext(ArchiverContext)
  if (!v) throw new Error('ArchiverProvider eksik')
  return v
}

/**
 * Belgeleri listeden siler (onay sorar; çekmecedeki çöp kutusu, toplu işlem çubuğu, Delete tuşu). Kapatılmış dönemdeki belgeler
 * atlanır; Belgeler klasöründeki dosyalar _Silinenler'e taşınır (hiçbir şey kalıcı silinmez). Silme yapıldıysa true.
 */
export function useDeleteDocuments(): (rows: Row[]) => Promise<boolean> {
  const { removeInvoices } = useArchiver()
  const { toast } = useStore()
  return useCallback(
    async (rows: Row[]) => {
      // İki mükellef arasındaki belge iki satırdır; satırlardan biri kilitliyse belge silinmez
      const lockedKeys = new Set(rows.filter((r) => r.locked).map((r) => r.inv.key))
      const docs = [...new Map(rows.filter((r) => !lockedKeys.has(r.inv.key)).map((r) => [r.inv.key, r.inv])).values()]
      if (!docs.length) {
        toast(rows.length > 1 ? 'Seçili belgelerin hepsi kapatılmış dönemde; silinemez' : 'Kapatılmış dönemdeki belge silinemez', 'error')
        return false
      }
      const one = docs.length === 1
      const what = one ? `${docs[0].no || 'Numarasız'} numaralı belge` : `${docs.length} belge`
      const skipped = lockedKeys.size ? ` ${lockedKeys.size} belge kapatılmış dönemde olduğu için silinmez.` : ''
      const files = docs.some((i) => i.source.stored)
        ? `Belgeler klasöründeki ${one ? 'dosyası' : 'dosyaları'} _Silinenler klasörüne taşınır.`
        : `${one ? 'Dosyanın' : 'Dosyaların'} kendisi silinmez.`
      const ok = await ask({ title: one ? 'Belgeyi sil' : 'Belgeleri sil', message: `${what} listeden silinsin mi?${skipped}\n${files}`, ok: 'Sil', danger: true })
      if (!ok) return false
      const keys = new Set(docs.map((i) => i.key))
      removeInvoices((i) => !keys.has(i.key))
      if (!one) toast(`${docs.length} belge silindi`, 'success')
      return true
    },
    [removeInvoices, toast],
  )
}
