import { describe, expect, it } from 'vitest'
import { invoiceFromQr } from '../src/core/build'
import { parseQrPayload } from '../src/core/qr'

describe('parseQrPayload', () => {
  it('GİB kılavuz örneğini okur', () => {
    const r = parseQrPayload(
      '{"vkntckn":"1111111111", "avkntckn":"1111111111", "senaryo":"TEMELFATURA", "tip":"SATIS", "tarih":"2022-08-17", "no":"GIB2022000000001", "ettn":"04e26a62-7c00-46d0-878c-6f7c60834525", "parabirimi":"TRY", "malhizmettoplam":"1000.00", "kdvmatrah(8)":"1000.00", "hesaplanankdv(8)":"80.00", "vergidahil":"1080.00", "odenecek":"1080.00"}',
    )
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.data).toMatchObject({
      sellerId: '1111111111',
      buyerId: '1111111111',
      scenario: 'TEMELFATURA',
      type: 'SATIS',
      date: '2022-08-17',
      no: 'GIB2022000000001',
      ettn: '04e26a62-7c00-46d0-878c-6f7c60834525',
      currency: 'TRY',
      lineTotal: 1000,
      taxInclusive: 1080,
      payable: 1080,
    })
    expect(r.data.vat).toEqual([{ rate: 8, base: 1000, amount: 80 }])
  })

  it('kılavuzdaki boşluklu anahtarı ("hesaplanankdv (8)") tanır', () => {
    const r = parseQrPayload('{"vkntckn":"1","no":"GIB2022000000011","kdvmatrah(8)":"500.00","hesaplanankdv (8)":"40.00"}')
    expect(r.ok && r.data.vat).toEqual([{ rate: 8, base: 500, amount: 40 }])
  })

  it('PascalCase anahtarları ve farklı adları tanır (VknTckn, MalHizmet, KdvMatrahi)', () => {
    const r = parseQrPayload(`{
      "VknTckn": "3099001504", "AVknTckn": "2222222222", "Senaryo": "TICARIFATURA", "Tip": "ISTISNA",
      "Tarih": "2026-07-13", "No": "FAR2026000000109", "Ettn": "FE814805-1629-42EC-9235-DE7AF8E3DF39",
      "ParaBirimi": "TRY", "MalHizmet": "17500.00", "Vergidahil": "17500.00", "Odenecek": "17500.00",
      "HesaplananKdv(0)": "0.00", "KdvMatrahi(0)": "17500.00" }`)
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.data.sellerId).toBe('3099001504')
    expect(r.data.buyerId).toBe('2222222222')
    expect(r.data.ettn).toBe('fe814805-1629-42ec-9235-de7af8e3df39')
    expect(r.data.lineTotal).toBe(17500)
    expect(r.data.vat).toEqual([{ rate: 0, base: 17500, amount: 0 }])
  })

  it('oran biçimlerini ve çoklu oranı okur ("20.00", "1", ondalıksız tutar)', () => {
    const r = parseQrPayload(
      '\n   {"vkntckn": "1", "no":"FT02026000000172","malhizmettoplam":"74815","kdvmatrah(1)":"2000","hesaplanankdv(1)":"20","kdvmatrah(10.00)":"5400","hesaplanankdv(10.00)":"540","kdvmatrah(20)":"67415","hesaplanankdv(20)":"13483","vergidahil":"88858","odenecek":"88638"}\n  ',
    )
    expect(r.ok && r.data.vat.map((v) => [v.rate, v.base, v.amount])).toEqual([
      [20, 67415, 13483],
      [10, 5400, 540],
      [1, 2000, 20],
    ])
  })

  it('bozuk JSON\'da da alanları kurtarır', () => {
    const r = parseQrPayload('{"vkntckn":"1111111111","no":"GIB2022000000001","borsatescilucreti":92.00","odenecek":"4508.00"}')
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.data.payable).toBe(4508)
    expect(r.data.extra.borsatescilucreti).toBe('92.00')
  })

  it('para birimi parantezli "odenecek(TRY)" alanını okur', () => {
    const r = parseQrPayload('{"vkntckn":"1111111111","no":"GIB2022000000001","ettn":"04e26a62-7c00-46d0-878c-6f7c60834525","odenecek(TRY)":"1080.00"}')
    expect(r.ok && [r.data.payable, r.data.currency]).toEqual([1080, 'TRY'])
  })

  it('fatura olmayan karekodları reddeder', () => {
    expect(parseQrPayload('http://online.enerjisa.com/').ok).toBe(false)
    expect(parseQrPayload('5099001724 16-08-2026 0198 OTOGAZLPG 31,360').ok).toBe(false)
    expect(parseQrPayload('{"a":1}').ok).toBe(false)
  })

  it('0 yazılmış matrah (KDV tutarı dolu) yazılmamış sayılır', () => {
    const r = parseQrPayload('{"vkntckn":"4099001597","no":"ON02026002484373","kdvmatrah(10)":"0.00","hesaplanankdv(10)":"145.36"}')
    expect(r.ok && r.data.vat).toEqual([{ rate: 10, base: 1453.6, amount: 145.36, derived: true }])
  })
})

describe('invoiceFromQr', () => {
  const src = { kind: 'photo' as const, file: 'x.jpeg', fileName: 'x.jpeg', importedAt: '2026-09-27T00:00:00Z' }
  const read = (json: string) => {
    const r = parseQrPayload(json)
    if (!r.ok) throw new Error(r.reason)
    return invoiceFromQr(r.data, json, undefined, undefined, src)
  }
  const head = '"vkntckn":"4099001597","avkntckn":"11111111111","tarih":"2026-08-26","no":"ON02026002484373","ettn":"005056a8-1057-1fd1-a8a3-5964559bc8f2"'

  it('matrahı eksik tek oranlı faturada matrah mal/hizmet tutarıdır; 11111111111 nihai tüketicidir', () => {
    const inv = read(`{${head},"malhizmettoplam":"1453.64","kdvmatrah(10)":"0.00","hesaplanankdv(10)":"145.36","vergidahil":"1599.00","odenecek":"1599.00"}`)
    expect(inv.vat).toEqual([{ rate: 10, base: 1453.64, amount: 145.36 }])
    expect(inv.issues.filter((i) => i.level === 'warn')).toEqual([])
    expect(inv.issues.map((i) => i.msg)).toContain('Alıcı kimlik no yerine 11111111111 yazılmış (nihai tüketici)')
  })

  it("KDV'siz yazılmış \"vergidahil\" ödenecek tutardan düzeltilir", () => {
    const inv = read(`{${head},"malhizmettoplam":"2124.17","vergidahil":"2124.17","odenecek":"2549.00","hesaplanankdv(20.00)":"424.83","kdvmatrah(20.00)":"2124.17"}`)
    expect([inv.taxInclusive, inv.payable]).toEqual([2549, 2549])
    expect(inv.issues.filter((i) => i.level === 'warn')).toEqual([])
  })

  it('tevkifatlı faturada vergiler dahil tutara dokunulmaz', () => {
    const inv = read(`{${head},"tip":"TEVKIFAT","malhizmettoplam":"1000","kdvmatrah(20)":"1000","hesaplanankdv(20)":"200","vergidahil":"1200","odenecek":"1100"}`)
    expect([inv.taxInclusive, inv.payable, inv.withholding]).toEqual([1200, 1100, 100])
  })
})
