// Dosya içe aktarma akışı: yolları aç -> (mükellef seçilmemişse sor) -> oku -> (fotoğrafsa OCR; araç satış sözleşmesiyse
// ayrıca belge no damgasının mavi mürekkep okuması) -> worker'da işle ->
// veritabanına birleştir -> "Son yükleme" partisi olarak göster.
// Telefondan / portaldan gelenler "sessiz" modda (pencere açmadan) sıraya alınıp işlenir; bildirimdeki "Göster" partiyi açar.

import { createContext, useCallback, useContext, useRef, useState, type ReactNode } from 'react'
import { mergeIntoDb, type MergeStats } from '../../core/db'
import { addBatch, type BatchOrigin, type ImportBatch } from '../../core/importBatch'
import { parseReceiptsFromOcr } from '../../core/receipt'
import { isA4EInvoice } from '../../core/receipt/docLines'
import { regionsToRefine } from '../../core/receipt/refine'
import type { Invoice } from '../../core/types'
import { isVehicleContract, stampRegion } from '../../core/vehicle'
import { api } from './api'
import { celebrate } from './blerp'
import { ClientPickDialog } from './components/ClientPickDialog'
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
  /** Bu içe aktarmanın düştüğü "Son yükleme" partisi */
  batchId?: string
  /** Arka plandaki işin kaynağı (bekleme yazısı için) */
  origin?: RunOptions['origin']
}

export interface RunOptions {
  /** Arka planda (pencere açmadan) işle: telefondan / portaldan gelenler. */
  quiet?: boolean
  clientId?: string
  /** Arka plandaki bildirimin metni ve partilerin birleşmesi için kaynak */
  origin?: 'phone' | 'portal' | 'inbox'
  /** Mükellef verilmemişse sorulsun mu (sessiz olmayanlarda varsayılan: evet) */
  askClient?: boolean
  /** İş bitince (sıraya alınmış olsa da): sonuç ve bu işin yeni belge anahtarları */
  onDone?: (state: ImportState, newKeys: string[]) => void
}

type Job = { paths: string[]; quiet: boolean; clientId?: string; origin?: RunOptions['origin']; onDone?: RunOptions['onDone'] }

interface ImporterValue {
  state: ImportState | null
  run: (paths: string[], opts?: RunOptions) => Promise<ImportState | null>
  close: () => void
  /** Bu oturumdaki yüklemeler (en yeni başta) */
  batches: ImportBatch[]
  /** Listede gösterilmesi istenen parti (her istekte n değişir) */
  focus: { id: string; n: number } | null
  showBatch: (id: string) => void
}

const ImporterContext = createContext<ImporterValue | null>(null)

const cleanError = (err: unknown) => (err as Error).message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '')

export function ImporterProvider({ children }: { children: ReactNode }) {
  const { update, getDb, toast } = useStore()
  const [state, setState] = useState<ImportState | null>(null)
  const [batches, setBatches] = useState<ImportBatch[]>([])
  const batchesRef = useRef<ImportBatch[]>([])
  const [focus, setFocus] = useState<{ id: string; n: number } | null>(null)
  const [pick, setPick] = useState<{ count: number; resolve: (v: string | null | undefined) => void } | null>(null)
  const busy = useRef(false)
  const waiting = useRef<Job[]>([])

  const showBatch = useCallback((id: string) => setFocus({ id, n: Date.now() }), [])

  const runOnce = useCallback(
    async (paths: string[], quiet: boolean, clientId?: string, origin?: RunOptions['origin']): Promise<{ state: ImportState; keys: string[]; newKeys: string[] }> => {
      const files = await api.expandPaths(paths)
      let s: ImportState = { running: true, quiet, clientId, origin, total: files.length, done: 0, outcomes: [], startedAt: Date.now() }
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
            if (isVehicleContract(ocr.lines)) {
              // Araç satış sözleşmesi: belge no mavi damgadadır; damga bölgesinde yalnız mavi mürekkep okunur.
              const region = stampRegion(ocr)
              let stamp
              if (region) {
                setState((prev) => (prev ? { ...prev, phase: 'Araç satış sözleşmesi: belge no damgası okunuyor…' } : prev))
                try {
                  stamp = (await api.ocrStamp(path, region)).lines
                } catch {
                  // Damga okunamazsa ilk okumadaki satırlarla devam
                }
              }
              r = await processPhoto(path, fileName, await api.readFile(path), ocr, undefined, stamp)
            } else {
              // İkinci okuma (Ayarlar › Fiş okuma): zor okunan fişler tam çözünürlükten büyük boyutta yeniden okunur.
              // Fotoğrafı çekilmiş A4 e-Arşiv / e-Fatura fiş değildir (karekodundan ya da yazılarından okunur); fiş gibi
              // basılmış e-Arşivler parseReceiptsFromOcr'da zaten yok.
              const regions = isA4EInvoice(ocr.lines)
                ? []
                : regionsToRefine(parseReceiptsFromOcr(ocr.lines), getDb().settings.receiptOcr ?? 'fast')
              let refine
              reread = regions.length
              if (regions.length) {
                setState((prev) => (prev ? { ...prev, phase: `${regions.length} fiş büyük boyutta yeniden okunuyor…` } : prev))
                const variants = await api.ocrRegions(path, regions)
                refine = regions.map((region, i) => ({ region, variants: variants[i] ?? [] }))
              }
              setState((prev) => (prev ? { ...prev, phase: 'Fişler ayrıştırılıyor…' } : prev))
              r = await processPhoto(path, fileName, await api.readFile(path), ocr, refine)
            }
          } else {
            r = await processFile(path, fileName, await api.readFile(path), (page, total) =>
              setState((prev) => (prev ? { ...prev, page: { page, total } } : prev)),
            )
          }
          collected.push(...(clientId ? r.invoices.map((inv) => ({ ...inv, clientId: inv.clientId ?? clientId })) : r.invoices))
          outcome = { path, fileName, invoices: r.invoices.length, problems: r.problems, error: r.error, reread }
        } catch (err) {
          outcome = { path, fileName, invoices: 0, problems: [], error: cleanError(err) }
        }
        s = { ...s, done: s.done + 1, outcomes: [...s.outcomes, outcome] }
        setState(s)
      }
      // İstatistik anlık görüntüden; birleştirme saf fonksiyon olduğundan güncellemede tekrar uygulanır.
      const before = new Set(getDb().invoices.map((i) => i.key))
      const stats: MergeStats = mergeIntoDb(getDb().invoices, collected).stats
      update((db) => ({ ...db, invoices: mergeIntoDb(db.invoices, collected).invoices }))
      const keys = [...new Set(collected.map((i) => i.key))]
      return {
        state: { ...s, running: false, current: undefined, phase: undefined, page: undefined, stats, finishedAt: Date.now() },
        keys,
        newKeys: keys.filter((k) => !before.has(k)),
      }
    },
    [update, getDb],
  )

  /** Yüklemeyi "Son yükleme" partilerine ekler; partinin kimliğini döndürür. */
  const record = (job: Job, s: ImportState, keys: string[], newKeys: string[]): string => {
    const origin: BatchOrigin = job.origin ?? 'manual'
    const problems = s.outcomes
      .filter((o) => o.error || o.problems.length || !o.invoices)
      .map((o) => ({ fileName: o.fileName, msg: o.error ?? o.problems[0] ?? 'Belge bulunamadı' }))
    const next = addBatch(batchesRef.current, {
      id: `b${s.startedAt ?? Date.now()}`,
      startedAt: s.startedAt ?? Date.now(),
      updatedAt: s.finishedAt ?? Date.now(),
      clientId: job.clientId,
      origin,
      files: s.total,
      keys,
      newKeys,
      problems,
    })
    batchesRef.current = next
    setBatches(next)
    return next[0].id
  }

  const run = useCallback(
    async (paths: string[], opts: RunOptions = {}): Promise<ImportState | null> => {
      if (!paths.length) return null
      let clientId = opts.clientId
      // Mükellef seçilmemişse sor: bir yüklemedeki dosyaların hepsi aynı mükellefin
      if (!opts.quiet && clientId === undefined && opts.askClient !== false && getDb().settings.clients.length) {
        const files = await api.expandPaths(paths)
        if (files.length) {
          const answer = await new Promise<string | null | undefined>((resolve) => setPick({ count: files.length, resolve }))
          setPick(null)
          if (answer === undefined) return null
          clientId = answer ?? undefined
          paths = files
        }
      }
      const next: Job = { paths, quiet: !!opts.quiet, clientId, origin: opts.origin, onDone: opts.onDone }
      if (busy.current) {
        waiting.current.push(next)
        return null
      }
      busy.current = true
      let last: ImportState | null = null
      try {
        let job: Job | undefined = next
        while (job) {
          const { state: s, keys, newKeys } = await runOnce(job.paths, job.quiet, job.clientId, job.origin)
          const batchId = s.total ? record(job, s, keys, newKeys) : undefined
          last = { ...s, batchId }
          try {
            job.onDone?.(last, newKeys)
          } catch {
            // çağıranın hatası içe aktarmayı durdurmasın
          }
          // Gizli sürpriz (açıksa): yükleme bitti
          if (s.total) celebrate()
          if (s.quiet) {
            // Arka planda (telefondan / portaldan) gelenler: pencere yerine bildirim; "Göster" partiyi açar
            setState(null)
            const bad = s.outcomes.filter((o) => o.error || o.problems.length || !o.invoices).length
            const added = s.stats?.added ?? 0
            const what =
              job.origin === 'portal' ? `Portaldan ${s.total} dosya` : job.origin === 'inbox' ? `Gelen kutusundan ${s.total} dosya` : `Telefondan ${s.total} fotoğraf`
            toast(`${what} okundu: ${added} yeni kayıt${bad ? `, ${bad} sorunlu` : ''}`, bad ? 'error' : 'success', batchId ? { label: 'Göster', run: () => showBatch(batchId) } : undefined)
          } else {
            setState(last)
            // Yüklenenler listede kaybolmasın: liste bu yüklemeye geçer (pencerenin arkasında)
            if (batchId) showBatch(batchId)
          }
          job = waiting.current.shift()
        }
      } finally {
        busy.current = false
      }
      return last
    },
    // record yalnız ref ve setState kullanır
    [runOnce, toast, getDb, showBatch],
  )

  const close = useCallback(() => setState((s) => (s?.running ? s : null)), [])
  const recent = [...new Set(batches.map((b) => b.clientId).filter((id): id is string => !!id))].slice(0, 5)

  return (
    <ImporterContext.Provider value={{ state, run, close, batches, focus, showBatch }}>
      {children}
      {pick && <ClientPickDialog count={pick.count} recent={recent} onPick={(id) => pick.resolve(id)} onCancel={() => pick.resolve(undefined)} />}
    </ImporterContext.Provider>
  )
}

export function useImporter(): ImporterValue {
  const v = useContext(ImporterContext)
  if (!v) throw new Error('ImporterProvider eksik')
  return v
}
