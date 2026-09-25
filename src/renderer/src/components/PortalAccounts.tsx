// Mükellefin entegratör portalı hesapları: düzenleyici (mükellef formunda) ve "Portalı aç" düğmeleri.
// Şifre yalnız yazılır: ana sürece gider, şifreli saklanır, arayüze hiç geri gelmez ("kayıtlı" bilgisi dışında).

import { useEffect, useState } from 'react'
import { newId } from '../../../core/db'
import { PORTAL_KINDS, portalName, portalUrl } from '../../../core/portals'
import type { Client, PortalAccount, PortalKind } from '../../../core/types'
import { api } from '../api'
import { IconExternal, IconPlus, IconX } from '../icons'
import { useStore } from '../store'
import { Button } from './ui'

export async function openPortal(client: Client, acc: PortalAccount, toast: (text: string, kind?: 'error') => void) {
  const r = await api.portalOpen({ accountId: acc.id, clientId: client.id, clientName: client.name, kind: acc.kind, url: acc.url, username: acc.username })
  if (!r.ok) toast(r.error ?? 'Portal açılamadı', 'error')
}

/** Mükellefin portal hesapları için "Portalı aç" düğmeleri (birden çok hesap varsa portal adıyla). */
export function PortalButtons({ client, size = 'sm' }: { client: Client; size?: 'sm' | 'md' }) {
  const { toast } = useStore()
  const accounts = client.portals ?? []
  return (
    <>
      {accounts.map((a) => (
        <Button
          key={a.id}
          size={size}
          icon={<IconExternal size={14} />}
          onClick={() => void openPortal(client, a, toast)}
          title={`${portalName(a)}: Aphos içinde açılır; indirdiğiniz XML / ZIP / PDF bu mükellefe aktarılır`}
        >
          {accounts.length > 1 ? portalName(a) : 'Portalı aç'}
        </Button>
      ))}
    </>
  )
}

export interface PortalEdits {
  /** Yeni yazılan şifreler (kaydedilince ana sürece gider) */
  passwords: Record<string, string>
  /** Silinen hesaplar (şifre + oturum verileri silinir) */
  removed: string[]
}

export function PortalAccountsEditor({
  accounts,
  onChange,
  edits,
  onEdits,
}: {
  accounts: PortalAccount[]
  onChange: (accounts: PortalAccount[]) => void
  edits: PortalEdits
  onEdits: (e: PortalEdits) => void
}) {
  const [saved, setSaved] = useState<Record<string, boolean>>({})
  const [kind, setKind] = useState<PortalKind>('kolaysoft')
  const [url, setUrl] = useState(PORTAL_KINDS.kolaysoft.defaultUrl)
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')

  const ids = accounts.map((a) => a.id).join(',')
  useEffect(() => {
    if (ids) void api.portalPasswordStatus(ids.split(',')).then(setSaved)
  }, [ids])

  const validUrl = portalUrl(url)
  const add = () => {
    if (!validUrl) return
    const acc: PortalAccount = { id: newId('p'), kind, url: validUrl, ...(username.trim() ? { username: username.trim() } : {}) }
    onChange([...accounts, acc])
    if (password) onEdits({ ...edits, passwords: { ...edits.passwords, [acc.id]: password } })
    setUsername('')
    setPassword('')
  }
  const remove = (id: string) => {
    onChange(accounts.filter((a) => a.id !== id))
    const passwords = { ...edits.passwords }
    delete passwords[id]
    onEdits({ passwords, removed: [...edits.removed, id] })
  }

  return (
    <div className="portal-accounts">
      {accounts.map((a) => (
        <div key={a.id} className="portal-row">
          <span className="portal-name" title={a.url}>
            {portalName(a)}
          </span>
          <input
            value={a.username ?? ''}
            placeholder="Kullanıcı adı / e-posta"
            onChange={(e) => onChange(accounts.map((x) => (x.id === a.id ? { ...x, username: e.target.value || undefined } : x)))}
            aria-label="Kullanıcı adı"
          />
          <input
            type="password"
            autoComplete="new-password"
            value={edits.passwords[a.id] ?? ''}
            placeholder={saved[a.id] ? 'Kayıtlı (değiştirmek için yazın)' : 'Şifre'}
            onChange={(e) => onEdits({ ...edits, passwords: { ...edits.passwords, [a.id]: e.target.value } })}
            aria-label="Şifre"
          />
          <button type="button" className="icon-btn" onClick={() => remove(a.id)} aria-label={`${portalName(a)} hesabını kaldır`}>
            <IconX size={14} />
          </button>
        </div>
      ))}
      <div className="portal-add">
        <select
          value={kind}
          onChange={(e) => {
            const k = e.target.value as PortalKind
            setKind(k)
            setUrl(PORTAL_KINDS[k].defaultUrl)
          }}
          aria-label="Entegratör"
        >
          {(Object.keys(PORTAL_KINDS) as PortalKind[]).map((k) => (
            <option key={k} value={k}>
              {PORTAL_KINDS[k].label}
            </option>
          ))}
        </select>
        <input value={url} placeholder="Giriş sayfasının adresi (https://…)" onChange={(e) => setUrl(e.target.value)} aria-label="Portal adresi" />
        <div className="portal-add-row">
          <input value={username} placeholder="Kullanıcı adı / e-posta" onChange={(e) => setUsername(e.target.value)} aria-label="Yeni hesap kullanıcı adı" />
          <input
            type="password"
            autoComplete="new-password"
            value={password}
            placeholder="Şifre"
            onChange={(e) => setPassword(e.target.value)}
            aria-label="Yeni hesap şifresi"
          />
          <Button size="sm" icon={<IconPlus size={13} />} disabled={!validUrl} onClick={add}>
            Ekle
          </Button>
        </div>
        {url && !validUrl && <span className="error-text">Adres https:// ile başlamalı</span>}
      </div>
    </div>
  )
}

/** Mükellef kaydedilince: yeni şifreleri yazar, silinen hesapları unutur. Şifre kaydedilemezse false. */
export async function applyPortalEdits(edits: PortalEdits): Promise<boolean> {
  let ok = true
  for (const id of edits.removed) await api.portalForget(id)
  for (const [id, pw] of Object.entries(edits.passwords)) if (pw) ok = (await api.portalSetPassword(id, pw)) && ok
  return ok
}
