// Dosya içe aktarma akışı: yolları aç -> oku -> (fotoğrafsa OCR) -> worker'da işle -> veritabanına birleştir.
// Telefondan gelen fotoğraflar "sessiz" modda (pencere açmadan) sıraya alınıp işlenir.

import { createContext, useCallback, useContext, useRef, useState, type ReactNode } from 'react'
import { mergeIntoDb, type MergeStats } from '../../core/db'
import { parseReceiptsFromOcr } from '../../core/receipt'
import { regionsToRefine } from '../../core/receipt/refine'
import type { Invoice } from '../../core/types'
import { api } from './api'
import { processFile, processPhoto } from './engine/client'
import { baseName, IMAGE_EXT } from './format'
import { useStore } from './store'

export interface FileOutcome {
  path: string
  fileName: string
  invoices: number
  problems: string[]
  error?: string
  /** İkinci okumaya giren fiş sayısı */
  reread?: number
}

export interface ImportState {
  running: boolean
  quiet: boolean
  total: number
  done: number
  current?: string
  phase?: string
  page?: { page: number; total: number }
  outcomes: FileOutcome[]
  stats?: MergeStats
  startedAt?: number
  finishedAt?: number
  /** Fişlerin ve VKN'si eşleşmeyen belgelerin atanacağı mükellef. */
  clientId?: string
}

export interface RunOptions {
  /** Arka planda (pencere açmadan) işle: telefondan gelenler. */
  quiet?: boolean
  clientId?: string
}

interface ImporterValue {
  state: ImportState | null
  run: (paths: string[], opts?: RunOptions) => Promise<ImportState | null>
  close: () => void
}

const ImporterContext = createContext<ImporterValue | null>(null)

export function ImporterProvider({ children }: { children: ReactNode }) {
  const { update, getDb, toast } = useStore()
  const [state, setState] = useState<ImportState | null>(null)
  const busy = useRef(false)
  const waiting = useRef<{ paths: string[]; quiet: boolean; clientId?: string }[]>([])

  const runOnce = useCallback(
    async (paths: string[], quiet: boolean, clientId?: string): Promise<ImportState> => {
      const files = await api.expandPaths(paths)
      let s: ImportState = { running: true, quiet, clientId, total: files.length, done: 0, outcomes: [], startedAt: Date.now() }
      setState(s)
      const collected: Invoice[] = []
      for (const path of files) {
        const fileName = baseName(path)
        const isPhoto = IMAGE_EXT.test(fileName)
        s = { ...s, current: fileName, page: undefined, phase: isPhoto ? 'Fotoğraftaki yazılar okunuyor (OCR)…' : undefined }
        setState(s)
        let outcome: FileOutcome
        let reread = 0
        try {
          let r
          if (isPhoto) {
            const ocr = await api.ocrImage(path)
            // İkinci okuma (Ayarlar › Fiş okuma): zor okunan fişler tam çözünürlükten büyük boyutta yeniden okunur.
            const regions = regionsToRefine(parseReceiptsFromOcr(ocr.lines), getDb().settings.receiptOcr ?? 'fast')
            let refine
            reread = regions.length
            if (regions.length) {
              setState((prev) => (prev ? { ...prev, phase: `${regions.length} fiş büyük boyutta yeniden okunuyor…` } : prev))
              const variants = await api.ocrRegions(path, regions)
              refine = regions.map((region, i) => ({ region, variants: variants[i] ?? [] }))
            }
            setState((prev) => (prev ? { ...prev, phase: 'Fişler ayrıştırılıyor…' } : prev))
            r = await processPhoto(path, fileName, await api.readFile(path), ocr, refine)
          } else {
            r = await processFile(path, fileName, await api.readFile(path), (page, total) =>
              setState((prev) => (prev ? { ...prev, page: { page, total } } : prev)),
            )
          }
          collected.push(...(clientId ? r.invoices.map((inv) => ({ ...inv, clientId: inv.clientId ?? clientId })) : r.invoices))
          outcome = { path, fileName, invoices: r.invoices.length, problems: r.problems, error: r.error, reread }
        } catch (err) {
          outcome = { path, fileName, invoices: 0, problems: [], error: (err as Error).message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '') }
        }
        s = { ...s, done: s.done + 1, outcomes: [...s.outcomes, outcome] }
        setState(s)
      }
      // İstatistik anlık görüntüden; birleştirme saf fonksiyon olduğundan güncellemede tekrar uygulanır.
      const stats: MergeStats = mergeIntoDb(getDb().invoices, collected).stats
      update((db) => ({ ...db, invoices: mergeIntoDb(db.invoices, collected).invoices }))
      return { ...s, running: false, current: undefined, phase: undefined, page: undefined, stats, finishedAt: Date.now() }
    },
    [update, getDb],
  )

  const run = useCallback(
    async (paths: string[], opts: RunOptions = {}): Promise<ImportState | null> => {
      if (!paths.length) return null
      const quiet = !!opts.quiet
      const clientId = opts.clientId
      if (busy.current) {
        waiting.current.push({ paths, quiet, clientId })
        return null
      }
      busy.current = true
      let last: ImportState | null = null
      try {
        let job: { paths: string[]; quiet: boolean; clientId?: string } | undefined = { paths, quiet, clientId }
        while (job) {
          const s = await runOnce(job.paths, job.quiet, job.clientId)
          last = s
          if (s.quiet) {
            // Arka planda (telefondan) gelenler: pencere yerine bildirim
            setState(null)
            const bad = s.outcomes.filter((o) => o.error || o.problems.length || !o.invoices).length
            const added = s.stats?.added ?? 0
            toast(
              `Telefondan ${s.total} fotoğraf okundu: ${added} yeni kayıt${bad ? `, ${bad} sorunlu` : ''}`,
              bad ? 'error' : 'success',
            )
          } else {
            setState(s)
          }
          job = waiting.current.shift()
        }
      } finally {
        busy.current = false
      }
      return last
    },
    [runOnce, toast],
  )

  const close = useCallback(() => setState((s) => (s?.running ? s : null)), [])

  return <ImporterContext.Provider value={{ state, run, close }}>{children}</ImporterContext.Provider>
}

export function useImporter(): ImporterValue {
  const v = useContext(ImporterContext)
  if (!v) throw new Error('ImporterProvider eksik')
  return v
}
