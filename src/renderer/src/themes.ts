// Renk temaları: her tema ~20 temel renkten oluşur; ara tonlar (hover, çizgi, açık zeminler) styles.css'te
// color-mix() ile bu temel renklerden türetilir. Yeni tema = yeni bir THEMES girdisi (tests/themes.test.ts kontrastı denetler).
// DOM kullanmaz: testler de içe aktarır.

export type ThemeId = 'antrasit' | 'kobalt'

export interface ThemeSeeds {
  /** Çalışma alanı zemini */
  bg: string
  /** Kartlar, kutular, belge paneli, açılır pencereler */
  surface: string
  /** Belge önizlemesinin oturduğu gri zemin */
  well: string
  line: string
  lineStrong: string
  text: string
  text2: string
  /** Etiketler, sütun başlıkları, numaralar (zeminde en az 4,5:1) */
  muted: string
  /** Yalnız yer tutucu / boş değer */
  faint: string
  /** Tek eylem rengi: ana düğme, odak, etkin sekme */
  primary: string
  onPrimary: string
  /** İşlendi / kontrol edildi */
  done: string
  /** Dikkat: uyarı, kontrol bekleyen */
  attn: string
  /** Sorulacak */
  ask: string
  danger: string
  /** Koyu çerçeve: kenar çubuğu ve mükellef sekmeleri */
  chrome: string
  onChrome: string
  onChrome2: string
  chromeMuted: string
  /** Logo ve çerçevedeki sayı rozetleri */
  brand: string
  onBrand: string
  chromeDone: string
  chromeAsk: string
}

export interface Theme {
  id: ThemeId
  name: string
  note: string
  seeds: ThemeSeeds
}

export const THEMES: Record<ThemeId, Theme> = {
  antrasit: {
    id: 'antrasit',
    name: 'Antrasit',
    note: 'kömür rengi çerçeve, siyah düğmeler, amber işaretler',
    seeds: {
      bg: '#f5f5f4',
      surface: '#ffffff',
      well: '#eeeeec',
      line: '#e6e6e3',
      lineStrong: '#d3d3cf',
      text: '#18191b',
      text2: '#4a4c50',
      muted: '#65676c',
      faint: '#a4a6a9',
      primary: '#1f2326',
      onPrimary: '#ffffff',
      done: '#2e7d4f',
      attn: '#9a5b00',
      ask: '#6547b8',
      danger: '#b3261e',
      chrome: '#1f2326',
      onChrome: '#eeeff0',
      onChrome2: '#b8bbbf',
      chromeMuted: '#878b90',
      brand: '#f2b84b',
      onBrand: '#1f2326',
      chromeDone: '#6fcf97',
      chromeAsk: '#c4b5fd',
    },
  },
  kobalt: {
    id: 'kobalt',
    name: 'Kobalt',
    note: 'lacivert çerçeve, mavi düğmeler',
    seeds: {
      bg: '#f6f7f9',
      surface: '#ffffff',
      well: '#eceef2',
      line: '#e3e6eb',
      lineStrong: '#cfd4dc',
      text: '#161a22',
      text2: '#4a5160',
      muted: '#626a78',
      faint: '#a2a8b3',
      primary: '#2446a6',
      onPrimary: '#ffffff',
      done: '#1f7a4d',
      attn: '#9a5b00',
      ask: '#8a3fa0',
      danger: '#b3261e',
      chrome: '#16213a',
      onChrome: '#e8ecf4',
      onChrome2: '#b2bccd',
      chromeMuted: '#7f8ba3',
      brand: '#7aa7ff',
      onBrand: '#0a1328',
      chromeDone: '#5fcb95',
      chromeAsk: '#d1b3ff',
    },
  },
}

export const DEFAULT_THEME: ThemeId = 'antrasit'

export const isThemeId = (v: unknown): v is ThemeId => typeof v === 'string' && Object.hasOwn(THEMES, v)

/** Temel renkler CSS değişkeni olarak: --c-bg, --c-line-strong, --c-on-chrome-2 … */
export function themeVars(seeds: ThemeSeeds): Record<string, string> {
  const out: Record<string, string> = {}
  for (const [k, v] of Object.entries(seeds)) out[`--c-${k.replace(/[A-Z0-9]/g, (m) => `-${m.toLowerCase()}`)}`] = v
  return out
}
