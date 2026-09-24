import { useEffect, useState } from 'react'
import { normalizeDb } from '../../../core/db'
import type { AppInfo } from '../../../shared/api'
import { api } from '../api'
import { Button, PageHeader, Segmented } from '../components/ui'
import { IconFolder, IconTrash, IconUpload } from '../icons'
import { useStore } from '../store'
import { setThemePref, useTheme, type ThemePref } from '../theme'

export function SettingsPage() {
  const { db, update, replaceDb, toast } = useStore()
  const [info, setInfo] = useState<AppInfo>()
  const theme = useTheme()

  useEffect(() => {
    api.appInfo().then(setInfo)
  }, [])

  const backup = async () => {
    const p = await api.exportBackup(db)
    if (p) toast('Yedek kaydedildi', 'success', { label: 'Klasörü aç', run: () => api.showInFolder(p) })
  }

  const restore = async () => {
    const raw = await api.importBackup()
    if (!raw) return
    const next = normalizeDb(raw)
    if (!confirm(`Yedekte ${next.invoices.length} belge ve ${next.settings.clients.length} mükellef var. Mevcut veriler yedekle DEĞİŞTİRİLSİN mi?`)) return
    replaceDb(next)
    toast('Yedek geri yüklendi', 'success')
  }

  const clearInvoices = () => {
    if (!confirm(`${db.invoices.length} belgenin tamamı listeden silinsin mi? Mükellefler, kategoriler, cariler ve ayarlar korunur. Dosyalarınız silinmez.`))
      return
    update((d) => ({ ...d, invoices: [] }))
    toast('Belge listesi temizlendi', 'info')
  }

  return (
    <div className="page">
      <PageHeader title="Ayarlar" />

      <div className="panel">
        <h3 className="panel-title">Görünüm</h3>
        <div className="theme-row">
          <Segmented<ThemePref>
            value={theme.pref}
            onChange={setThemePref}
            options={[
              { value: 'light', label: 'Açık' },
              { value: 'dark', label: 'Koyu' },
              { value: 'system', label: 'Sistem' },
            ]}
          />
          <span className="muted">
            {theme.pref === 'system' ? `Windows ayarını izler (şu an ${theme.resolved === 'dark' ? 'koyu' : 'açık'}).` : 'Kenar çubuğundaki ay / güneş düğmesiyle de değiştirilebilir.'}
          </span>
        </div>
      </div>

      <div className="panel">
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
                onChange={() =>
                  update((d) => ({ ...d, settings: { ...d.settings, receiptOcr: value === 'fast' ? undefined : value } }))
                }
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

      <div className="panel">
        <h3 className="panel-title">Veri</h3>
        <p className="muted">
          Tüm veriler bu bilgisayarda tek bir dosyada tutulur: <span className="mono small">{info?.dataFile}</span>
        </p>
        <div className="btn-row">
          <Button icon={<IconFolder />} onClick={() => api.openDataFolder()}>
            Veri klasörünü aç
          </Button>
          <Button icon={<IconUpload />} onClick={backup}>
            Yedek al (JSON)
          </Button>
          <Button onClick={restore}>Yedekten geri yükle</Button>
          <Button variant="danger" icon={<IconTrash />} onClick={clearInvoices} disabled={!db.invoices.length}>
            Tüm belgeleri temizle
          </Button>
        </div>
      </div>

      <div className="panel">
        <h3 className="panel-title">Hakkında</h3>
        <p className="muted">
          Aphos {info?.version} · e-Fatura / e-Arşiv karekodu (GİB Karekod Standardı), PDF metni, UBL-TR XML ve yazar kasa fişi fotoğraflarını okur. İnternet bağlantısı
          gerektirmez.
        </p>
      </div>
    </div>
  )
}
