// Araçlar › Excel dönüştürücü: bir sistemden indirilen Excel'i başka bir programın şablonuna çevirir. Dönüşüm kuralları
// core/convert.ts'te; burada dosya seçme / bırakma, önizleme (toplamlar, uyarılar, satırlar) ve kaydetme. Dosya başka türde bir
// listeyse (satış listesi gider dönüşümüne bırakıldı gibi) uygun dönüşüme kendiliğinden geçilir.

import { useCallback, useEffect, useMemo, useState } from 'react'
import { safeSegment } from '../../../core/archive'
import { CONVERTERS, listKind, type Converter, type ConvertResult, type SheetCell } from '../../../core/convert'
import { formatRate, formatTr } from '../../../core/money'
import { displayName } from '../../../core/nameCase'
import type { SheetFile } from '../../../shared/api'
import { api } from '../api'
import { celebrate } from '../blerp'
import { Button, PageHeader, Pager, usePaged } from '../components/ui'
import { periodLabel } from '../format'
import { IconCheck, IconExcel, IconInfo, IconUpload, IconWarn } from '../icons'
import { useStore } from '../store'

/** App bu sayfadayken pencereye bırakılan dosyaları içe aktarmak yerine bu olayla buraya yollar (detail: yollar). */
export const TOOL_DROP_EVENT = 'aphos:tool-drop'

const PAGE_SIZE = 100

function cellShow(v: SheetCell, money: boolean): string {
  if (v === null) return ''
  if (typeof v === 'number') return money ? formatTr(v) : formatRate(v)
  return v
}

export function ToolsPage() {
  const { db, toast } = useStore()
  const [converterId, setConverterId] = useState(CONVERTERS[0].id)
  const converter = CONVERTERS.find((c) => c.id === converterId) ?? CONVERTERS[0]
  const [loaded, setLoaded] = useState<{ file: SheetFile; result: ConvertResult } | null>(null)
  const [error, setError] = useState<string>()
  const [busy, setBusy] = useState(false)
  const [saved, setSaved] = useState<string>()

  const convert = useCallback(
    (file: SheetFile, conv: Converter) => {
      setError(undefined)
      setSaved(undefined)
      try {
        setLoaded({ file, result: conv.convert(file.rows) })
      } catch (err) {
        setError((err as Error).message)
        setLoaded(null)
      }
    },
    [],
  )

  const load = useCallback(
    async (path?: string) => {
      setBusy(true)
      setError(undefined)
      try {
        const file = await api.openSheet(path)
        if (!file) return
        // Seçili dönüşüm bu tür liste için değilse uygun olana geçilir
        const kind = listKind(file.rows)
        const conv = (kind && kind !== converter.kind && CONVERTERS.find((c) => c.kind === kind)) || converter
        if (conv !== converter) {
          setConverterId(conv.id)
          toast(`Dosya ${kind === 'sales' ? 'satış' : 'gelen fatura'} listesi olarak tanındı: ${conv.name} seçildi`, 'info')
        }
        convert(file, conv)
      } catch (err) {
        setError((err as Error).message)
        setLoaded(null)
      } finally {
        setBusy(false)
      }
    },
    [converter, convert, toast],
  )

  useEffect(() => {
    const onDrop = (e: Event) => {
      const paths = (e as CustomEvent<string[]>).detail ?? []
      const xlsx = paths.find((p) => /\.xlsx$/i.test(p))
      if (xlsx) void load(xlsx)
      else toast('Yalnız Excel (.xlsx) dosyası dönüştürülebilir', 'error')
    }
    window.addEventListener(TOOL_DROP_EVENT, onDrop)
    return () => window.removeEventListener(TOOL_DROP_EVENT, onDrop)
  }, [load, toast])

  const result = loaded?.result
  const client = result?.client && db.settings.clients.find((c) => c.taxIds.includes(result.client!.taxId))
  const suggestedName = `${client ? `${safeSegment(client.name, 48)} - ` : ''}${converter.fileName(result?.period)}.xlsx`

  // Önizleme: yalnız dolu sütunlar
  const preview = useMemo(() => {
    if (!result) return { cols: [] as { i: number; header: string; money: boolean }[] }
    const cols = result.sheet.columns
      .map((c, i) => ({ i, header: c.header.replace(/\s+/g, ' ').trim(), money: !!c.numFmt?.includes('0.00') }))
      .filter((c) => result.sheet.rows.some((r) => r[c.i] !== null))
    return { cols }
  }, [result])
  const paged = usePaged(result?.sheet.rows ?? [], PAGE_SIZE, result)

  const warns = result?.issues.filter((i) => i.level === 'warn') ?? []
  const infos = result?.issues.filter((i) => i.level === 'info') ?? []
  const totalBase = result?.totals.reduce((s, t) => s + t.base, 0) ?? 0
  const totalVat = result?.totals.reduce((s, t) => s + t.vat, 0) ?? 0
  const matchesSource =
    !!result && Math.abs(totalBase - result.sourceTotals.base) <= 0.05 && Math.abs(totalVat - result.sourceTotals.vat) <= 0.05

  const save = async () => {
    if (!result) return
    try {
      const path = await api.saveSheet(result.sheet, suggestedName)
      if (!path) return
      setSaved(path)
      toast('Dönüştürülen Excel kaydedildi', 'success', { label: 'Aç', run: () => void api.openPath(path) })
      celebrate()
    } catch (err) {
      toast(`Kaydedilemedi: ${(err as Error).message}`, 'error')
    }
  }

  return (
    <div className="page tools-page">
      <PageHeader
        title="Excel dönüştürücü"
        subtitle="Araçlar · dosyalar bilgisayarınızda işlenir"
        actions={
          <>
            <span className="convert-pick">
              <label className="muted" htmlFor="converter">
                Dönüşüm
              </label>
              <select
                id="converter"
                value={converterId}
                onChange={(e) => {
                  const next = CONVERTERS.find((c) => c.id === e.target.value)
                  if (!next) return
                  setConverterId(next.id)
                  // Yüklü dosya yeni dönüşümle yeniden çevrilir
                  if (loaded) convert(loaded.file, next)
                  else setError(undefined)
                }}
              >
                {CONVERTERS.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </span>
            {result && (
              <>
                <Button icon={<IconUpload />} onClick={() => void load()} disabled={busy}>
                  Başka dosya…
                </Button>
                <Button variant="primary" className="convert-save" icon={<IconExcel />} onClick={() => void save()} disabled={!result.sheet.rows.length}>
                  Excel olarak kaydet
                </Button>
              </>
            )}
          </>
        }
      />

      <p className="page-note">
        <strong>Kaynak:</strong> {converter.from} · <strong>Hedef:</strong> {converter.to}. {converter.notes}
      </p>

      {error && (
        <div className="issues issues-warn">
          <div>
            <IconWarn size={14} /> {error}
          </div>
        </div>
      )}

      {!result ? (
        <div className="empty-drop convert-drop">
          <IconExcel size={40} />
          <h2>Kaynak Excel'i buraya bırakın</h2>
          <p>ya da dosyayı seçin (.xlsx). Seçilen dosya değiştirilmez; yeni dosya kaydederken adını ve yerini siz seçersiniz.</p>
          <Button variant="primary" icon={<IconUpload />} onClick={() => void load()} disabled={busy}>
            {busy ? 'Okunuyor…' : 'Dosya seç…'}
          </Button>
        </div>
      ) : (
        <>
          <section className="sum-cards convert-summary" aria-label="Dönüşüm özeti">
            <div className="sum-card">
              <div className="sum-label">Kaynak dosya</div>
              <div className="sum-value convert-file-name" title={loaded?.file.path}>
                {loaded?.file.fileName}
              </div>
              <div className="sum-sub">
                {result.client ? (
                  <>
                    {client ? displayName(client.name) : displayName(result.client.name) || '—'} ({result.client.taxId})
                    {!client && ' · mükellef listesinde yok'}
                  </>
                ) : (
                  'Mükellef bilgisi yok'
                )}
              </div>
            </div>
            <div className="sum-card">
              <div className="sum-label">Faturalar</div>
              <div className="sum-value">
                {result.invoices.toLocaleString('tr-TR')} <small>fatura</small>
              </div>
              <div className={`sum-sub ${result.skipped ? 'tone-warn' : ''}`}>
                {result.skipped > 0 ? `${result.skipped.toLocaleString('tr-TR')} fatura alınmadı` : 'Hepsi alındı'}
              </div>
            </div>
            <div className="sum-card">
              <div className="sum-label">Şablon satırı</div>
              <div className="sum-value">
                {result.sheet.rows.length.toLocaleString('tr-TR')} <small>satır</small>
              </div>
              <div className="sum-sub">KDV oranı başına bir satır</div>
            </div>
            <div className="sum-card">
              <div className="sum-label">Dönem</div>
              <div className="sum-value">{result.period ? periodLabel(result.period) : '—'}</div>
              <div className="sum-sub">
                {saved ? (
                  <button type="button" className="link-btn" onClick={() => void api.showInFolder(saved)} title={saved}>
                    <IconCheck size={12} /> Kaydedildi · klasörde göster
                  </button>
                ) : (
                  'Henüz kaydedilmedi'
                )}
              </div>
            </div>
          </section>

          <div className="report-grid">
            <div className="report-card">
              <h3>KDV oranı bazında</h3>
              <table className="mini-table">
                <thead>
                  <tr>
                    <th>KDV oranı</th>
                    <th className="num">Matrah</th>
                    <th className="num">KDV</th>
                  </tr>
                </thead>
                <tbody>
                  {result.totals.map((t) => (
                    <tr key={t.rate}>
                      <td>%{formatRate(t.rate)}</td>
                      <td className="num">{formatTr(t.base)}</td>
                      <td className="num">{formatTr(t.vat)}</td>
                    </tr>
                  ))}
                  <tr className="total-row">
                    <td>Toplam</td>
                    <td className="num">{formatTr(totalBase)}</td>
                    <td className="num">{formatTr(totalVat)}</td>
                  </tr>
                </tbody>
              </table>
              {matchesSource ? (
                <p className="muted small report-note convert-check">
                  <IconCheck size={13} /> Kaynak dosyadaki "Vergiler Hariç Tutar" ve "KDV Toplamı" toplamlarıyla aynı.
                </p>
              ) : (
                <p className="report-warn small">
                  <IconWarn size={14} /> Kaynaktaki toplamlar farklı: matrah {formatTr(result.sourceTotals.base)}, KDV {formatTr(result.sourceTotals.vat)}.
                  Uyarılara bakın.
                </p>
              )}
            </div>
            <div className="report-card">
              <h3>
                Kontrol edilecekler <span className="small">({warns.length + infos.length})</span>
              </h3>
              {warns.length + infos.length === 0 ? (
                <p className="muted small">
                  <IconCheck size={13} /> Uyarı yok.
                </p>
              ) : (
                <div className="convert-issues">
                  {warns.length > 0 && (
                    <div className="issues issues-warn">
                      {warns.map((i, n) => (
                        <div key={n}>
                          <IconWarn size={13} />
                          <span>
                            <span className="mono">Satır {i.row}</span>
                            {i.no && <span className="mono"> · {i.no}</span>}: {i.text}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                  {infos.length > 0 && (
                    <div className="issues issues-info">
                      {infos.map((i, n) => (
                        <div key={n}>
                          <IconInfo size={13} />
                          <span>
                            <span className="mono">Satır {i.row}</span>
                            {i.no && <span className="mono"> · {i.no}</span>}: {i.text}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>

          <div className="table-wrap table-flat convert-preview">
            <table className="grid">
              <thead>
                <tr>
                  {preview.cols.map((c) => (
                    <th key={c.i} className={c.money ? 'num' : undefined}>
                      {c.header}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {paged.slice.map((row, n) => (
                  <tr key={paged.from + n}>
                    {preview.cols.map((c) => (
                      <td key={c.i} className={c.money || typeof row[c.i] === 'number' ? 'num' : undefined}>
                        {cellShow(row[c.i], c.money)}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Pager paged={paged} />
        </>
      )}
    </div>
  )
}
