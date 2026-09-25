import { useImporter } from '../importer'
import { IconBriefcase, IconCheck, IconWarn } from '../icons'
import { useStore } from '../store'
import { Button, Modal } from './ui'

export function ImportDialog() {
  const { state, close } = useImporter()
  const { db } = useStore()
  if (!state || state.quiet) return null
  const clientName = state.clientId && db.settings.clients.find((c) => c.id === state.clientId)?.name
  const pct = state.total ? Math.round((state.done / state.total) * 100) : 0
  const withProblems = state.outcomes.filter((o) => o.error || o.problems.length || o.invoices === 0)
  const seconds = state.finishedAt && state.startedAt ? ((state.finishedAt - state.startedAt) / 1000).toFixed(1) : undefined

  return (
    <Modal
      title={state.running ? 'Dosyalar okunuyor…' : 'İçe aktarma tamamlandı'}
      onClose={state.running ? undefined : close}
      width={620}
      footer={!state.running && <Button variant="primary" onClick={close}>Tamam</Button>}
    >
      {clientName && (
        <p className="import-client">
          <IconBriefcase size={14} /> Mükellef: <strong>{clientName}</strong>{' '}
          <span className="muted small">(fişler ve VKN/TCKN'si hiçbir mükellefle eşleşmeyen belgeler buna atanır)</span>
        </p>
      )}
      {state.total === 0 && <p className="muted">Seçilen konumda PDF, XML veya ZIP dosyası bulunamadı.</p>}
      {state.total > 0 && (
        <>
          <div className="progress">
            <div className="progress-bar" style={{ width: `${state.running ? pct : 100}%` }} />
          </div>
          <div className="progress-meta">
            <span>
              {state.done} / {state.total} dosya
              {seconds && ` · ${seconds} sn`}
            </span>
            {state.running && state.current && (
              <span className="ellipsis" title={state.current}>
                {state.current}
                {state.page && state.page.total > 1 && ` (sayfa ${state.page.page}/${state.page.total})`}
              </span>
            )}
          </div>
          {state.running && state.phase && (
            <p className="muted small phase-line">
              <span className="spinner" /> {state.phase}
            </p>
          )}
        </>
      )}

      {!state.running && state.stats && (
        <div className="import-stats">
          <div className="stat-box stat-good">
            <strong>{state.stats.added}</strong>
            <span>yeni belge</span>
          </div>
          <div className="stat-box">
            <strong>{state.stats.updated}</strong>
            <span>güncellendi</span>
          </div>
          <div className="stat-box">
            <strong>{state.stats.duplicates}</strong>
            <span>zaten kayıtlı</span>
          </div>
          <div className={`stat-box ${withProblems.length ? 'stat-warn' : ''}`}>
            <strong>{withProblems.length}</strong>
            <span>sorunlu dosya</span>
          </div>
        </div>
      )}

      {!state.running && state.batchId && state.total > 0 && (
        <p className="muted small">Yüklenen belgeler listede “Son yükleme” olarak açıldı; kenar çubuğundan da ulaşabilirsiniz.</p>
      )}
      {!state.running && state.outcomes.some((o) => o.reread) && (
        <p className="muted small">
          {state.outcomes.reduce((s, o) => s + (o.reread ?? 0), 0)} fiş büyük boyutta yeniden okundu (Ayarlar › Fiş okuma).
        </p>
      )}
      {!state.running && withProblems.length > 0 && (
        <div className="problem-list">
          {withProblems.map((o) => (
            <div key={o.path} className="problem">
              <IconWarn size={14} />
              <div>
                <div className="problem-file">{o.fileName}</div>
                {o.error && <div className="problem-msg">{o.error}</div>}
                {!o.error && o.invoices === 0 && !o.problems.length && <div className="problem-msg">Fatura bulunamadı</div>}
                {o.problems.map((p, i) => (
                  <div key={i} className="problem-msg">
                    {p}
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}
      {!state.running && state.total > 0 && withProblems.length === 0 && (
        <p className="ok-line">
          <IconCheck size={14} /> Tüm dosyalar sorunsuz okundu.
        </p>
      )}
    </Modal>
  )
}
