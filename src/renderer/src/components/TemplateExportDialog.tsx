// Belgeler › Excel › dönüştürücü şablonu (İşletme Gider / İşletme Satışlar Şablonu): listedeki alışlar / satışlar şablona yazılır.
// Kaydetmeden önce kaç belgenin yazılacağı, KDV oranı toplamları ve kontrol edilecekler gösterilir. Kurallar core/templateExport.ts.

import { useMemo, useState, type ReactNode } from 'react'
import { safeSegment } from '../../../core/archive'
import type { Converter } from '../../../core/convert'
import { formatRate, formatTr } from '../../../core/money'
import type { Row } from '../../../core/report'
import { buildTemplateExport, templateExportFileName } from '../../../core/templateExport'
import { api } from '../api'
import { celebrate } from '../blerp'
import { periodLabel } from '../format'
import { IconCheck, IconExcel, IconInfo, IconWarn } from '../icons'
import { useStore } from '../store'
import { Button, Modal } from './ui'

export function TemplateExportDialog({
  converter,
  rows,
  clientName,
  period,
  onClose,
}: {
  converter: Converter
  /** Listede görünen belgeler (filtreye göre) */
  rows: Row[]
  /** Seçili mükellef (dosya adı için) */
  clientName?: string
  /** Seçili dönem (YYYY-MM); yoksa belgelerde en çok görülen dönem */
  period?: string
  onClose: () => void
}) {
  const { toast } = useStore()
  const result = useMemo(() => buildTemplateExport(converter, rows), [converter, rows])
  const [saving, setSaving] = useState(false)
  const month = period ?? result.period
  const fileName = `${clientName ? `${safeSegment(clientName, 48)} - ` : ''}${templateExportFileName(converter)}.xlsx`
  const side = converter.kind === 'purchase' ? 'alış' : 'satış'
  const otherSide = converter.kind === 'purchase' ? 'satış' : 'alış'
  const warns = result.issues.filter((i) => i.level === 'warn')
  const infos = result.issues.filter((i) => i.level === 'info')
  const totalBase = result.totals.reduce((s, t) => s + t.base, 0)
  const totalVat = result.totals.reduce((s, t) => s + t.vat, 0)

  const save = async () => {
    setSaving(true)
    try {
      const path = await api.saveSheet(result.sheet, fileName)
      if (!path) return
      toast(`Excel kaydedildi: ${path.split(/[\\/]/).pop()}`, 'success', { label: 'Aç', run: () => void api.openPath(path) })
      celebrate()
      onClose()
    } catch (err) {
      toast(`Excel yazılamadı: ${(err as Error).message} (dosya Excel'de açık olabilir)`, 'error')
    } finally {
      setSaving(false)
    }
  }

  const issueLine = (i: (typeof result.issues)[number], n: number, icon: ReactNode) => (
    <div key={n}>
      {icon}
      <span>
        <span className="mono">{i.no || '—'}</span> · {i.party}: {i.text}
      </span>
    </div>
  )

  return (
    <Modal
      title={`Excel: ${converter.exportName}`}
      onClose={onClose}
      width={720}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Vazgeç
          </Button>
          <Button variant="primary" icon={<IconExcel />} onClick={() => void save()} disabled={!result.sheet.rows.length || saving}>
            {saving ? 'Kaydediliyor…' : 'Excel olarak kaydet'}
          </Button>
        </>
      }
    >
      <div className="template-export">
        <p className="muted small">
          Listedeki {side} belgeleri Araçlar › Excel dönüştürücü › {converter.name} ile aynı şablona yazılır: {converter.notes}
        </p>
        <div className="convert-stats">
          <div className="stat-box">
            <strong>{result.docs.toLocaleString('tr-TR')}</strong>
            <span>{side} belgesi</span>
          </div>
          <div className="stat-box">
            <strong>{result.sheet.rows.length.toLocaleString('tr-TR')}</strong>
            <span>satır (KDV oranı başına)</span>
          </div>
          <div className="stat-box">
            <strong>{month ? periodLabel(month) : '—'}</strong>
            <span>dönem</span>
          </div>
        </div>

        {(result.otherSide > 0 || result.unknownSide > 0 || result.empty > 0 || result.clients > 1) && (
          <div className="issues issues-info">
            {result.otherSide > 0 && (
              <div>
                <IconInfo size={13} />
                <span>
                  Listedeki {result.otherSide.toLocaleString('tr-TR')} {otherSide} belgesi bu şablona yazılmaz.
                </span>
              </div>
            )}
            {result.unknownSide > 0 && (
              <div>
                <IconInfo size={13} />
                <span>{result.unknownSide.toLocaleString('tr-TR')} belge mükellefe atanmamış (alış mı satış mı belli değil): yazılmadı.</span>
              </div>
            )}
            {result.empty > 0 && (
              <div>
                <IconInfo size={13} />
                <span>{result.empty.toLocaleString('tr-TR')} belgede tutar yok: yazılmadı.</span>
              </div>
            )}
            {result.clients > 1 && (
              <div>
                <IconWarn size={13} />
                <span>Belgeler {result.clients} ayrı mükellefin; şablon tek mükellef içindir. Önce mükellef seçebilirsiniz.</span>
              </div>
            )}
          </div>
        )}

        {result.sheet.rows.length > 0 && (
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
        )}

        <div>
          <h3 className="template-export-head">
            Kontrol edilecekler <span className="small muted">({warns.length + infos.length})</span>
          </h3>
          {warns.length + infos.length === 0 ? (
            <p className="muted small">
              <IconCheck size={13} /> Uyarı yok.
            </p>
          ) : (
            <div className="convert-issues">
              {warns.length > 0 && <div className="issues issues-warn">{warns.map((i, n) => issueLine(i, n, <IconWarn size={13} />))}</div>}
              {infos.length > 0 && <div className="issues issues-info">{infos.map((i, n) => issueLine(i, n, <IconInfo size={13} />))}</div>}
            </div>
          )}
        </div>
        {!result.sheet.rows.length && <p className="report-warn small">Listede bu şablona yazılacak {side} belgesi yok.</p>}
      </div>
    </Modal>
  )
}
