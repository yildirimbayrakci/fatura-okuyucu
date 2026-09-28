// Ayarlar › Belge dosyaları ve Gelen kutusu: Belgeler klasörünün durumu, eski yüklemeleri toplama, dosya denetimi.

import { useMemo, useState } from 'react'
import { baseOf, groupKey, TRASH_FOLDER } from '../../../core/archive'
import { api } from '../api'
import { useArchiver } from '../archiver'
import { IconFolder, IconInbox, IconRefresh, IconUpload } from '../icons'
import { useStore } from '../store'
import { ask } from './dialogs'
import { Button } from './ui'

function sizeText(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024)).toLocaleString('tr-TR')} KB`
  if (bytes < 1024 ** 3) return `${(bytes / 1024 / 1024).toLocaleString('tr-TR', { maximumFractionDigits: 1 })} MB`
  return `${(bytes / 1024 ** 3).toLocaleString('tr-TR', { maximumFractionDigits: 2 })} GB`
}

interface CheckResult {
  missing: { file: string; key: string }[]
  orphans: string[]
}

export function ArchivePanel() {
  const { db, update, getDb, toast } = useStore()
  const { info, enabled, status, collectOld, relink } = useArchiver()
  const [busy, setBusy] = useState('')
  const [check, setCheck] = useState<CheckResult>()

  const counts = useMemo(() => {
    const stored = new Set<string>()
    const old = new Set<string>()
    for (const inv of db.invoices) {
      if (!inv.source?.file) continue
      if (inv.source.stored) stored.add(inv.source.stored.rel)
      else old.add(groupKey(inv))
    }
    return { stored: stored.size, old: old.size }
  }, [db.invoices])

  const setArchiveOff = (off: boolean) =>
    update((d) => {
      const { off: _off, ...rest } = d.settings.archive ?? {}
      return { ...d, settings: { ...d.settings, archive: off ? { ...rest, off: true } : rest } }
    })

  /** Eski yüklemeler: önce önizleme (kaç dosya, ne kadar yer, kaçı bulunamadı), onaylanınca kopyalanır. */
  const collect = async () => {
    const d = getDb()
    const groups = new Map<string, string>()
    for (const inv of d.invoices) if (inv.source?.file && !inv.source.stored) groups.set(groupKey(inv), inv.source.file)
    const files = [...new Set(groups.values())]
    if (!files.length) return toast('Toplanacak dosya yok: hepsi Belgeler klasöründe', 'info')
    setBusy('Dosyalar denetleniyor…')
    const probe = await api.archiveProbe(files).finally(() => setBusy(''))
    const found = probe.filter((p) => p.exists)
    const total = found.reduce((s, p) => s + p.size, 0)
    const missing = files.length - found.length
    if (!found.length) return toast(`${files.length} dosyanın hiçbiri yerinde değil; Dosyaları denetle ile bulmayı deneyin`, 'error')
    const ok = await ask({
      title: 'Belgeleri topla',
      message:
        `${found.length.toLocaleString('tr-TR')} dosya (${sizeText(total)}) Belgeler klasörüne kopyalanacak (telefondan / portaldan gelenler taşınır).` +
        `${missing ? `\n${missing} dosya yerinde olmadığı için atlanacak.` : ''}\nAsıl dosyalarınıza dokunulmaz.`,
      ok: 'Topla',
    })
    if (!ok) return
    const r = await collectOld()
    toast(`${r.stored} dosya Belgeler klasörüne alındı${r.failed ? ` · ${r.failed} dosya alınamadı` : ''}`, r.failed ? 'error' : 'success')
  }

  /** Dosyası yerinde olmayan belgeler ve hiçbir belgenin kullanmadığı dosyalar. */
  const runCheck = async () => {
    setBusy('Dosyalar denetleniyor…')
    try {
      const d = getDb()
      const byFile = new Map<string, string>()
      for (const inv of d.invoices) if (inv.source?.file && !byFile.has(inv.source.file)) byFile.set(inv.source.file, inv.key)
      const files = [...byFile.keys()]
      const probe = await api.archiveProbe(files)
      const missing = files.filter((_, i) => !probe[i]?.exists).map((file) => ({ file, key: byFile.get(file)! }))
      const used = new Set<string>()
      for (const inv of d.invoices) {
        const s = inv.source?.stored
        if (!s) continue
        used.add(s.rel.toLocaleLowerCase('tr'))
        for (const l of s.links ?? []) used.add(l.toLocaleLowerCase('tr'))
      }
      const orphans = (await api.archiveList()).filter((rel) => !rel.startsWith(`${TRASH_FOLDER}/`) && !used.has(rel.toLocaleLowerCase('tr')))
      setCheck({ missing, orphans })
      if (!missing.length && !orphans.length) toast('Tüm belgelerin dosyası yerinde', 'success')
    } finally {
      setBusy('')
    }
  }

  const findMissing = async () => {
    if (!check) return
    let fixed = 0
    for (const [i, m] of check.missing.entries()) {
      setBusy(`Aranıyor… ${i + 1} / ${check.missing.length}`)
      const inv = getDb().invoices.find((x) => x.key === m.key)
      if (!inv) continue
      const found = await api.archiveLocate({ name: baseOf(m.file), size: inv.source.stored?.size, sha256: inv.source.stored?.sha256 })
      if (found) {
        relink(inv, found)
        fixed++
      }
    }
    setBusy('')
    toast(`${fixed} / ${check.missing.length} dosya bulunup bağlandı`, fixed === check.missing.length ? 'success' : 'info')
    setCheck(undefined)
  }

  const trashOrphans = async () => {
    if (!check?.orphans.length) return
    const sample = check.orphans.slice(0, 8).join('\n')
    const ok = await ask({
      title: 'Kullanılmayan dosyalar',
      message: `Hiçbir belgenin kullanmadığı ${check.orphans.length} dosya Belgeler\\${TRASH_FOLDER} klasörüne taşınsın mı?\n\n${sample}${check.orphans.length > 8 ? '\n…' : ''}`,
      ok: 'Taşı',
    })
    if (!ok) return
    const n = await api.archiveTrash(check.orphans.map((rel) => ({ rel })))
    toast(`${n} dosya ${TRASH_FOLDER} klasörüne taşındı`, 'success')
    setCheck((c) => (c ? { ...c, orphans: [] } : c))
  }

  return (
    <>
      <div className="panel" id="set-dosyalar">
        <h3 className="panel-title">Belge dosyaları</h3>
        <p className="muted">
          İçe aktarılan her dosyanın bir kopyası okunur adla Belgeler klasöründe, mükellef / yıl / ay / Alış-Satış klasörlerinde tutulur:{' '}
          <span className="mono small">{info?.root}</span>. Asıl dosyalarınıza dokunulmaz; telefondan, portaldan ve gelen kutusundan gelenler
          taşınır. Belgenin mükellefi, dönemi ya da tarihi değişince dosyası da ilgili klasöre taşınır; silinen belgenin dosyası{' '}
          <span className="mono small">{TRASH_FOLDER}</span> klasörüne gider. Belgeler klasörünü başka bir diske kopyalayarak yedekleyebilirsiniz.
        </p>
        <label className="check">
          <input type="checkbox" checked={!db.settings.archive?.off} onChange={(e) => setArchiveOff(!e.target.checked)} />
          İçe aktarılan dosyaları Belgeler klasöründe topla
        </label>
        <p className="muted small">
          {counts.stored.toLocaleString('tr-TR')} dosya Belgeler klasöründe
          {counts.old > 0 && ` · ${counts.old.toLocaleString('tr-TR')} dosya henüz değil (bu özellikten önceki yüklemeler)`}
          {status.busy && (status.progress ? ` · ${status.progress.done} dosya işlendi…` : ' · dosyalar yerleştiriliyor…')}
          {status.failed > 0 && ` · ${status.failed} dosya alınamadı (birazdan yeniden denenecek${status.lastError ? `: ${status.lastError}` : ''})`}
        </p>
        <div className="btn-row">
          <Button icon={<IconUpload />} onClick={() => void collect()} disabled={!enabled || !counts.old || status.busy || !!busy}>
            Belgeleri Aphos klasörüne topla
          </Button>
          <Button icon={<IconRefresh />} onClick={() => void runCheck()} disabled={!!busy}>
            Dosyaları denetle
          </Button>
          <Button icon={<IconFolder />} onClick={() => info && void api.openPath(info.root)} disabled={!info}>
            Belgeler klasörünü aç
          </Button>
          {busy && <span className="muted small">{busy}</span>}
        </div>
        {check && (check.missing.length > 0 || check.orphans.length > 0) && (
          <div className="attention archive-check">
            {check.missing.length > 0 && (
              <span className="attention-item">
                <strong>{check.missing.length} dosya</strong> yerinde değil (taşınmış ya da silinmiş)
                <button type="button" className="link-btn" onClick={() => void findMissing()} disabled={!!busy}>
                  Otomatik bul
                </button>
              </span>
            )}
            {check.orphans.length > 0 && (
              <span className="attention-item">
                Belgeler klasöründe hiçbir belgenin kullanmadığı <strong>{check.orphans.length} dosya</strong>
                <button type="button" className="link-btn" onClick={() => void trashOrphans()}>
                  {TRASH_FOLDER} klasörüne taşı
                </button>
              </span>
            )}
          </div>
        )}
      </div>

      <div className="panel" id="set-gelen">
        <h3 className="panel-title">Gelen kutusu</h3>
        <p className="muted">
          Gezgin'de <span className="mono small">{info?.inboxRoot}</span> klasörüne yapıştırılan dosyalar kendiliğinden içe aktarılır. Mükellefin
          klasörüne (ör. <span className="mono small">ACME LTD (1234567890)</span>) konan dosyalar o mükellefe atanır; klasörü Belgeler sayfasındaki{' '}
          <strong>Yükle › Gelen kutusu klasörü</strong> oluşturur. Okunamayan dosyalar <span className="mono small">_Okunamadı</span>, zaten kayıtlı
          olanlar <span className="mono small">_Zaten kayıtlı</span> alt klasörüne alınır.
        </p>
        <label className="check">
          <input
            type="checkbox"
            checked={db.settings.inbox !== 'off'}
            onChange={(e) => update((d) => ({ ...d, settings: { ...d.settings, inbox: e.target.checked ? undefined : 'off' } }))}
          />
          Gelen kutusunu izle
        </label>
        <div className="btn-row">
          <Button icon={<IconInbox />} onClick={() => void api.inboxOpen()}>
            Gelen kutusunu aç
          </Button>
        </div>
      </div>
    </>
  )
}
