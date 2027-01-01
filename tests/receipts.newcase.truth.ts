// examples/new case fotoğraflarının elle okunmuş doğru değerleri: bir fotoğrafta birden çok yazar kasa fişi ve yazar kasa /
// POS'tan basılmış e-Arşiv faturaları (BİM, File, Pavo cihazları). ids: kabul edilen VKN/TCKN'ler; date yoksa fişte okunamıyor.

import { withRealIds } from './helpers/samples'
import { TRUTH } from './receipts.truth'

export interface NewTruthReceipt {
  ids: string[]
  date?: string
  fisNo: string
  total: number
  vat: number
}

export interface TruthSlip {
  /** undefined: fotoğrafta tam görünmüyor (ör. rulonun kenar şeridinin altında); okunan no boş kalmalı, tahmin edilmemeli */
  no?: string
  date: string
  sellerId: string
  total: number
  vat: number
}

const W = (time: string) => `WhatsApp Image 2026-10-02 at ${time}.jpeg`

export const NEW_TRUTH: Record<string, NewTruthReceipt[]> = withRealIds({
  'e_arsiv_3.jpeg': [
    { ids: ['0199001035'], date: '2026-05-06', fisNo: '5', total: 370, vat: 33.64 },
    { ids: ['9099002012'], date: '2026-05-04', fisNo: '27', total: 280, vat: 25.45 },
    { ids: ['9099002020'], date: '2026-05-10', fisNo: '127', total: 1050, vat: 10.4 },
  ],
  'e_arsiv_4.jpeg': [
    { ids: ['5099001677'], date: '2026-05-13', fisNo: '2', total: 590, vat: 53.64 },
    { ids: ['10990011382'], date: '2026-05-14', fisNo: '31', total: 1377, vat: 13.63 },
    { ids: ['0199001084'], date: '2026-05-22', fisNo: '37', total: 2300, vat: 209.09 },
  ],
  'e_arsiv_5.jpeg': [
    { ids: ['40990015738'], date: '2026-07-23', fisNo: '5', total: 1000, vat: 166.67 },
    { ids: ['7099001882'], date: '2026-07-23', fisNo: '2', total: 700, vat: 116.67 },
    { ids: ['5099001708'], date: '2026-07-24', fisNo: '77', total: 4537.98, vat: 756.33 },
    { ids: ['7099001905'], date: '2026-07-25', fisNo: '3', total: 3900, vat: 650 },
    { ids: ['30990015210'], date: '2026-07-24', fisNo: '52', total: 1825, vat: 18.07 },
  ],
  'e_arsiv_6.jpeg': [
    { ids: ['3099001545'], date: '2026-07-17', fisNo: '4', total: 2564.01, vat: 427.34 },
    { ids: ['6099001832'], date: '2026-07-17', fisNo: '3', total: 890, vat: 80.91 },
    { ids: ['9099002038'], date: '2026-07-18', fisNo: '7', total: 472.5, vat: 4.68 },
    { ids: ['10990011832'], date: '2026-07-18', fisNo: '23', total: 550, vat: 91.67 },
    { ids: ['20990013880'], date: '2026-07-18', fisNo: '6', total: 2000, vat: 181.82 },
  ],
  'e_arsiv_7.jpeg': [
    { ids: ['30990014602'], date: '2026-07-08', fisNo: '43', total: 550, vat: 50 },
    { ids: ['20990013880'], date: '2026-07-09', fisNo: '1', total: 700, vat: 63.64 },
    { ids: ['3099001491'], date: '2026-07-11', fisNo: '5', total: 3350, vat: 304.55 },
  ],
  'e_arsiv_8.jpeg': [
    { ids: ['8099001922'], date: '2026-06-25', fisNo: '207', total: 333.95, vat: 23.75 },
    { ids: ['6099001832'], date: '2026-06-26', fisNo: '7', total: 915, vat: 83.18 },
    { ids: ['3099001545'], date: '2026-06-27', fisNo: '11', total: 1051.55, vat: 175.26 },
    { ids: ['6099001832'], date: '2026-06-27', fisNo: '2', total: 825, vat: 75 },
  ],
  'e_arsiv_single.jpeg': [],
  [W('18.31.37')]: [
    { ids: ['0199001019'], date: '2026-07-09', fisNo: '6', total: 2000, vat: 333.33 },
    { ids: ['9099001980'], date: '2026-07-11', fisNo: '12', total: 7500, vat: 1250 },
    { ids: ['6099001849'], date: '2026-07-22', fisNo: '5', total: 610, vat: 101.67 },
    { ids: ['6099001808'], date: '2026-07-24', fisNo: '3', total: 740, vat: 123.33 },
    { ids: ['9099001980'], date: '2026-07-25', fisNo: '5', total: 4000, vat: 666.67 },
  ],
  // Aynı fişlerin önceki fotoğrafları examples/receipt'te
  [W('18.31.46')]: TRUTH['WhatsApp Image 2026-09-23 at 16.01.59.jpeg'],
  [W('18.31.54')]: [
    { ids: ['6099001766'], date: '2026-07-21', fisNo: '4', total: 10000, vat: 1666.67 },
    { ids: ['60990017990'], date: '2026-07-21', fisNo: '1', total: 5000, vat: 454.55 },
    { ids: ['20990014016'], date: '2026-07-20', fisNo: '102', total: 450, vat: 40.91 },
    { ids: ['9099001980'], date: '2026-07-18', fisNo: '2', total: 4800, vat: 800 },
    { ids: ['6099001849'], date: '2026-07-16', fisNo: '2', total: 500, vat: 83.33 },
    { ids: ['6099001849'], date: '2026-07-14', fisNo: '7', total: 850, vat: 141.67 },
  ],
  [W('18.32.04')]: TRUTH['WhatsApp Image 2026-09-23 at 16.02.17.jpeg'],
  [W('18.32.11')]: [
    { ids: ['20990013958'], date: '2026-07-07', fisNo: '5', total: 1000, vat: 166.67 },
    { ids: ['9099001980'], date: '2026-07-06', fisNo: '5', total: 1100, vat: 183.33 },
    { ids: ['8099001963'], date: '2026-07-02', fisNo: '65', total: 750, vat: 68.18 },
  ],
  [W('18.32.28')]: [
    { ids: ['1099001326'], date: '2026-07-25', fisNo: '50', total: 1000, vat: 9.9 },
    { ids: ['5099001643'], date: '2026-07-25', fisNo: '2', total: 215, vat: 19.55 },
    { ids: ['50990017472'], date: '2026-07-26', fisNo: '5', total: 1260, vat: 114.55 },
    // Soluk baskı
    { ids: ['50990016932'], date: '2026-07-26', fisNo: '15', total: 1400, vat: 127.27 },
    { ids: ['9099002004'], date: '2026-07-26', fisNo: '7', total: 3500, vat: 318.18 },
    { ids: ['40990015660'], date: '2026-07-26', fisNo: '8', total: 1745, vat: 158.64 },
  ],
  [W('18.32.56')]: [
    { ids: ['1099001174'], date: '2026-07-19', fisNo: '4', total: 2500.09, vat: 416.68 },
    { ids: ['0199001122'], date: '2026-07-19', fisNo: '21', total: 250.84, vat: 41.81 },
    { ids: ['8099001930'], date: '2026-07-20', fisNo: '276', total: 141.7, vat: 7.07 },
    { ids: ['5099001716'], date: '2026-07-21', fisNo: '67', total: 3338.27, vat: 556.38 },
    { ids: ['10990011450'], date: '2026-07-20', fisNo: '4', total: 705, vat: 64.09 },
    { ids: ['1099001326'], date: '2026-07-20', fisNo: '50', total: 500, vat: 4.95 },
  ],
  [W('18.33.48')]: [
    { ids: ['10990013058'], date: '2026-06-28', fisNo: '4', total: 520, vat: 47.27 },
    // Tarih satırı çizilmiş
    { ids: ['5099001708'], fisNo: '8', total: 2557.49, vat: 426.25 },
    { ids: ['6099001758'], date: '2026-06-30', fisNo: '15', total: 897, vat: 81.55 },
    { ids: ['2099001369'], date: '2026-06-30', fisNo: '33', total: 130, vat: 11.82 },
  ],
  [W('18.34.20')]: [
    { ids: ['5099001732'], date: '2026-07-28', fisNo: '84', total: 7350, vat: 1225 },
    { ids: ['3099001482'], date: '2026-07-24', fisNo: '108', total: 3492.46, vat: 582.08 },
    { ids: ['3099001433'], date: '2026-07-22', fisNo: '28', total: 556, vat: 50.55 },
    { ids: ['3099001433'], date: '2026-07-22', fisNo: '29', total: 500, vat: 45.45 },
    { ids: ['10990011382'], date: '2026-07-21', fisNo: '22', total: 1205, vat: 11.93 },
    { ids: ['10990012990'], date: '2026-07-20', fisNo: '96', total: 8990, vat: 1498.33 },
  ],
  [W('18.34.37')]: [
    { ids: ['7099001858'], date: '2026-07-20', fisNo: '4', total: 950, vat: 86.36 },
    { ids: ['3099001482'], date: '2026-07-19', fisNo: '29', total: 3492.58, vat: 582.1 },
    { ids: ['0199001084'], date: '2026-07-14', fisNo: '22', total: 1640, vat: 149.09 },
    { ids: ['3099001482'], date: '2026-07-11', fisNo: '42', total: 3563.2, vat: 593.87 },
    { ids: ['4099001619'], date: '2026-07-10', fisNo: '16', total: 9000, vat: 1500 },
    { ids: ['4099001619'], date: '2026-07-09', fisNo: '6', total: 8600, vat: 1433.33 },
  ],
  [W('18.34.55')]: [
    { ids: ['1099001262'], date: '2026-06-24', fisNo: '4', total: 300, vat: 27.27 },
    { ids: ['3099001482'], date: '2026-06-25', fisNo: '133', total: 3568.75, vat: 594.79 },
    { ids: ['1099001262'], date: '2026-06-30', fisNo: '4', total: 250, vat: 22.73 },
  ],
  [W('18.35.14')]: [
    { ids: ['3099001482'], date: '2026-06-02', fisNo: '105', total: 3493.36, vat: 582.23 },
    { ids: ['3099001482'], date: '2026-06-09', fisNo: '56', total: 3399.15, vat: 566.53 },
    { ids: ['3099001425'], date: '2026-06-15', fisNo: '1', total: 700, vat: 116.67 },
    { ids: ['3099001474'], date: '2026-06-19', fisNo: '21', total: 1050, vat: 95.45 },
    { ids: ['0199001084'], date: '2026-06-17', fisNo: '17', total: 430, vat: 39.09 },
    { ids: ['3099001482'], date: '2026-06-17', fisNo: '69', total: 3319.61, vat: 553.27 },
  ],
  // 2026-11-24: muhasebecinin okunamayan örnekleri (aphos hatalı)
  '2026-09-09_144254-5bdb-image.jpg': [
    { ids: ['30990014534'], date: '2026-09-09', fisNo: '13', total: 1680, vat: 152.73 },
    { ids: ['7099001891'], date: '2026-09-10', fisNo: '125', total: 2000, vat: 333.33 },
    { ids: ['2099001343'], date: '2026-09-10', fisNo: '5', total: 3000, vat: 500 },
    { ids: ['5099001685', '30990014152'], date: '2026-09-11', fisNo: '24', total: 700, vat: 63.64 },
    { ids: ['10990012068'], date: '2026-09-12', fisNo: '5', total: 450, vat: 75 },
    { ids: ['1099001191'], date: '2026-09-15', fisNo: '30', total: 2000, vat: 333.33 },
  ],
  '2026-09-09_191902-419c-image.jpg': [
    { ids: ['1099001158'], date: '2026-09-02', fisNo: '16', total: 520, vat: 47.27 },
    { ids: ['0199001114'], date: '2026-09-06', fisNo: '120', total: 797.39, vat: 132.9 },
    { ids: ['40990016346'], date: '2026-09-09', fisNo: '9', total: 3000, vat: 500 },
    { ids: ['7099001913'], date: '2026-09-13', fisNo: '46', total: 704.25, vat: 117.38 },
    { ids: ['5099001669'], date: '2026-09-14', fisNo: '3', total: 600, vat: 100 },
    { ids: ['2099001377'], date: '2026-09-15', fisNo: '11', total: 1700, vat: 154.55 },
    { ids: ['4099001588'], date: '2026-09-16', fisNo: '58', total: 927.19, vat: 154.53 },
    { ids: ['50990016550'], date: '2026-09-16', fisNo: '142', total: 940, vat: 85.45 },
  ],
  '2026-10-14_144237-44df-image.jpg': [
    { ids: ['10990012204'], date: '2026-10-14', fisNo: '4', total: 1500, vat: 136.36 },
    { ids: ['10990012204'], date: '2026-10-17', fisNo: '4', total: 2800, vat: 254.55 },
    { ids: ['10990012204'], date: '2026-10-19', fisNo: '13', total: 815, vat: 74.09 },
    { ids: ['3099001482'], date: '2026-10-20', fisNo: '12', total: 780.73, vat: 130.12 },
    { ids: ['0199001027'], date: '2026-10-27', fisNo: '322', total: 790, vat: 131.67 },
    { ids: ['10990012204'], date: '2026-10-22', fisNo: '10', total: 800, vat: 72.73 },
    { ids: ['10990012204'], date: '2026-10-29', fisNo: '4', total: 1750, vat: 159.09 },
  ],
})

export const NEW_SLIPS: Record<string, TruthSlip[]> = withRealIds({
  'e_arsiv_3.jpeg': [{ no: 'U212026000033088', date: '2026-05-03', sellerId: '6099001782', total: 498.16, vat: 19.04 }],
  'e_arsiv_4.jpeg': [{ no: 'PB82026000000358', date: '2026-05-19', sellerId: '0199001068', total: 2551.9, vat: 231.96 }],
  'e_arsiv_5.jpeg': [{ no: 'T072026123923228', date: '2026-07-21', sellerId: '1099001288', total: 124, vat: 1.23 }],
  'e_arsiv_6.jpeg': [{ no: 'T072026112994024', date: '2026-07-19', sellerId: '1099001288', total: 119, vat: 8.88 }],
  'e_arsiv_7.jpeg': [{ no: 'T072026040280165', date: '2026-07-08', sellerId: '1099001288', total: 930.5, vat: 86.44 }],
  'e_arsiv_8.jpeg': [{ no: 'T062026160375540', date: '2026-06-25', sellerId: '1099001288', total: 110, vat: 8.92 }],
  'e_arsiv_single.jpeg': [{ no: 'Y062026006040471', date: '2026-06-19', sellerId: '3099001512', total: 3547.1, vat: 64.7 }],
  // Pavo; karekod GİB'in değil (p.pavo.com.tr bağlantısı)
  '2026-09-09_144254-5bdb-image.jpg': [{ no: 'X222026000019695', date: '2026-09-10', sellerId: '1099001318', total: 1610.4, vat: 226.03 }],
  // Buruşuk; belge no ve ETTN'nin son hanesi rulonun kenar şeridinin altında, karekod fotoğrafta yok
  '2026-10-14_144237-44df-image.jpg': [{ date: '2026-10-29', sellerId: '10990011696', total: 2639, vat: 239.91 }],
})
