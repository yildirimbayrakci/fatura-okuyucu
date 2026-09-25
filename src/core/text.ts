// Türkçe metin yardımcıları.

/** PDF metin katmanından gelen görünmez/bozuk karakterleri temizler. */
export function cleanText(s: string): string {
  return s
    .replace(/[￾￿­\u0000​﻿]/g, '')
    .replace(/ /g, ' ')
    .normalize('NFC')
}

export function trLower(s: string): string {
  return s.toLocaleLowerCase('tr-TR')
}

export function trUpper(s: string): string {
  return s.toLocaleUpperCase('tr-TR')
}

const FOLD_MAP: Record<string, string> = {
  ı: 'i',
  ğ: 'g',
  ü: 'u',
  ş: 's',
  ö: 'o',
  ç: 'c',
  â: 'a',
  î: 'i',
  û: 'u',
}

/**
 * Karşılaştırma için katlama: Türkçe küçük harf, aksan/şapka kaldırma,
 * harf-rakam dışı karakterleri tek boşluğa indirme.
 * "NAKLİYE Bedeli" -> "nakliye bedeli", "ŞİŞLİ/İST." -> "sisli ist"
 */
export function foldTr(s: string): string {
  const lower = trLower(cleanText(s))
  let out = ''
  for (const ch of lower) out += FOLD_MAP[ch] ?? ch
  return out
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
}

export function collapseSpaces(s: string): string {
  return s.replace(/\s+/g, ' ').trim()
}

/** XML baytlarını metne çevirir (bildirimdeki ISO-8859-9 / windows-1254 tanınır, gerisi UTF-8). */
export function decodeXml(bytes: Uint8Array): string {
  const head = new TextDecoder('ascii').decode(bytes.slice(0, 200))
  const enc = /encoding=["']([^"']+)["']/i.exec(head)?.[1]?.toLowerCase()
  const label = enc && /8859-9|1254|latin5/.test(enc) ? 'windows-1254' : 'utf-8'
  return new TextDecoder(label).decode(bytes)
}
