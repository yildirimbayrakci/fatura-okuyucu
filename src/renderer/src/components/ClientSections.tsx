// Mükellef sekmesinin bölümleri (bağlam çubuğunda, adın yanında): Belgeler · Dönem raporu · Portal. Birden çok portal hesabı
// varsa Portal açılır menüdür (hesap adıyla); hesap yoksa "Portal ekle" mükellef formunu açar.

import type { ReactNode } from 'react'
import { portalName } from '../../../core/portals'
import type { Client } from '../../../core/types'
import { IconChart, IconDown, IconGlobe, IconInvoices, IconPlus } from '../icons'
import type { ClientSection } from '../tabs'
import { Dropdown, MenuItem } from './ui'

export function ClientSections({
  client,
  section,
  onChange,
  onAddPortal,
}: {
  client: Client
  section: ClientSection
  onChange: (s: ClientSection) => void
  onAddPortal: () => void
}) {
  const accounts = client.portals ?? []
  const portalId = section.startsWith('portal:') ? section.slice(7) : null
  const current = accounts.find((a) => a.id === portalId)
  const tab = (value: ClientSection, icon: ReactNode, label: string, title?: string) => (
    <button
      type="button"
      role="tab"
      aria-selected={section === value}
      className={`csec ${section === value ? 'active' : ''}`}
      onClick={() => onChange(value)}
      title={title}
    >
      {icon}
      {label}
    </button>
  )
  return (
    <div className="client-sections" role="tablist" aria-label="Mükellef sayfası">
      {tab('docs', <IconInvoices size={14} />, 'Belgeler')}
      {tab('report', <IconChart size={14} />, 'Dönem raporu', 'KDV özeti, Ba/Bs, numara boşlukları')}
      {accounts.length === 1 &&
        tab(
          `portal:${accounts[0].id}`,
          <IconGlobe size={14} />,
          'Portal',
          `${portalName(accounts[0])}: bu sekmede açılır; indirilen XML / ZIP / PDF bu mükellefe aktarılır`,
        )}
      {accounts.length > 1 && (
        <Dropdown
          trigger={
            <>
              <IconGlobe size={14} />
              {current ? portalName(current) : 'Portal'}
              <IconDown size={11} />
            </>
          }
          triggerClass={`csec ${current ? 'active' : ''}`}
          title="Entegratör portalları: bu sekmede açılır"
          panelClass="menu-panel"
        >
          {(close) =>
            accounts.map((a) => (
              <MenuItem
                key={a.id}
                icon={<IconGlobe size={15} />}
                active={a.id === portalId}
                onClick={() => {
                  close()
                  onChange(`portal:${a.id}`)
                }}
                hint={a.username}
              >
                {portalName(a)}
              </MenuItem>
            ))
          }
        </Dropdown>
      )}
      {!accounts.length && (
        <button type="button" className="csec csec-add" onClick={onAddPortal} title="Entegratör portalı hesabı ekle (mükellef formu)">
          <IconPlus size={13} />
          Portal ekle
        </button>
      )}
    </div>
  )
}
