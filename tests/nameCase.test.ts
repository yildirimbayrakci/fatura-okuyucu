import { describe, expect, it } from 'vitest'
import { displayName, isShouting } from '../src/core/nameCase'

describe('unvan gösterimi', () => {
  it('büyük harfle gelen unvan Türkçe baş harf büyük', () => {
    expect(displayName('ANADOLU ENERJİ PERAKENDE A.Ş.')).toBe('Anadolu Enerji Perakende A.Ş.')
    expect(displayName('IŞIK İNŞAAT TİCARET LTD. ŞTİ.')).toBe('Işık İnşaat Ticaret Ltd. Şti.')
    expect(displayName('ÇAĞDAŞ GIDA SAN. VE TİC. LTD.ŞTİ.')).toBe('Çağdaş Gıda San. ve Tic. Ltd.Şti.')
    expect(displayName('DSM GRUP DANIŞMANLIK İLETİŞİM VE SATIŞ TİCARET A.Ş')).toBe('DSM Grup Danışmanlık İletişim ve Satış Ticaret A.Ş')
  })

  it('kısaltmalar, sayılar ve parantez', () => {
    expect(displayName('TÜRK TELEKOMÜNİKASYON A.Ş. (TT)')).toBe('Türk Telekomünikasyon A.Ş. (TT)')
    expect(displayName('BİM BİRLEŞİK MAĞAZALAR A.Ş.')).toBe('BİM Birleşik Mağazalar A.Ş.')
    expect(displayName('MNG KARGO YURTİÇİ VE YURTDIŞI TAŞIMACILIK AŞ')).toBe('MNG Kargo Yurtiçi ve Yurtdışı Taşımacılık AŞ')
    expect(displayName('ŞUBE 34 BEYOĞLU-İSTANBUL')).toBe('Şube 34 Beyoğlu-İstanbul')
    expect(displayName('T.C. ZİRAAT BANKASI A.Ş.')).toBe('T.C. Ziraat Bankası A.Ş.')
  })

  it('karışık harfle yazılmış ada dokunulmaz', () => {
    expect(isShouting('Acme Ltd. Şti.')).toBe(false)
    expect(displayName('Acme Ltd. Şti.')).toBe('Acme Ltd. Şti.')
    expect(displayName('')).toBe('')
    expect(displayName(undefined)).toBe('')
  })

  it('kişi adı', () => {
    expect(displayName('AHMET YILMAZ')).toBe('Ahmet Yılmaz')
    expect(displayName('İSMAİL ÖZDEMİR')).toBe('İsmail Özdemir')
  })
})
