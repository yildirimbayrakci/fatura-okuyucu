// Entegratör portalları: bilinen altyapılar ve portal hesaplarının doğrulanması.

import type { PortalAccount, PortalKind } from './types'

export const PORTAL_KINDS: Record<PortalKind, { label: string; defaultUrl: string }> = {
  kolaysoft: {
    label: 'Kolaysoft altyapısı (Mikrokom, Kolaysoft, İsteksoft, SmartDönüşüm, Uni-dox…)',
    defaultUrl: 'https://portal.mikrokomdonusum.com/accounting/login',
  },
  trendyol: { label: 'Trendyol e-Faturam', defaultUrl: 'https://trendyolefaturam.com/portal/giris' },
  other: { label: 'Diğer entegratör (adresini yazın)', defaultUrl: '' },
}

/** Yalnız http(s) adresleri (portal penceresi başka bir şey açmasın). */
export function portalUrl(raw: string): string | undefined {
  try {
    const u = new URL(raw.trim())
    return u.protocol === 'https:' || u.protocol === 'http:' ? u.toString() : undefined
  } catch {
    return undefined
  }
}

/** Düğmelerde görünen kısa ad: "Trendyol e-Faturam" ya da alan adı (portal.mikrokomdonusum.com -> mikrokomdonusum.com). */
export function portalName(a: PortalAccount): string {
  if (a.kind === 'trendyol') return 'Trendyol e-Faturam'
  try {
    return new URL(a.url).hostname.replace(/^(portal|www)\./, '')
  } catch {
    return a.url
  }
}

export function normalizePortals(raw: unknown): PortalAccount[] | undefined {
  if (!Array.isArray(raw)) return undefined
  const out: PortalAccount[] = []
  for (const p of raw as Partial<PortalAccount>[]) {
    if (!p || typeof p.id !== 'string' || typeof p.url !== 'string') continue
    const url = portalUrl(p.url)
    if (!url) continue
    const kind: PortalKind = p.kind === 'kolaysoft' || p.kind === 'trendyol' ? p.kind : 'other'
    out.push({ id: p.id, kind, url, ...(typeof p.username === 'string' && p.username ? { username: p.username } : {}) })
  }
  return out.length ? out : undefined
}
