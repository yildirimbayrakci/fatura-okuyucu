// Unvanların ekranda gösterimi: faturalardan BÜYÜK HARFLE gelen unvanlar Türkçe baş harfleri büyük yazılır
// ("ANADOLU ENERJİ PERAKENDE A.Ş." → "Anadolu Enerji Perakende A.Ş."). Yalnız görüntü içindir: kayıt, arama, kopyalama ve
// dışa aktarma asıl metni kullanır. Karışık harfle yazılmış (kullanıcının girdiği) adlara dokunulmaz.

/** Olduğu gibi büyük kalan kısaltmalar */
const KEEP_UPPER = new Set(['AŞ', 'TC', 'KDV', 'SGK', 'PTT', 'THY', 'TCDD', 'AVM', 'LCW', 'BİM', 'TEB', 'YKB', 'ING', 'HSBC', 'QNB', 'TOBB', 'OSB', 'TV', 'IT', 'AR-GE', 'DMO'])
/** Cümle içinde küçük yazılan bağlaçlar */
const LOWER = new Set(['VE', 'İLE', 'VEYA', 'DA', 'DE'])
/** Noktasız yazılmış şirket türü kısaltmaları */
const SUFFIX: Record<string, string> = { LTD: 'Ltd.', ŞTİ: 'Şti.', STI: 'Şti.', TİC: 'Tic.', SAN: 'San.', AŞ: 'A.Ş.' }

const VOWEL = /[AEIİOÖUÜ]/
const up = (s: string) => s.toLocaleUpperCase('tr')
const low = (s: string) => s.toLocaleLowerCase('tr')

/** Harflerin çoğu büyükse unvan büyük harfle gelmiştir. */
export function isShouting(name: string): boolean {
  let upper = 0
  let lower = 0
  for (const ch of name) {
    if (ch !== up(ch)) lower++
    else if (ch !== low(ch)) upper++
  }
  return upper >= 3 && lower <= upper * 0.1
}

/** Harf dizisi: ilk harf büyük, gerisi küçük (Türkçe). */
function capital(s: string): string {
  const l = low(s)
  return l ? up(l[0]) + l.slice(1) : l
}

/** Tek bir kelime ("A.Ş.", "LTD.ŞTİ.", "(İSTANBUL)", "ABC-DEF", "34ABC12"). */
function word(w: string, first: boolean): string {
  if (/\d/.test(w)) return w
  const bare = w.replace(/[^\p{L}.-]/gu, '')
  if (KEEP_UPPER.has(bare.replace(/\./g, ''))) return w
  if (!first && LOWER.has(bare)) return low(w)
  if (SUFFIX[bare]) return w.replace(bare, SUFFIX[bare])
  // Noktalı kısaltmalar: tek harfli parçalar büyük kalır (A.Ş., T.A.Ş.), uzunlar baş harfle (LTD.ŞTİ. → Ltd.Şti.)
  if (bare.includes('.'))
    return w.replace(/\p{L}+/gu, (part) => (part.length === 1 ? part : capital(part)))
  // Sesli harfsiz kısa kelimeler kısaltmadır (BSH, MNG)
  if (bare.length <= 4 && !VOWEL.test(bare)) return w
  // Tire, eğik çizgi, parantez sonrası da büyük harf
  return w.replace(/\p{L}+/gu, (part) => capital(part))
}

/** Görüntü için unvan: büyük harfle gelmişse baş harfleri büyük, değilse olduğu gibi. */
export function displayName(name: string | undefined | null): string {
  if (!name) return name ?? ''
  if (!isShouting(name)) return name
  return name
    .split(/(\s+)/)
    .map((w, i) => (/^\s+$/.test(w) ? w : word(w, i === 0)))
    .join('')
}
