import { formatTr } from '../../core/money'
import type { Direction } from '../../core/types'

export const money = (n: number | undefined) => formatTr(n)

export function trDate(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso)
  return m ? `${m[3]}.${m[2]}.${m[1]}` : iso
}

const MONTHS = ['Ocak', 'Şubat', 'Mart', 'Nisan', 'Mayıs', 'Haziran', 'Temmuz', 'Ağustos', 'Eylül', 'Ekim', 'Kasım', 'Aralık']

export function monthLabel(ym: string): string {
  if (!/^\d{4}-\d{2}$/.test(ym)) return 'Tarihsiz'
  const [y, m] = ym.split('-')
  return `${MONTHS[Number(m) - 1] ?? m} ${y}`
}

export const DIR_SHORT: Record<Direction, string> = { in: 'Alış', out: 'Satış', unknown: '?' }

export const SOURCE_SHORT = { qr: 'Karekod', text: 'Metin', xml: 'XML', photo: 'Fotoğraf' } as const

export const IMAGE_EXT = /\.(jpe?g|png|webp|bmp|tiff?|heic|heif)$/i

export const TYPE_LABEL: Record<string, string> = {
  SATIS: 'Normal',
  FIS: 'Fiş',
  MAKBUZ: 'Makbuz',
  SMM: 'Serbest meslek',
  SOZLESME: 'Sözleşme',
  IADE: 'İade',
  TEVKIFAT: 'Tevkifat',
  TEVKIFATIADE: 'Tevkifat İade',
  ISTISNA: 'İstisna',
  OZELMATRAH: 'Özel Matrah',
  IHRACKAYITLI: 'İhraç Kayıtlı',
  SGK: 'SGK',
  KOMISYONCU: 'Komisyoncu',
  KONAKLAMAVERGISI: 'Konaklama V.',
}

export const SCENARIO_LABEL: Record<string, string> = {
  OKCFIS: 'Yazar kasa',
  NOTERMAKBUZ: 'Noter makbuzu',
  ESMM: 'e-SMM',
  ARACSATIS: 'Araç satış sözleşmesi',
  TEMELFATURA: 'Temel',
  TICARIFATURA: 'Ticari',
  EARSIVFATURA: 'e-Arşiv',
  IHRACAT: 'İhracat',
  YOLCUBERABERFATURA: 'Yolcu Beraber',
  KAMU: 'Kamu',
  HKS: 'HKS',
  ENERJI: 'Enerji',
  ILAC_TIBBICIHAZ: 'İlaç/Tıbbi',
}

export function typeLabel(t?: string): string {
  return t ? (TYPE_LABEL[t] ?? t) : '-'
}

export function scenarioLabel(s?: string): string {
  return s ? (SCENARIO_LABEL[s] ?? s) : '-'
}

export function baseName(p: string): string {
  return p.split(/[\\/]/).pop() ?? p
}

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

/** Başka programa yapıştırmak için tutar: binlik ayırıcısız, virgüllü (1234,56). */
export function plainAmount(n: number | undefined): string {
  return n === undefined ? '' : n.toFixed(2).replace('.', ',')
}

/** YYYY-MM için bugünün ayı. */
export function thisMonth(now = new Date()): string {
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`
}

/** YYYY-MM için yalnızca ay adı. */
export function monthName(ym: string): string {
  return MONTHS[Number(ym.slice(5, 7)) - 1] ?? ym
}

/** Dönem filtresi etiketi: "2026" ya da "Temmuz 2026". */
export function periodLabel(p: string): string {
  if (p === 'none') return 'Tarihsiz'
  return /^\d{4}$/.test(p) ? p : monthLabel(p)
}
