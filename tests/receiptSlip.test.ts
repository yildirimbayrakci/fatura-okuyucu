// Bir fotoğrafta yan yana fişler ve fiş gibi basılmış e-Arşiv faturalar (BİM, Pavo): yapay OCR satırlarıyla ayırma ve okuma.

import { describe, expect, it } from 'vitest'
import { parsePhotoDocs, parseReceiptsFromOcr, type OcrLineIn } from '../src/core/receipt'
import { invoicesFromPhoto } from '../src/core/receipt/photo'

// Satırları [x, y, metin] olarak yerleştirir (satır yüksekliği 30 px, karakter 16 px).
function lines(spec: [number, number, string][]): OcrLineIn[] {
  return spec.map(([x, y, text]) => {
    const w = text.length * 16
    return { text, score: 0.95, quad: [[x, y], [x + w, y], [x + w, y + 30], [x, y + 30]] }
  })
}

// Dar bir lokanta fişi
const SILAN: [number, number, string][] = [
  [100, 0, 'ŞİLAN PİDE KEBAP SALONU'],
  [100, 40, 'ULUS V.D. 0720162128'],
  [100, 80, 'FİŞ NO : 0017'],
  [300, 80, 'TARİH: 17/06/26'],
  [100, 160, 'Yemek Bedeli'],
  [300, 160, '%10'],
  [400, 160, '*430,00'],
  [100, 200, 'TOPKDV'],
  [400, 200, '*39,09'],
  [100, 240, 'TOPLAM'],
  [400, 240, '*430,00'],
  [100, 300, 'EKÜ NO:0001'],
  [350, 300, 'Z NO:0135'],
]

// Yanındaki akaryakıt fişi: "50,320 LT X 65,97" satırı soldakinin TOPLAM satırıyla aynı hizada
const FUEL: [number, number, string][] = [
  [560, 0, 'ERYAMAN PETROL İNŞ.SAN.VE'],
  [560, 40, 'Ulus VD:3760291060'],
  [560, 120, '17 06 2026'],
  [800, 120, '13:19'],
  [560, 160, 'FİŞ NO: 0069'],
  [560, 240, '50,320 LT X 65,97'],
  [560, 280, 'MOTORIN SVPD'],
  [760, 280, '%20'],
  [860, 280, '*3.319,61'],
  [560, 320, 'TOPKDV'],
  [860, 320, '*553,27'],
  [560, 360, 'TOPLAM'],
  [860, 360, '*3.319,61'],
]

// BİM'in yazar kasasından basılmış e-Arşiv fatura (KDV tablosu: oran, matrah, KDV, KDV dahil)
const BIM: [number, number, string][] = [
  [1100, 0, 'E-Arsiv Fatura'],
  [1000, 40, 'BIM BIRLESIK MAGAZALAR A.S.'],
  [1000, 80, 'SARAY FATIH MAH.FATIH SULTAN MEHMET'],
  [1000, 120, 'CAD. NO:74/A PURSAKLAR / ANKARA'],
  [1000, 160, 'Büyük Mükellefler VDM 1750051846'],
  [1000, 200, 'FATURA NO:T062026160375540'],
  [1000, 240, '25.06.2026 18:43'],
  [1400, 240, 'Sira No : 112'],
  [1000, 280, 'ETTN93ebfb51-226a-4d88-a805-219729bad47a'],
  [1000, 340, 'TCKN/VKN:11111111111-NIHAI TÜKETICI'],
  [1000, 380, 'ANIMASYON BALON SETI %20'],
  [1450, 380, '*49.00'],
  [1000, 420, 'ISTIRIDYE MAN. 200G %1.'],
  [1450, 420, '*60.00'],
  [1000, 460, 'ALISVERIS POSETI BIM %20'],
  [1450, 460, '*1.00'],
  [1000, 500, 'TOPLAM KDV'],
  [1450, 500, '*8.92'],
  [1000, 540, 'Odenecek KDV Dahil Tutar'],
  [1450, 540, '*110.00'],
  [1000, 580, 'Banka Kredi Karti (1)'],
  [1450, 580, '*110.00'],
  [1000, 620, 'KDV MATRAH KDV TUTAR KDV DAHIL'],
  [1000, 660, '%1.'],
  [1100, 660, '59.41'],
  [1300, 660, '*0.59'],
  [1450, 660, '*60.00'],
  [1000, 700, '%20'],
  [1100, 700, '41.67'],
  [1300, 700, '*8.33'],
  [1450, 700, '*50.00'],
  [1000, 900, 'POS:2 - 378025 - R**** Y**** G9507116982'],
]

// Pavo cihazından e-Arşiv: unvan bloğu başlığın üstünde, "%" OCR'da "9" / "96" okunmuş, altında banka slibi
const PAVO: [number, number, string][] = [
  [1000, 0, 'Makbul Mağazacılık A.Ş.'],
  [1000, 40, 'Kardelen Mah. Şehit Kaymakam'],
  [1000, 80, 'Yenimahalle / Ankara'],
  [1000, 120, 'Mersis No: 0614101667200001'],
  [1000, 160, 'Esenyurt Vergi Dairesi VKN: G141016672'],
  [1300, 240, 'E-ARŞİV FATURA'],
  [1200, 280, 'GMU 507 Tebliğine uygundur.'],
  [1000, 330, 'Tarih/Saat'],
  [1350, 330, '03.05.2026 16:11'],
  [1000, 370, 'Satış No'],
  [1400, 370, 'cwPA4ZtFwk'],
  [1000, 410, 'Belge No'],
  [1300, 410, 'U212026000033088'],
  [1000, 450, 'Müşteri VKN/TCKN'],
  [1400, 450, '11111111111'],
  [1000, 500, 'Kasa Poşeti'],
  [1300, 500, '920'],
  [1450, 500, '1,00'],
  [1000, 540, 'Karanfil Yağı'],
  [1300, 540, '%20'],
  [1450, 540, '89,00'],
  [1000, 580, 'Türk Kahvesi'],
  [1300, 580, '%601'],
  [1450, 580, '408,16'],
  [1000, 630, 'TOPLAM KDV'],
  [1450, 630, '19,04 TL'],
  [1000, 670, 'TOPLAM'],
  [1450, 670, '498,16 TL'],
  [1000, 710, 'KDV Oranı'],
  [1300, 710, 'KDV'],
  [1450, 710, 'Toplam'],
  [1000, 750, '%20'],
  [1300, 750, '15,00'],
  [1450, 750, '90,00 TL'],
  [1000, 790, '%601'],
  [1300, 790, '4,04'],
  [1450, 790, '408,16 TL'],
  [1100, 850, 'ÖDEMELER'],
  [1000, 890, 'TARİH: 03.05.2026'],
  [1400, 890, 'SAAT: 16:11'],
  [1000, 930, 'İŞYERİ:000000001524597'],
  [1100, 1000, 'TOPLAM 498,16 TL'],
  [1000, 1040, 'ONAY KODU: 282272'],
]

const SRC = { file: 'C:/x/foto.jpg', fileName: 'foto.jpg' }

describe('fotoğrafta birden çok belge', () => {
  it('yan fişin aynı hizadaki "LT X" satırı çapayı genişletmez: iki fiş de bulunur', () => {
    const found = parseReceiptsFromOcr(lines([...SILAN, ...FUEL]))
    expect(found.map((f) => [f.total, f.fisNo, f.taxId])).toEqual([
      [430, '17', '0720162128'],
      [3319.61, '69', '3760291060'],
    ])
    // İki haneli yıl ("17/06/26") ve ayırıcısı boşluk olan tarih ("17 06 2026")
    expect(found.map((f) => f.date)).toEqual(['2026-06-17', '2026-06-17'])
  })

  it('fişin yanındaki BİM e-Arşivi ayrı belge olarak okunur; içindeki toplamlar fiş sayılmaz', () => {
    const { receipts, slips } = parsePhotoDocs(lines([...SILAN, ...BIM]))
    expect(receipts.map((r) => r.total)).toEqual([430])
    expect(slips).toHaveLength(1)
    const s = slips[0]
    expect([s.no, s.date, s.sellerId, s.sellerName, s.buyerId, s.ettn]).toEqual([
      'T062026160375540',
      '2026-06-25',
      '1750051846',
      'BIM BIRLESIK MAGAZALAR A.S.',
      '11111111111',
      '93ebfb51-226a-4d88-a805-219729bad47a',
    ])
    expect(s.vat).toEqual([
      { rate: 1, base: 59.41, amount: 0.59 },
      { rate: 20, base: 41.67, amount: 8.33 },
    ])
    expect([s.total, s.vatTotal]).toEqual([110, 8.92])
    expect(s.items).toEqual(['ANIMASYON BALON SETI', 'ISTIRIDYE MAN. 200G', 'ALISVERIS POSETI BIM'])
    expect(s.problems).toEqual([])
  })

  it('Pavo e-Arşivi: unvan başlığın üstünde, oranlar tutarlardan, banka slibindeki TOPLAM ayrı belge değil', () => {
    const r = invoicesFromPhoto({ width: 2000, height: 1200, lines: lines(PAVO) }, [], SRC, '2026-10-21T00:00:00Z')
    expect(r.problems).toEqual([])
    expect(r.invoices).toHaveLength(1)
    const inv = r.invoices[0]
    expect([inv.scenario, inv.type, inv.no, inv.date, inv.key]).toEqual(['EARSIVFATURA', 'SATIS', 'U212026000033088', '2026-05-03', '6141016672|U212026000033088'])
    // "G141016672": VKN'nin başındaki 6 harf okunmuş
    expect(inv.seller).toEqual({ id: '6141016672', name: 'Makbul Mağazacılık A.Ş.' })
    expect(inv.buyer.id).toBe('11111111111')
    expect(inv.vat).toEqual([
      { rate: 20, base: 75, amount: 15 },
      { rate: 1, base: 404.12, amount: 4.04 },
    ])
    expect([inv.lineTotal, inv.taxInclusive, inv.payable]).toEqual([479.12, 498.16, 498.16])
    expect(inv.source.kind).toBe('photo')
    expect(inv.source.region).toBeDefined()
    expect(inv.itemsText).toBe('Kasa Poşeti | Karanfil Yağı | Türk Kahvesi')
    // Karekodsuz okundu: kontrol uyarısı; başka uyarı yok
    expect(inv.issues.filter((i) => i.level === 'warn').map((i) => i.msg)).toEqual(['Karekod okunamadı; bilgiler fotoğraftaki yazılardan okundu, kontrol edin'])
  })

  it('e-Arşivin karekodu bölgesinde çözüldüyse kayıt karekoddan, unvan fişin başlığından', () => {
    const qr = JSON.stringify({
      vkntckn: '1750051846',
      avkntckn: '11111111111',
      senaryo: 'EARSIVFATURA',
      tip: 'SATIS',
      tarih: '2026-06-25',
      no: 'T062026160375540',
      ettn: '93ebfb51-226a-4d88-a805-219729bad47a',
      parabirimi: 'TRY',
      malhizmettoplam: '101.08',
      'kdvmatrah(1)': '59.41',
      'hesaplanankdv(1)': '0.59',
      'kdvmatrah(20)': '41.67',
      'hesaplanankdv(20)': '8.33',
      vergidahil: '110.00',
      odenecek: '110.00',
    })
    const r = invoicesFromPhoto({ width: 2000, height: 1200, lines: lines([...SILAN, ...BIM]) }, [{ text: qr, x: 1300, y: 820 }], SRC, '2026-10-21T00:00:00Z')
    expect(r.invoices.map((i) => i.scenario)).toEqual(['EARSIVFATURA', 'OKCFIS'])
    const e = r.invoices[0]
    expect([e.no, e.ettn, e.qrRaw === qr, e.seller.name, e.payable]).toEqual(['T062026160375540', '93ebfb51-226a-4d88-a805-219729bad47a', true, 'BIM BIRLESIK MAGAZALAR A.S.', 110])
    expect(e.source.region).toBeDefined()
  })

  it('FİŞ NO etiketinin bozuk okunuşları; POS NO / İŞLEM NO / e-Arşivin "S No"su fiş no değildir', () => {
    const receipt = (fis: string, extra: [number, number, string][] = []) =>
      parseReceiptsFromOcr(
        lines([
          [100, 0, 'ÖRNEK BÜFE'],
          [100, 40, 'ETİMESGUT VD 9050306791'],
          [100, 80, '24 07 2026'],
          [100, 120, fis],
          [100, 200, 'TOST'],
          [300, 200, '%10'],
          [400, 200, '*110,00'],
          [100, 240, 'KDV'],
          [400, 240, '*10,00'],
          [100, 280, 'TOPLAM'],
          [400, 280, '*110,00'],
          ...extra,
        ]),
      )[0].fisNo
    expect(receipt('IS NO: 0003')).toBe('3')
    expect(receipt('rt$ NO: 0002')).toBe('2')
    expect(receipt('=is No: 0004')).toBe('4')
    expect(receipt('FI$ NO: C008')).toBe('8')
    expect(receipt('POS NO: 02115240')).toBeUndefined()
    expect(receipt('ISLEM NO: 000163')).toBeUndefined()
    expect(receipt('S No: 1068')).toBeUndefined()
  })

  it('"5 000,00" gibi bölünmüş tutar kalem sayılmaz; KDV toplamlardan hesaplanır', () => {
    const [r] = parseReceiptsFromOcr(
      lines([
        [100, 0, 'ERFİDAN HALI MOBİLYA'],
        [100, 40, 'YILDIRIM BEYAZIT V 61945074624'],
        [100, 80, '21-07-2026'],
        [350, 80, 'FİŞ NO 1'],
        [100, 160, 'HALI'],
        [300, 160, '%10'],
        [400, 160, '5 000,00'],
        [100, 200, 'TOPKDV'],
        [400, 200, '*454,55'],
        [100, 240, 'TOPLAM'],
        [400, 240, '*5.000,00'],
      ]),
    )
    expect([r.total, r.vatTotal]).toEqual([5000, 454.55])
    expect(r.vatByRate.map((v) => [v.rate, v.amount])).toEqual([[10, 454.55]])
  })
})

// 2026-11-24 "aphos hatalı" örneklerindeki OCR bozulmaları (kişi adları ve kimlik / belge numaraları uydurma)
describe('bozuk okunan e-Arşiv ve fiş satırları', () => {
  it('Pavo e-Arşiv: "10.09 2026" tarihi, "ETIN" etiketi ve "/" okunan f; okunamayan belge no uyarılır', () => {
    const changed: Record<string, string> = {
      '03.05.2026 16:11': '03.05 2026 16 11',
      'TARİH: 03.05.2026': 'TARİH: 03 05 2026',
      'Satış No': 'ETIN 0a1b2c3d-4e5f-7a6b-9c8d-3a4b/5c6d7e8',
      U212026000033088: 'X2200695',
    }
    const spec = PAVO.filter(([, , t]) => t !== 'cwPA4ZtFwk').map(([x, y, t]) => [x, y, changed[t] ?? t] as [number, number, string])
    const r = invoicesFromPhoto({ width: 2000, height: 1200, lines: lines(spec) }, [], SRC, '2026-11-24T00:00:00Z')
    expect(r.invoices).toHaveLength(1)
    const inv = r.invoices[0]
    expect([inv.no, inv.date, inv.ettn, inv.payable]).toEqual(['', '2026-05-03', '0a1b2c3d-4e5f-7a6b-9c8d-3a4bf5c6d7e8', 498.16])
    expect(inv.issues.map((i) => i.msg)).toContain('Belge no okunamadı')
  })

  // Buruşuk fiş: toplam satırının ayırıcıları düşmüş ("2.639,00 TL" -> "26390011"), oranlar "3610" / "9010" / "%610",
  // belge no'nun son hanesi kenar şeridinin altında
  const CRUMPLED: [number, number, string][] = [
    [1000, 0, 'MEHMET ÖRNEK'],
    [1000, 40, 'İVEDİKOSB MAH İVEDİKOSB MAHALLESİ'],
    [1000, 80, 'ANKARA YENİMAHALLE/ ANKARA'],
    [1000, 120, '12345678950'],
    [1250, 180, 'E-ARŞİV FATURA'],
    [1000, 230, 'Tarih/Saat'],
    [1350, 230, '29001182'],
    [1000, 270, 'Belge No'],
    [1300, 270, 'ABC202600000741'],
    [1000, 310, 'ETTN 0a1b2c3d-1111-7222-9333-44445555666'],
    [1000, 350, 'Müşteri VKN/TCKN'],
    [1400, 350, '11111111111'],
    [1000, 400, 'INDIRIMLI CEDRIC'],
    [1300, 400, '3610'],
    [1450, 400, '210.00'],
    [1000, 440, '1.000 kila x 1.520.00 TL/Ada'],
    [1000, 480, 'FISTIKLI SOGUK KADAYIF KG'],
    [1300, 480, '9010'],
    [1450, 480, '1.520.00'],
    [1000, 520, 'CEVIZLI SOGUK KADAYIF KG'],
    [1300, 520, '%610'],
    [1450, 520, '909.00'],
    [1000, 570, 'TOPIAMNDV'],
    [1450, 570, '259911'],
    [1000, 610, 'TOPLAM'],
    [1450, 610, '26390011'],
  ]

  it('toplam okunamazsa kalemlerin toplamı, TOPLAM satırının rakamlarıyla uyuşuyorsa alınır; eksik belge no tahmin edilmez', () => {
    const r = invoicesFromPhoto({ width: 2000, height: 1200, lines: lines(CRUMPLED) }, [], SRC, '2026-11-24T00:00:00Z')
    expect(r.problems).toEqual([])
    expect(r.invoices).toHaveLength(1)
    const inv = r.invoices[0]
    expect([inv.no, inv.seller.id, inv.seller.name, inv.payable]).toEqual(['', '12345678950', 'MEHMET ÖRNEK', 2639])
    expect(inv.vat).toEqual([{ rate: 10, base: 2399.09, amount: 239.91 }])
    const warns = inv.issues.filter((i) => i.level === 'warn').map((i) => i.msg)
    expect(warns).toContain('Belge no eksik okundu (ABC202600000741…); fişten tamamlayın')
    expect(warns.some((w) => w.startsWith('Toplam satırı net okunamadı'))).toBe(true)
  })

  it('kalem toplamı TOPLAM satırıyla uyuşmazsa toplam uydurulmaz', () => {
    const spec = CRUMPLED.map(([x, y, t]) => [x, y, t === '26390011' ? '26890011' : t] as [number, number, string])
    const r = invoicesFromPhoto({ width: 2000, height: 1200, lines: lines(spec) }, [], SRC, '2026-11-24T00:00:00Z')
    expect(r.invoices).toHaveLength(0)
    expect(r.problems[0]).toMatch(/e-Arşiv faturası okunamadı \(MEHMET ÖRNEK\)/)
  })

  it('"FIS: C46" (NO düşmüş) fiş no; tek oranlı fişte basılı KDV (cihaz yuvarlaması) kullanılır', () => {
    const [r] = parseReceiptsFromOcr(
      lines([
        [100, 0, 'SAN PETROL'],
        [100, 40, 'TICARET SAN. LTD.STI'],
        [100, 80, 'SARACALAR MAH. ÖZAL B.V.NO:194/B'],
        [100, 120, 'Y.GALIP VD:7980358492'],
        [100, 160, '13-09-2026'],
        [350, 160, '18:03'],
        [100, 200, 'FIS: C46'],
        [100, 240, '21,28 LT X 33,09'],
        [100, 280, 'OTOGAZ LPG'],
        [400, 280, '704,25'],
        [100, 320, 'KDV'],
        [400, 320, '*117,38'],
        [100, 360, 'TOPLAM'],
        [400, 360, '704,25'],
        [100, 420, 'EKÜ NO: 0001'],
        [350, 420, 'Z NO: 0420'],
      ]),
    )
    expect([r.fisNo, r.taxId, r.total]).toEqual(['46', '7980358492', 704.25])
    expect(r.vatByRate).toEqual([{ rate: 20, gross: 704.25, base: 586.87, amount: 117.38 }])
  })

  it('unvan: selam satırı atlanır, adres yazılmış satırdan ticari ekli kısım alınır', () => {
    const tail = (y: number): [number, number, string][] => [
      [100, y, 'MOTORIN %20'],
      [400, y, '*790,00'],
      [100, y + 40, 'KDV'],
      [400, y + 40, '*131,67'],
      [100, y + 80, 'TOPLAM'],
      [400, y + 80, '*790,00'],
    ]
    const [akka] = parseReceiptsFromOcr(
      lines([
        [100, 0, 'AKKA'],
        [100, 40, 'NAK.PET.İNŞ.GID.OTOM.TİC.A.$.'],
        [100, 80, 'İVEDİKKÖY MAH.ANADOLU BLV.NO:262'],
        [100, 120, 'TEL:0312 332 50 18'],
        [100, 160, 'YİNE BEKLERİZ'],
        [100, 200, 'YENİMAHALLE VERGİ DAİRESİ'],
        [100, 240, '0280449408'],
        [100, 280, '27-10-2026'],
        [350, 280, 'FİŞ NO: 0322'],
        ...tail(320),
      ]),
    )
    expect([akka.businessName, akka.taxId]).toEqual(['AKKA NAK.PET.İNŞ.GID.OTOM.TİC.A.Ş.', '0280449408'])
    const [shell] = parseReceiptsFromOcr(
      lines([
        [100, 0, 'SHELL PETROL A.Ş. ŞEVKAT MAH.'],
        [100, 40, 'ŞEHİT ÖMER HALİS DEMİR'],
        [100, 80, 'BLV.NO:199 06300 KEÇİÖREN/'],
        [100, 120, 'ANKARA'],
        [100, 160, 'VERGİ DAİRESİ: BÜYÜKMÜKELLEFLER'],
        [100, 200, 'VKN/TCKN:7690007614'],
        [100, 240, '10-09-2026'],
        [350, 240, '11:18'],
        [100, 280, 'FİŞ NO:0125'],
        ...tail(320),
      ]),
    )
    expect([shell.businessName, shell.taxId]).toEqual(['SHELL PETROL A.Ş.', '7690007614'])
  })

  it("kontrol hanesi tutmayan TCKN'de tek rakam düzeltilir ve uyarılır", () => {
    const [r] = parseReceiptsFromOcr(
      lines([
        [100, 0, 'ÖRNEK ÇORBA'],
        [100, 40, 'KÜÇÜKÇEKMECE/İSTANBUL'],
        [100, 80, 'K.ÇEKMECE VD:12345078950'],
        [100, 120, 'TARİH: 16-09-2026'],
        [100, 160, 'FİŞ NO: 0142'],
        [100, 200, 'YİYECEK %10'],
        [400, 200, '*940,00'],
        [100, 240, 'TOPKDV'],
        [400, 240, '*85,45'],
        [100, 280, 'TOPLAM'],
        [400, 280, '*940,00'],
      ]),
    )
    expect([r.taxId, r.taxIdRead]).toEqual(['12345678950', '12345078950'])
    expect(r.checks.find((c) => c.name === 'vergiNo')).toEqual({
      name: 'vergiNo',
      ok: false,
      msg: 'Vergi no 12345078950 okundu, kontrol hanesi tutmadığı için tek rakamı düzeltilerek 12345678950 alındı; kontrol edin',
    })
  })
})
