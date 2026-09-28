// Onay penceresi: Windows'un confirm() kutusu (İngilizce OK / Cancel) yerine uygulama görünümünde, Türkçe düğmeli.
// ask(...) bir Promise döner (true = onaylandı); pencere App'teki <DialogHost />'ta çizilir, sırayla birer birer gösterilir.

import { useEffect, useState, type ReactNode } from 'react'
import { Button, Modal } from './ui'

export interface AskOptions {
  /** Pencere başlığı (varsayılan "Onay") */
  title?: string
  message: ReactNode
  /** Onay düğmesi (varsayılan "Evet"): ne olacağını söyleyen fiil, ör. "Sil", "Geri yükle" */
  ok?: string
  /** Vazgeç düğmesi (varsayılan "Vazgeç") */
  cancel?: string
  /** Geri alınamaz / veri değiştiren işlem: onay düğmesi kırmızı */
  danger?: boolean
}

interface Pending {
  opts: AskOptions
  resolve: (ok: boolean) => void
}

let enqueue: ((p: Pending) => void) | null = null

export function ask(opts: AskOptions): Promise<boolean> {
  return new Promise((resolve) => {
    if (enqueue) enqueue({ opts, resolve })
    // Pencere henüz çizilmediyse (açılış) yerel kutuya düşülür
    else resolve(window.confirm(typeof opts.message === 'string' ? opts.message : (opts.title ?? 'Onaylıyor musunuz?')))
  })
}

export function DialogHost() {
  const [queue, setQueue] = useState<Pending[]>([])
  useEffect(() => {
    enqueue = (p) => setQueue((q) => [...q, p])
    return () => {
      enqueue = null
    }
  }, [])
  const current = queue[0]
  const done = (ok: boolean) => {
    if (!current) return
    current.resolve(ok)
    setQueue((q) => q.slice(1))
  }
  // Esc pencereyi kapatır ve sayfaya geçmez (ör. açık belgeyi de kapatmasın); Enter odaktaki onay düğmesine basar
  useEffect(() => {
    if (!current) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      e.stopPropagation()
      e.preventDefault()
      current.resolve(false)
      setQueue((q) => q.slice(1))
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [current])
  if (!current) return null
  const { title = 'Onay', message, ok = 'Evet', cancel = 'Vazgeç', danger } = current.opts
  return (
    <Modal
      title={title}
      width={460}
      onClose={() => done(false)}
      footer={
        <>
          <Button onClick={() => done(false)}>{cancel}</Button>
          <Button variant={danger ? 'danger' : 'primary'} autoFocus onClick={() => done(true)}>
            {ok}
          </Button>
        </>
      }
    >
      <div className="confirm-text">{message}</div>
    </Modal>
  )
}
