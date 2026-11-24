// Araç satış sözleşmesi: yazıyla tutar, damga numarası, taraf sütunları, kayıt ve düzeltme (uydurma kişi/numaralarla).

import { describe, expect, it } from 'vitest'
import { assignClients, clientIndex } from '../src/core/categorize'
import { awaitsReview, docKind, isReviewed } from '../src/core/docTypes'
import { parseTrWords } from '../src/core/money'
import type { OcrLineIn } from '../src/core/receipt/layout'
import { invoicesFromPhoto } from '../src/core/receipt/photo'
import { babsReport, periodChecklist } from '../src/core/reports'
import { buildRows } from '../src/core/report'
import { emptyDb } from '../src/core/db'
import { statusOf } from '../src/core/work'
import {
  applyVehicleEdit,
  bodyPairs,
  firstParty,
  isVehicleContract,
  mergeNames,
  parseVehicleContract,
  readStamp,
  stampNumber,
  stampRegion,
  vehicleToInvoice,
} from '../src/core/vehicle'

// Geçerli kontrol haneli uydurma numaralar
const SELLER = '12345678950'
const BUYER = '98765432150'
const PROXY = '11111111110'
const VKN = '1234567890'

function line(text: string, x: number, y: number, w = text.length * 26, h = 56): OcrLineIn {
  return {
    text,
    score: 0.98,
    quad: [
      [x, y],
      [x + w, y],
      [x + w, y + h],
      [x, y + h],
    ],
  }
}

/** Örnek fotoğraflardaki düzen (3024 x 4032): sol kenarda noterlik kutusu, sağ üstte tarih ve damga. */
function contract(opts: { stamp?: string; sellerRows?: OcrLineIn[]; buyerRows?: OcrLineIn[]; price?: string } = {}): OcrLineIn[] {
  return [
    line('Türkiye Cumhuriyeti', 840, 80, 1130, 140),
    line('Tarih: 17/08/2026', 2480, 107, 370),
    line('Yev.No:', 2440, 150, 180),
    line('T.C.', 294, 288),
    line('AKYURT 5.', 238, 325),
    line('ARAÇ SATIŞ SÖZLEŞMESİ', 1367, 308, 780, 80),
    line(opts.stamp ?? 'N203261', 2034, 319, 660, 230),
    line('PLAKA NO', 637, 478),
    line(':06ABC123', 1042, 490),
    line('MARKASI', 641, 528),
    line(': PEUGEOT', 1044, 542),
    line('MODELI - SINIFI : 2018 - M1', 1625, 544, 640),
    line('MOTOR NO', 643, 627),
    line('ŞASI NO', 643, 675),
    line('KASKO DEGERI : 675.445,00 Altiyüzyetmişbeşbindörtyüzkırkbeş Türk Lirası', 641, 909, 1640),
    line('KASKO KODU : 1142108', 647, 964),
    line(opts.price ?? 'SATIŞ BEDELI : 170.000,00 Yüzyetmişbin Türk Lirası', 647, 1010, 1200),
    line('BASKENT OTO', 200, 1030, 300),
    line(`Ticaret Bakanliğindan yapilan sorgulama sonucunda; ${BUYER} TCKN'li ilgilinin 0602688`, 647, 1147, 2220),
    line(`nolu yetki belgesi vardir, ${SELLER} TCKN'li ilgilinin yetki belgesi yoktur.`, 649, 1210, 1820),
    line('işleminin yapılmasını, beyan ve kabul ederler. (Onyedi Ağustos İkibinyirmialti) Pazartesi', 661, 1712, 2220),
    line('günü 17/08/2026', 665, 1790, 430),
    line('SATICI', 663, 1903, 220),
    line('ALICI', 1762, 1891, 180),
    ...(opts.sellerRows ?? [
      line(`AHMET YILMAZ ${SELLER}`, 667, 1958, 720),
      line('Mimar Sinan Mah. Hatırlı Sk. No: 14 / 12', 667, 2012, 1020),
      line('Pursaklar / ANKARA', 667, 2072, 550),
    ]),
    ...(opts.buyerRows ?? [
      line('MEHMET ALÍ DEMIR', 1752, 1941, 810),
      line(BUYER, 1758, 2010, 350),
      line('Fatih Mah. Töre Sk. No: 18 / 15 Pursaklar /', 1754, 2054, 1130),
      line('ANKARA', 1760, 2125, 270),
      line('VEKILI:', 1790, 2180, 190),
      line(`HASAN DEMİR ${PROXY}`, 1790, 2230, 660),
    ]),
    line('Bu Onaylama işlem altındaki imzaların, gösterdiği T.C. İçişleri Bakanlığı tarafından', 657, 2468, 2260),
    line(`bildiren ${SELLER} T.C. kimlik numaralı AHMET YILMAZ ile gösterdiği T.C. İçişleri`, 655, 2530, 2260),
    line(`bildiren ${BUYER} T.C. kimlik numaralı MEHMET ALİ DEMİR isimli kişilere`, 655, 2590, 2260),
    line('İkibinyirmialtı, Pazartesi günü 17/08/2026', 659, 3064, 1120),
  ]
}

const photo = (lines: OcrLineIn[]) => ({ width: 3024, height: 4032, lines })
const blue = (text: string) => [line(text, 2046, 283, 600, 220)]

describe('yazıyla tutar', () => {
  it('Türkçe sayı sözcüklerini okur', () => {
    expect(parseTrWords('YUZYETMISBIN')).toBe(170000)
    expect(parseTrWords('ALTIYUZYETMISBESBINDORTYUZKIRKBES')).toBe(675445)
    expect(parseTrWords('BIRMILYONOTUZBESBINSEKIZYUZDORT')).toBe(1035804)
    expect(parseTrWords('DOKUZYUZALTMISBIN')).toBe(960000)
    expect(parseTrWords('YEDIYUZBESBIN')).toBe(705000)
    expect(parseTrWords('BIN')).toBe(1000)
    expect(parseTrWords('SIFIR')).toBe(0)
    expect(parseTrWords('ON IKI')).toBe(12)
    expect(parseTrWords('YUZELLIBINX')).toBeUndefined()
    expect(parseTrWords('')).toBeUndefined()
  })
})

describe('belge no damgası', () => {
  const read = (text: string) => readStamp([{ text, x: 0 }])
  it('"№" işaretini ve fazla haneyi ayıklar', () => {
    expect(stampNumber(read('N24855'), undefined)).toEqual({ no: '24855', sure: true })
    expect(stampNumber(read('22902'), undefined)).toEqual({ no: '22902', sure: true })
    // Mavi okumada "№"nun "o"su rakam okunur
    expect(stampNumber(read('N639497'), read('N639497'))).toEqual({ no: '39497', sure: true })
    // 7 hane: işaret + kapanış; ilk okuma doğrular
    expect(stampNumber(read('N5203261'), read('N203261'))).toEqual({ no: '20326', sure: true })
    expect(stampNumber(read('N520326]'), undefined)).toEqual({ no: '20326', sure: true })
  })
  it('soluk damgadan tahmin kesin sayılmaz; ilk okuma aynı numarayı içeriyorsa kesinleşir', () => {
    const guess = readStamp([{ text: '26725', x: 0, guess: true }])
    expect(stampNumber(guess, undefined)).toEqual({ no: '26725', sure: false, guess: true })
    expect(stampNumber(guess, read('N26725'))).toEqual({ no: '26725', sure: true, guess: true })
    const p = parseVehicleContract(photo(contract({ stamp: 'MODELI' })), [{ ...blue('26725')[0], guess: true }])
    expect(p.no).toBe('26725')
    expect(p.checks.find((c) => c.name === 'belgeNo')).toEqual({
      name: 'belgeNo',
      ok: false,
      msg: 'Belge no soluk damgadan tahmin edildi (26725); damgaya bakıp kontrol edin',
    })
  })

  it('yalnız ilk okuma varsa belirsiz 6 haneyi kesin saymaz', () => {
    expect(stampNumber(undefined, read('N203261'))).toEqual({ no: '03261', sure: false })
    expect(stampNumber(undefined, read('N19'))).toEqual({ sure: false })
    expect(stampNumber(undefined, undefined)).toEqual({ sure: false })
  })
  it('tarih / yevmiye satırlarını ve ayrı "No" kutusunu tanır', () => {
    expect(readStamp([{ text: 'Tarih: 17/08/2026', x: 0 }])).toBeUndefined()
    expect(readStamp([{ text: 'Yev.No: 12345', x: 0 }])).toBeUndefined()
    expect(readStamp([
      { text: 'No', x: 2195 },
      { text: '15607', x: 2226 },
    ])).toEqual({ digits: '15607', prefix: true })
  })
})

describe('taraflar', () => {
  it('ad ile numara aynı satırda ya da alt alta; adres ve vekil alınmaz', () => {
    expect(firstParty([`AHMET YILMAZ ${SELLER}`, 'Mimar Sinan Mah. No: 1'])).toEqual({ name: 'AHMET YILMAZ', id: SELLER })
    expect(firstParty(['MEHMET ALÍ DEMIR', `${BUYER} (536 277 66 42 )`, 'Fatih Mah.'])).toEqual({ name: 'MEHMET ALİ DEMIR', id: BUYER })
    expect(firstParty(['(1/4 Hisse) ARİF KAYA', SELLER, 'Pamuklar Mah.', '(1/4 Hisse) VELİ KAYA', PROXY])).toEqual({ name: 'ARİF KAYA', id: SELLER })
    expect(firstParty(['VEKİLİ:', `HASAN DEMİR ${PROXY}`])).toEqual({})
    expect(firstParty(['ABC OTOMOTİV SANAYİ VE', `TİCARET LTD. ŞTİ. ${VKN}`])).toEqual({ name: 'ABC OTOMOTİV SANAYİ VE TİCARET LTD. ŞTİ.', id: VKN })
    // Numara yoksa ad yine alınır, adres ad sayılmaz
    expect(firstParty(['AYŞE KARA', 'Safa Mah. Kıvılcım Sk. No: 7'])).toEqual({ name: 'AYŞE KARA' })
  })
  it('onay paragrafındaki numara–ad eşleri', () => {
    expect(bodyPairs(`bildiren ${SELLER} T.C. kimlik numaralı AHMET YILMAZ ile gösterdiği ${BUYER} T.C. kimlik numarali MEHMET ALİ DEMİR isimli`)).toEqual([
      { id: SELLER, name: 'AHMET YILMAZ' },
      { id: BUYER, name: 'MEHMET ALİ DEMİR' },
    ])
  })
  it('adın Türkçe harflerini diğer okumadan tamamlar', () => {
    expect(mergeNames('MUHAMMED ALI SARITAS', ['MUHAMMED ALİ SARITAŞ'])).toBe('MUHAMMED ALİ SARITAŞ')
    expect(mergeNames('ALİ', ['VELİ'])).toBe('ALİ')
  })
})

describe('sözleşme ayrıştırma', () => {
  it('tanır; fiş ya da fatura fotoğrafını sözleşme sanmaz', () => {
    expect(isVehicleContract(contract())).toBe(true)
    expect(isVehicleContract([line('MIGROS', 100, 100), line('TOPLAM *170,00', 100, 200), line('SATIŞ', 100, 300), line('ALICI', 100, 400)])).toBe(false)
  })

  it('damga bölgesi başlığın ortasından sağ kenara, tarihten plaka satırının altına', () => {
    const r = stampRegion(photo(contract()))!
    expect(r.x).toBeCloseTo(840 + 1130 / 2, 0)
    expect(r.y).toBe(107)
    expect(r.x + r.w).toBe(3024)
    expect(r.y + r.h).toBeGreaterThan(478 + 56)
  })

  it('tarih, belge no, plaka, bedel, satıcı ve alıcı (alıcı vekili yok sayılır)', () => {
    const p = parseVehicleContract(photo(contract()), blue('N520326]'))
    expect(p).toMatchObject({
      date: '2026-08-17',
      no: '20326',
      plate: '06ABC123',
      price: 170000,
      seller: { name: 'AHMET YILMAZ', id: SELLER },
      // "ALÍ" düzeltilir, "DEMIR" onay paragrafındaki "DEMİR" ile tamamlanır
      buyer: { name: 'MEHMET ALİ DEMİR', id: BUYER },
      confidence: 1,
    })
    expect(p.checks.every((c) => c.ok)).toBe(true)
  })

  it('damga okuması yoksa ilk okumadan tahmin eder ve uyarır', () => {
    const p = parseVehicleContract(photo(contract()))
    expect(p.no).toBe('03261')
    expect(p.checks.find((c) => c.name === 'belgeNo')).toMatchObject({ ok: false })
  })

  it('birden çok satıcıda yalnız ilki, satıcı vekili yok sayılır', () => {
    const sellers = [
      line('SATICILAR', 663, 1903, 320),
      line('(1/4 Hisse) ARİF KAYA', 667, 1958, 800),
      line(SELLER, 667, 2020, 340),
      line('Pamuklar Mah. Karaçam Sk. No: 4 / 5', 667, 2080, 900),
      line('(1/4 Hisse) VELİ KAYA', 667, 2400, 800),
      line(PROXY, 667, 2460, 340),
    ]
    const p = parseVehicleContract(photo(contract({ sellerRows: sellers }).filter((l) => l.text !== 'SATICI')), blue('24855'))
    expect(p.seller).toEqual({ name: 'ARİF KAYA', id: SELLER })

    const withProxy = [line(`AHMET YILMAZ ${SELLER}`, 667, 1958, 720), line('Ahi Evran Mah. 185 Cad.', 667, 2012, 900), line('VEKILI:', 667, 2072, 190), line(`HASAN DEMİR ${PROXY}`, 667, 2120, 660)]
    expect(parseVehicleContract(photo(contract({ sellerRows: withProxy })), blue('24855')).seller).toEqual({ name: 'AHMET YILMAZ', id: SELLER })
  })

  it('iki sütuna taşan adres satırı taraf bloğunu bitirmez', () => {
    const sellerRows = [line(`AHMET YILMAZ ${SELLER}`, 667, 1958, 720), line('Safa Mah. Kıvılcım Sk. No: 7 / 7 Sancaktepe Fatih Mah. Töre Sk. No: 18', 667, 2012, 2200)]
    const buyerRows = [line('MEHMET ALİ DEMİR', 1752, 1941, 810), line(BUYER, 1758, 2075, 350)]
    const lines = contract({ sellerRows, buyerRows }).filter((l) => !l.text.includes(`${BUYER} T.C. kimlik`))
    expect(parseVehicleContract(photo(lines), blue('24855')).buyer).toEqual({ name: 'MEHMET ALİ DEMİR', id: BUYER })
  })

  it('bloktaki numara hatalıysa onay paragrafındaki alınır', () => {
    const rows = [line('AHMET YILMAZ 12345678951', 667, 1958, 720)]
    const p = parseVehicleContract(photo(contract({ sellerRows: rows })), blue('24855'))
    expect(p.seller.id).toBe(SELLER)
    expect(p.notes.join()).toMatch(/onay paragrafından/)
  })

  it('rakamla ve yazıyla bedel farklıysa uyarır', () => {
    const p = parseVehicleContract(photo(contract({ price: 'SATIŞ BEDELI : 180.000,00 Yüzyetmişbin Türk Lirası' })), blue('24855'))
    expect(p.price).toBe(180000)
    expect(p.checks.find((c) => c.name === 'bedel')).toMatchObject({ ok: false })
    expect(p.confidence).toBeLessThan(1)
  })

  it('OCR "SATIŞ"taki Ş\'yi düşürse de bedeli okur ("SATI BEDELI")', () => {
    const p = parseVehicleContract(photo(contract({ price: 'SATI BEDELI : 625.000,00 Altıyüzyirmibeşbin Türk Lirası' })), blue('24855'))
    expect(p.price).toBe(625000)
    expect(p.checks.find((c) => c.name === 'bedel')).toMatchObject({ ok: true })
  })

  it('ALICI etiketine telefon yapışmışsa da alıcı sütunu bulunur; numarası onay paragrafından ("$" = Ş)', () => {
    const lines = contract({
      buyerRows: [
        line('MEHMET ALÍ DEMIŞ', 1752, 1941, 810),
        line('Fatih Mah. Töre Sk. No: 18 / 15 Pursaklar /', 1754, 2010, 1130),
        line('ANKARA', 1760, 2070, 270),
      ],
    }).map((l) =>
      l.text === 'ALICI'
        ? { ...l, text: 'ALICI5362776649', quad: l.quad.map(([x, y], i) => [i === 1 || i === 2 ? x + 260 : x, y] as [number, number]) }
        : { ...l, text: l.text.replace('MEHMET ALİ DEMİR isimli', 'MEHMET ALI DEMI$ isimli') },
    )
    const p = parseVehicleContract(photo(lines), blue('24855'))
    expect(p.buyer).toEqual({ name: 'MEHMET ALİ DEMIŞ', id: BUYER })
    expect(p.notes.join()).toMatch(/Alıcının TCKN\/VKN'si onay paragrafından/)
  })

  it('Ğ\'nin "Č" okunmasını düzeltir', () => {
    const rows = [line(`EMRAH EROČLU ${SELLER}`, 667, 1958, 720)]
    expect(parseVehicleContract(photo(contract({ sellerRows: rows })), blue('24855')).seller.name).toBe('EMRAH EROĞLU')
  })
})

describe('kayıt', () => {
  const src = { file: 'C:/x/sozlesme.jpg', fileName: 'sozlesme.jpg', importedAt: '2026-09-25T10:00:00Z' }

  it('fotoğraf akışından tek kayıt; KDV %0, belge türü araç satış sözleşmesi', () => {
    const { invoices, problems } = invoicesFromPhoto(photo(contract()), [], src, src.importedAt, undefined, blue('N520326]'))
    expect(problems).toEqual([])
    expect(invoices).toHaveLength(1)
    const inv = invoices[0]
    expect(docKind(inv)).toBe('arac')
    expect(inv).toMatchObject({
      no: '20326',
      date: '2026-08-17',
      seller: { id: SELLER, name: 'AHMET YILMAZ' },
      buyer: { id: BUYER },
      lineTotal: 170000,
      taxInclusive: 170000,
      payable: 170000,
      vat: [{ rate: 0, base: 170000, amount: 0 }],
      source: { kind: 'photo' },
      vehicle: { plate: '06ABC123', confidence: 1 },
    })
    expect(inv.key).toBe(`ARAC|2026-08-17|${SELLER}|${BUYER}|06ABC123|170000`)
    expect(inv.issues.filter((i) => i.level === 'warn')).toEqual([])
    expect(awaitsReview(inv)).toBe(true)
  })

  it('okunamayan sözleşme kayıt yerine sorun olarak döner', () => {
    const lines = contract().filter((l) => !/SATI|ALICI|\d{11}/.test(l.text))
    const r = invoicesFromPhoto(photo(lines), [], src, src.importedAt)
    expect(r.invoices).toEqual([])
    expect(r.problems[0]).toMatch(/Araç satış sözleşmesi okunamadı/)
  })

  it('mükellef alıcıysa alış, satıcıysa satış; Ba/Bs ve kontrol listesinde görünür', () => {
    const inv = vehicleToInvoice(parseVehicleContract(photo(contract()), blue('24855')), src)
    const ix = clientIndex([
      { id: 'galeri', name: 'Galeri', taxIds: [BUYER] },
      { id: 'satan', name: 'Satan', taxIds: [SELLER] },
    ])
    expect(assignClients(inv, ix)).toEqual([
      { clientId: 'satan', direction: 'out' },
      { clientId: 'galeri', direction: 'in' },
    ])
    const db = { ...emptyDb(), invoices: [inv], settings: { clients: [{ id: 'galeri', name: 'Galeri', taxIds: [BUYER] }], parties: {} } }
    const rows = buildRows(db)
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ direction: 'in', base: 170000, vat: 0, counterparty: { id: SELLER } })
    expect(babsReport(rows, db).ba.map((b) => b.id)).toEqual([SELLER])
    expect(periodChecklist(rows)).toMatchObject({ unreviewedContracts: 1, unreviewedReceipts: 0 })
  })

  it('düzeltme alanları günceller, onaylar ve anahtarı korur', () => {
    const inv = vehicleToInvoice(parseVehicleContract(photo(contract())), src)
    const edited = applyVehicleEdit(inv, {
      date: '2026-08-18',
      no: '20326',
      plate: '06abc124',
      price: 175000,
      seller: { name: 'AHMET YILMAZ', id: SELLER },
      buyer: { name: 'MEHMET ALİ DEMİR', id: '98765432151' },
    })
    expect(edited.key).toBe(inv.key)
    expect(edited).toMatchObject({ no: '20326', date: '2026-08-18', payable: 175000, vat: [{ rate: 0, base: 175000, amount: 0 }], vehicle: { plate: '06ABC124', reviewed: true } })
    expect(edited.issues.filter((i) => i.level === 'warn').map((i) => i.msg)).toEqual(['Alıcı TCKN/VKN (98765432151) kontrol hanesi hatalı'])
    expect(isReviewed(edited)).toBe(true)
    expect(awaitsReview(edited)).toBe(false)
    expect(statusOf(edited)).toBe('checked')
  })
})
