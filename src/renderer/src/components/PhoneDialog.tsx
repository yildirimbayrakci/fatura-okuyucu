// Telefondan fotoğraf gönderme: aynı Wi-Fi'deki telefon karekodu okutup sayfayı açar.

import { useEffect, useState } from 'react'
import { prepareZXingModule, writeBarcode } from 'zxing-wasm/writer'
import writerWasmUrl from 'zxing-wasm/writer/zxing_writer.wasm?url'
import type { PhoneServerInfo } from '../../../shared/api'
import { scalableSvg } from '../qrSvg'
import { api } from '../api'
import { IconBriefcase, IconFolder, IconInfo } from '../icons'
import { useStore } from '../store'
import { Button, Modal } from './ui'

let writerReady: Promise<unknown> | undefined

async function qrSvg(text: string): Promise<string> {
  writerReady ??= fetch(writerWasmUrl)
    .then((r) => r.arrayBuffer())
    .then((wasmBinary) => prepareZXingModule({ overrides: { wasmBinary }, fireImmediately: true }))
  await writerReady
  const r = await writeBarcode(text, { format: 'QRCode', scale: 4, ecLevel: 'M' })
  if (r.error) throw new Error(r.error)
  return scalableSvg(r.svg)
}

export function PhoneDialog({ onClose, defaultClientId }: { onClose: () => void; defaultClientId?: string }) {
  const { db } = useStore()
  const clients = db.settings.clients
  const [info, setInfo] = useState<PhoneServerInfo>()
  const [url, setUrl] = useState('')
  const [svg, setSvg] = useState('')
  const [error, setError] = useState('')

  useEffect(() => {
    if (!url) return
    let alive = true
    qrSvg(url)
      .then((s) => alive && setSvg(s))
      .catch((e: Error) => alive && setError(`Karekod oluşturulamadı: ${e.message}`))
    return () => {
      alive = false
    }
  }, [url])

  useEffect(() => {
    let alive = true
    const list = [...clients].sort((a, b) => a.name.localeCompare(b.name, 'tr')).map((c) => ({ id: c.id, name: c.name }))
    api
      // İkinci okuma açıksa fotoğraflar daha büyük gelsin (büyük boyutlu yeniden okuma için ayrıntı kalsın).
      .phoneStart(list, defaultClientId, { maxSide: (db.settings.receiptOcr ?? 'fast') === 'fast' ? 2600 : 4000 })
      .then((i) => {
        if (!alive) return
        setInfo(i)
        if (i.urls[0]) setUrl(i.urls[0])
      })
      .catch((e: Error) => setError(e.message))
    const t = setInterval(() => {
      api.phoneStatus().then((i) => alive && setInfo(i))
    }, 2000)
    return () => {
      alive = false
      clearInterval(t)
    }
    // Pencere her açıldığında güncel mükellef listesi gönderilir.
  }, [])

  const stop = async () => {
    await api.phoneStop()
    onClose()
  }

  return (
    <Modal
      title="Telefondan fiş gönder"
      onClose={onClose}
      width={640}
      footer={
        <>
          {info?.running && (
            <Button variant="ghost" onClick={stop}>
              Bağlantıyı kapat
            </Button>
          )}
          <Button variant="primary" onClick={onClose}>
            Tamam
          </Button>
        </>
      }
    >
      {error && <div className="banner banner-error">Sunucu başlatılamadı: {error}</div>}
      {!error && !info && <p className="muted">Hazırlanıyor…</p>}
      {info && !info.urls.length && (
        <div className="banner banner-subtle">
          Bu bilgisayar bir ağa bağlı görünmüyor. Telefon ve bilgisayar aynı Wi-Fi / yerel ağda olmalı.
        </div>
      )}
      {info && info.urls.length > 0 && (
        <div className="phone-grid">
          <div className="qr-box" data-url={url} dangerouslySetInnerHTML={{ __html: svg }} />
          <div className="phone-steps">
            <ol>
              <li>Telefonun bu bilgisayarla <strong>aynı Wi-Fi</strong> ağında olduğundan emin olun.</li>
              <li>Telefonun kamerasıyla karekodu okutun; açılan sayfada <strong>Fotoğraf çek</strong> ya da <strong>Galeriden seç</strong>.</li>
              <li>Gönderilen fotoğraflar burada otomatik okunur ve listeye eklenir.</li>
            </ol>
            {clients.length > 0 && (
              <p className="phone-client">
                <IconBriefcase size={14} /> Mükellef telefondaki sayfada seçilir
                {defaultClientId && clients.some((c) => c.id === defaultClientId) && (
                  <>
                    {' '}
                    (başlangıçta: <strong>{clients.find((c) => c.id === defaultClientId)?.name}</strong>)
                  </>
                )}
                . Sayfa açıkken mükellef eklediyseniz telefonda sayfayı yenileyin.
              </p>
            )}
            <p className="muted small">
              Karekod okunmazsa adresi telefonun tarayıcısına yazın{info.urls.length > 1 ? ' (birden çok ağ varsa karekodu değiştirmek için adrese tıklayın)' : ''}:
            </p>
            {info.urls.map((u) => (
              <button key={u} type="button" className={`mono url-line ${u === url ? 'active' : ''}`} onClick={() => setUrl(u)}>
                {u}
              </button>
            ))}
            <p className="phone-count">
              Bu oturumda gelen fotoğraf: <strong>{info.received}</strong>
            </p>
          </div>
        </div>
      )}
      <div className="issues issues-info">
        <div>
          <IconInfo size={14} /> Windows ilk seferde güvenlik duvarı izni sorabilir: “Özel” ve “Ortak” ağ kutularının ikisini de işaretleyip izin verin
          (Windows çoğu Wi-Fi ağını “Ortak” sayar; yalnız “Özel” seçilirse telefonda sayfa açılmaz). Bağlantı yalnızca bu pencereden açıldığında
          çalışır ve 1 saat işlem olmazsa kapanır.
        </div>
        {info?.folder && (
          <div>
            <IconFolder size={14} /> Fotoğraflar şuraya kaydedilir: <span className="mono small">{info.folder}</span>
          </div>
        )}
      </div>
    </Modal>
  )
}
