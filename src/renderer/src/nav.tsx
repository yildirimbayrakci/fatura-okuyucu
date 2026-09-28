// Sekmeler arası gezinme: sayfalar ve bileşenler App'e prop geçirmeden sekme açar (mükellef, sayfa, süzgeçli liste).

import { createContext, useContext, type ReactNode } from 'react'
import type { InvoiceFilters } from './filters'
import type { ClientSection, PageId } from './tabs'

export interface Nav {
  /** Sayfayı sekmede açar (açıksa ona geçer) */
  openPage: (page: PageId) => void
  /** Mükellef sekmesini açar; filters verilirse Belgeler bölümü bu süzgeçle açılır */
  openClient: (clientId: string, opts?: { section?: ClientSection; filters?: Partial<InvoiceFilters> }) => void
  /** Belge listesini bu süzgeçle açar: mükellef varsa onun sekmesinde, yoksa Belgeler sekmesinde */
  openList: (patch: Partial<InvoiceFilters>) => void
}

export const NavContext = createContext<Nav | null>(null)

export function useNav(): Nav {
  const v = useContext(NavContext)
  if (!v) throw new Error('NavContext eksik')
  return v
}

/** Mükellef sekmesinde bağlam çubuğunda gösterilen bölüm seçici (Belgeler · Rapor · Portal); başka sekmede null. */
export const ClientSectionsContext = createContext<ReactNode>(null)
