// Ayarlar: solda bölüm listesi (tıklayınca oraya kayar, kaydırdıkça hangi bölümde olunduğu işaretlenir), sağda düz beyaz kartlar.

import { useCallback, useEffect, useRef, useState } from 'react'
import { normalizeDb } from '../../../core/db'
import type { AppInfo, BackupEntry, StorageInfo } from '../../../shared/api'
import { api } from '../api'
import { useArchiver } from '../archiver'
import { ArchivePanel } from '../components/ArchivePanel'
import { ask } from '../components/dialogs'
import { Button, PageHeader, Segmented } from '../components/ui'
import { IconFolder, IconRefresh, IconTrash, IconUpload } from '../icons'
import { useStore } from '../store'
import { setTheme, useTheme } from '../theme'
import { THEMES, type ThemeId } from '../themes'
import { updateText, useUpdateStatus } from '../update'

/** Bölümler: kartın id'si ve listedeki adı (sırası sayfadaki sırayla aynı) */
const SECTIONS = [
  ['set-gorunum', 'Görünüm'],
  ['set-fis', 'Fiş okuma'],
  ['set-veri', 'Veri'],
  ['set-dosyalar', 'Belge dosyaları'],
  ['set-gelen', 'Gelen kutusu'],
  ['set-yedek', 'Otomatik yedek'],
  ['set-guncelleme', 'Güncelleme'],
  ['set-hakkinda', 'Hakkında'],
] as const

type SectionId = (typeof SECTIONS)[number][0]

/** 12,3 MB */
function sizeText(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024)).toLocaleString('tr-TR')} KB`
  return `${(bytes / 1024 / 1024).toLocaleString('tr-TR', { maximumFractionDigits: 1 })} MB`
}

/** 26.09.2026 09:14 */
function dateTimeText(iso: string): string {
  return new Date(iso).toLocaleString('tr-TR', { dateStyle: 'short', timeStyle: 'short' })
}

export function SettingsPage() {
  const { db, update, replaceDb, flush, suspendSaving, loadError, toast } = useStore()
  const { removeInvoices } = useArchiver()
  const [info, setInfo] = useState<AppInfo>()
  const [storage, setStorage] = useState<StorageInfo>()
  const [backups, setBackups] = useState<BackupEntry[]>([])
  const [pickedBackup, setPickedBackup] = useState('')
  const [busy, setBusy] = useState(false)
  const theme = useTheme()
  const upd = useUpdateStatus()
  const pageRef = useRef<HTMLDivElement>(null)
  const [active, setActive] = useState<SectionId>('set-gorunum')

  const refreshStorage = useCallback(() => {
    api.storageInfo().then(setStorage).catch(() => undefined)
    api.listBackups().then(setBackups).catch(() => undefined)
  }, [])

  useEffect(() => {
    api.appInfo().then(setInfo)
    refreshStorage()
  }, [refreshStorage])

  // Kaydırdıkça etkin bölüm: üst kenarı sayfanın üst üçte birini geçmiş son bölüm
  useEffect(() => {
    const page = pageRef.current
    if (!page) return
    const onScroll = () => {
      const top = page.getBoundingClientRect().top + page.clientHeight / 3
      let current: SectionId = SECTIONS[0][0]
      for (const [id] of SECTIONS) {
        const el = document.getElementById(id)
        if (el && el.getBoundingClientRect().top <= top) current = id
      }
      // En alta inildiyse son bölüm
      if (page.scrollTop + page.clientHeight >= page.scrollHeight - 4) current = SECTIONS[SECTIONS.length - 1][0]
      setActive(current)
    }
    page.addEventListener('scroll', onScroll, { passive: true })
    return () => page.removeEventListener('scroll', onScroll)
  }, [])

  const go = (id: SectionId) => {
    document.getElementById(id)?.scrollIntoView({ block: 'start', behavior: 'smooth' })
    setActive(id)
  }

  const backupNow = async () => {
    setBusy(true)
    try {
      const b = await api.backupNow()
      toast(`Yedek alındı (${sizeText(b.size)})`, 'success')
      refreshStorage()
    } catch (err) {
      toast(`Yedek alınamadı: ${(err as Error).message}`, 'error')
    } finally {
      setBusy(false)
    }
  }

  const restoreAuto = async () => {
    const b = backups.find((x) => x.name === pickedBackup)
    if (!b) return
    const ok = await ask({
      title: 'Yedeği geri yükle',
      message: `${dateTimeText(b.at)} tarihli otomatik yedek geri yüklensin mi?\nŞu anki veriler bu yedekle DEĞİŞTİRİLİR (önce şu anki durumun da yedeği alınır).`,
      ok: 'Geri yükle',
      danger: true,
    })
    if (!ok) return
    setBusy(true)
    await flush()
    suspendSaving(true)
    try {
      await api.restoreBackup(b.name)
      location.reload()
    } catch (err) {
      suspendSaving(!!loadError)
      toast(`Geri yüklenemedi: ${(err as Error).message}`, 'error')
      setBusy(false)
    }
  }

  const backup = async () => {
    const p = await api.exportBackup(db)
    if (p) toast('Yedek kaydedildi', 'success', { label: 'Klasörü aç', run: () => api.showInFolder(p) })
  }

  const restore = async () => {
    const raw = await api.importBackup()
    if (!raw) return
    const next = normalizeDb(raw)
    const ok = await ask({
      title: 'Yedeği geri yükle',
      message: `Yedekte ${next.invoices.length} belge ve ${next.settings.clients.length} mükellef var. Mevcut veriler yedekle DEĞİŞTİRİLSİN mi?`,
      ok: 'Geri yükle',
      danger: true,
    })
    if (!ok) return
    replaceDb(next)
    toast('Yedek geri yüklendi', 'success')
  }

  const clearInvoices = async () => {
    const ok = await ask({
      title: 'Belge listesini temizle',
      message: `${db.invoices.length} belgenin tamamı listeden silinsin mi? Mükellefler, kategoriler, cariler ve ayarlar korunur.\nAsıl dosyalarınız silinmez; Belgeler klasöründeki kopyalar _Silinenler klasörüne taşınır.`,
      ok: 'Tümünü sil',
      danger: true,
    })
    if (!ok) return
    removeInvoices(() => false)
    toast('Belge listesi temizlendi', 'info')
  }

  return (
    <div className="page settings-page" ref={pageRef}>
      <PageHeader title="Ayarlar" subtitle={info ? `Aphos ${info.version}` : undefined} />

      <div className="settings-layout">
        <nav className="settings-nav" aria-label="Ayar bölümleri">
          {SECTIONS.map(([id, label]) => (
            <button key={id} type="button" className={active === id ? 'active' : ''} aria-current={active === id || undefined} onClick={() => go(id)}>
              {label}
            </button>
          ))}
        </nav>

        <div className="settings-body">
          <div className="panel" id="set-gorunum">
            <h3 className="panel-title">Görünüm</h3>
            <div className="theme-row">
              <Segmented<ThemeId> value={theme} onChange={setTheme} options={Object.values(THEMES).map((t) => ({ value: t.id, label: t.name }))} />
              <span className="muted">{THEMES[theme].note}. Komut paletinden (Ctrl+K) de değiştirilebilir.</span>
            </div>
          </div>

          <div className="panel" id="set-fis">
            <h3 className="panel-title">Fiş okuma</h3>
            <p className="muted">
              Soluk, buruşuk ya da küçük çekilmiş fişlerde ikinci okuma: fiş, fotoğrafın tam çözünürlüğünden büyük boyutta yeniden okunur; hâlâ
              kontrollerden geçmezse gölge giderilip soluk baskı koyulaştırılarak bir kez daha okunur. En çok kontrolü geçen okuma kullanılır.
            </p>
            <div className="ocr-modes" role="radiogroup" aria-label="Fiş okuma">
              {(
                [
                  ['fast', 'Hızlı', 'Tek okuma. En hızlısı.'],
                  ['suspicious', 'Şüpheli fişleri yeniden oku (önerilen)', 'Yalnız kontrolleri geçmeyen fişler yeniden okunur; sorunsuz fişlerde ek süre yok.'],
                  ['all', 'Tüm fişleri yeniden oku', 'En doğrusu, en yavaşı (fotoğraf başına yaklaşık 2–3 kat süre).'],
                ] as const
              ).map(([value, label, hint]) => (
                <label key={value} className={`ocr-mode ${(db.settings.receiptOcr ?? 'fast') === value ? 'active' : ''}`}>
                  <input
                    type="radio"
                    name="receiptOcr"
                    checked={(db.settings.receiptOcr ?? 'fast') === value}
                    onChange={() => update((d) => ({ ...d, settings: { ...d.settings, receiptOcr: value === 'fast' ? undefined : value } }))}
                  />
                  <span>
                    <strong>{label}</strong>
                    <span className="muted small">{hint}</span>
                  </span>
                </label>
              ))}
            </div>
            <p className="muted small">
              Yeniden okuma açıkken telefon sayfası fotoğrafları daha büyük gönderir. Her fişte ayrıca “Yüksek kalitede yeniden oku” düğmesi vardır.
            </p>
          </div>

          <div className="panel" id="set-veri">
            <h3 className="panel-title">Veri</h3>
            {storage?.engine === 'json' && (
              <div className="banner banner-subtle">
                <div className="banner-text">
                  Veriler veritabanına taşınamadı ({storage.problem}). Bu sürüm eski veri dosyasıyla çalışmaya devam ediyor; verileriniz korunuyor.
                </div>
              </div>
            )}
            {storage?.engine === 'failed' && (
              <div className="banner banner-error">
                <div className="banner-text">{storage.problem}. Değişiklikler kaydedilmiyor; aşağıdan bir yedeği geri yükleyin.</div>
              </div>
            )}
            <dl className="settings-facts">
              <dt>Veritabanı</dt>
              <dd>
                <span className="mono small">{storage?.path ?? info?.dataFile}</span>
                {storage && <span className="muted"> · {sizeText(storage.sizeBytes)}</span>}
                {storage?.documents != null && <span className="muted"> · {storage.documents.toLocaleString('tr-TR')} belge</span>}
              </dd>
              <dt>Aphos klasörü</dt>
              <dd>
                <span className="mono small">{info?.incomingFolder}</span>
              </dd>
            </dl>
            <p className="muted small">
              Aphos klasöründe telefondan ve portaldan gelen belgeler, Excel raporları ve yedekler durur. Belgeler klasörü kullanılmaz: Windows'un fidye
              yazılımı koruması oraya yazmayı engelleyebilir; bu klasör OneDrive'a da yüklenmez.
              {storage?.migratedAt &&
                ` Eski veri dosyasından ${dateTimeText(storage.migratedAt)} tarihinde taşındı; eski dosya aynı klasörde “.tasindi” ekiyle duruyor.`}
            </p>
            <div className="btn-row">
              <Button icon={<IconFolder />} onClick={() => api.openDataFolder()}>
                Veri klasörünü aç
              </Button>
              <Button icon={<IconFolder />} onClick={() => info && void api.openPath(info.incomingFolder)} disabled={!info}>
                Aphos klasörünü aç
              </Button>
              <Button icon={<IconUpload />} onClick={backup}>
                JSON yedeği al
              </Button>
              <Button onClick={restore}>JSON yedeğinden geri yükle</Button>
            </div>
            <div className="settings-danger">
              <div>
                <strong>Tüm belgeleri temizle</strong>
                <span className="muted small">Mükellefler, kategoriler, cariler ve ayarlar korunur; dosyalar _Silinenler klasörüne taşınır.</span>
              </div>
              <Button variant="danger" icon={<IconTrash />} onClick={clearInvoices} disabled={!db.invoices.length}>
                Temizle
              </Button>
            </div>
          </div>

          <ArchivePanel />

          <div className="panel" id="set-yedek">
            <h3 className="panel-title">Otomatik yedek</h3>
            <p className="muted">
              Her gün ilk açılışta veritabanının sıkıştırılmış bir kopyası alınır. Son 7 günün, 4 haftanın ve 6 ayın yedeği tutulur. Belge dosyaları (PDF,
              fotoğraf) bu yedeğe dahil değildir; onlar için Aphos klasörünü ara sıra başka bir diske kopyalayın.
            </p>
            <dl className="settings-facts">
              <dt>Klasör</dt>
              <dd>
                <span className="mono small">{storage?.backupFolder}</span>
              </dd>
              <dt>Son yedek</dt>
              <dd>{storage?.lastBackup ? `${dateTimeText(storage.lastBackup.at)} · ${sizeText(storage.lastBackup.size)}` : 'henüz yok'}</dd>
            </dl>
            <div className="btn-row">
              <Button icon={<IconUpload />} onClick={backupNow} disabled={busy || storage?.engine !== 'sqlite'}>
                Şimdi yedekle
              </Button>
              <Button icon={<IconFolder />} onClick={() => storage && void api.openPath(storage.backupFolder)} disabled={!storage}>
                Yedekler klasörünü aç
              </Button>
              {backups.length > 0 && (
                <>
                  <select value={pickedBackup} onChange={(e) => setPickedBackup(e.target.value)} aria-label="Geri yüklenecek otomatik yedek">
                    <option value="">Geri yüklenecek yedeği seçin…</option>
                    {backups.map((b) => (
                      <option key={b.name} value={b.name}>
                        {dateTimeText(b.at)} · {sizeText(b.size)}
                      </option>
                    ))}
                  </select>
                  <Button onClick={restoreAuto} disabled={!pickedBackup || busy}>
                    Geri yükle
                  </Button>
                </>
              )}
            </div>
          </div>

          <div className="panel" id="set-guncelleme">
            <h3 className="panel-title">Güncelleme</h3>
            <p className="muted">
              Yeni sürümler GitHub'dan indirilir. Denetlerken yalnız sürüm bilgisi indirilir; hiçbir veri gönderilmez. Kurulu sürümde yeni sürüm arka planda
              iner ve yeniden başlatınca kurulur; verileriniz korunur.
            </p>
            <div className="btn-row">
              <Button
                icon={<IconRefresh />}
                onClick={() => void api.updateCheck()}
                disabled={upd.state === 'checking' || upd.state === 'downloading' || upd.state === 'ready'}
              >
                Güncellemeleri denetle
              </Button>
              {upd.state === 'ready' && (
                <Button variant="primary" onClick={() => void api.updateInstall()}>
                  Yeniden başlat ve güncelle
                </Button>
              )}
              {upd.state === 'available' && upd.portable && <Button onClick={() => void api.openReleasesPage()}>İndirme sayfasını aç</Button>}
              <span className={`muted small ${upd.state === 'error' ? 'error-text' : ''}`}>{updateText(upd, info?.version ?? '')}</span>
            </div>
            <label className="check">
              <input
                type="checkbox"
                checked={db.settings.updateCheck !== 'manual'}
                onChange={(e) => update((d) => ({ ...d, settings: { ...d.settings, updateCheck: e.target.checked ? undefined : 'manual' } }))}
              />
              Açılışta yeni sürüm var mı bak
            </label>
          </div>

          <div className="panel" id="set-hakkinda">
            <h3 className="panel-title">Hakkında</h3>
            <p className="muted">
              Aphos {info?.version} · e-Fatura / e-Arşiv karekodu (GİB Karekod Standardı), PDF metni, UBL-TR XML ve yazar kasa fişi fotoğraflarını okur.
              Güncelleme denetimi dışında internet bağlantısı gerektirmez.
            </p>
          </div>
        </div>
      </div>
    </div>
  )
}
