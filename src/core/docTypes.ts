// Belge türleri: fatura (e-Fatura / e-Arşiv), yazar kasa fişi, noter makbuzu, e-Serbest Meslek Makbuzu (e-SMM),
// araç satış sözleşmesi (noter onaylı, fotoğraftan).

import type { Invoice } from './types'

export const NOTARY_SCENARIO = 'NOTERMAKBUZ'
export const NOTARY_TYPE = 'MAKBUZ'
export const SMM_SCENARIO = 'ESMM'
export const SMM_TYPE = 'SMM'
export const VEHICLE_SCENARIO = 'ARACSATIS'
export const VEHICLE_TYPE = 'SOZLESME'

export type DocKind = 'fatura' | 'fis' | 'noter' | 'smm' | 'arac'

export const DOC_KIND_LABEL: Record<DocKind, string> = {
  fatura: 'Fatura',
  fis: 'Fiş',
  noter: 'Noter makbuzu',
  smm: 'e-SMM',
  arac: 'Araç satış sözleşmesi',
}

export function docKind(inv: Pick<Invoice, 'scenario'>): DocKind {
  if (inv.scenario === 'OKCFIS') return 'fis'
  if (inv.scenario === NOTARY_SCENARIO) return 'noter'
  if (inv.scenario === SMM_SCENARIO) return 'smm'
  if (inv.scenario === VEHICLE_SCENARIO) return 'arac'
  return 'fatura'
}

export function isNotary(inv: Pick<Invoice, 'scenario'>): boolean {
  return inv.scenario === NOTARY_SCENARIO
}

export function isSmm(inv: Pick<Invoice, 'scenario'>): boolean {
  return inv.scenario === SMM_SCENARIO
}

export function isVehicle(inv: Pick<Invoice, 'scenario'>): boolean {
  return inv.scenario === VEHICLE_SCENARIO
}

/** Fotoğraftan okunmuş ve henüz kullanıcı onayı bekleyen belge (yazar kasa fişi ya da araç satış sözleşmesi). */
export function awaitsReview(inv: Pick<Invoice, 'scenario' | 'receipt' | 'vehicle'>): boolean {
  if (inv.scenario === 'OKCFIS') return !inv.receipt?.reviewed
  if (inv.scenario === VEHICLE_SCENARIO) return !inv.vehicle?.reviewed
  return false
}

/** Kullanıcının onayladığı fotoğraf belgesi (fiş / sözleşme). */
export function isReviewed(inv: Pick<Invoice, 'receipt' | 'vehicle'>): boolean {
  return !!(inv.receipt?.reviewed || inv.vehicle?.reviewed)
}
