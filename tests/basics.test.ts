import { describe, expect, it } from 'vitest'
import { isStandardInvoiceNo, isValidEttn, isValidTckn, isValidVkn } from '../src/core/ids'
import { formatTr, parseMachineNumber, parseTrAmount } from '../src/core/money'
import { foldTr } from '../src/core/text'

describe('kimlik doğrulama', () => {
  it('geçerli VKN\'leri kabul eder', () => {
    for (const v of ['0199001050', '1099001213', '3099001440', '7099001874', '5099001724']) expect(isValidVkn(v), v).toBe(true)
  })
  it('hatalı VKN\'yi reddeder', () => {
    expect(isValidVkn('0199001051')).toBe(false)
    expect(isValidVkn('123')).toBe(false)
  })
  it('TCKN kontrol hanelerini doğrular', () => {
    expect(isValidTckn('10000000146')).toBe(true)
    expect(isValidTckn('10000000147')).toBe(false)
    expect(isValidTckn('01234567890')).toBe(false)
  })
  it('ETTN ve fatura no biçimi', () => {
    expect(isValidEttn('04e26a62-7c00-46d0-878c-6f7c60834525')).toBe(true)
    expect(isValidEttn('908121d6-f2f6-4303')).toBe(false)
    expect(isStandardInvoiceNo('GIB2026000000424')).toBe(true)
    expect(isStandardInvoiceNo('ESI000000000938')).toBe(false)
  })
})

describe('tutar ayrıştırma', () => {
  it('makine biçimi', () => {
    expect(parseMachineNumber('505000')).toBe(505000)
    expect(parseMachineNumber('1500.00')).toBe(1500)
    expect(parseMachineNumber('20,5')).toBe(20.5)
    expect(parseMachineNumber('1,234.56')).toBe(1234.56)
    expect(parseMachineNumber('abc')).toBeUndefined()
  })
  it('Türkçe metin biçimi', () => {
    expect(parseTrAmount('13.750,00TL')).toBe(13750)
    expect(parseTrAmount('2.100 TL')).toBe(2100)
    expect(parseTrAmount('7TL')).toBe(7)
    expect(parseTrAmount('%20,00')).toBe(20)
    expect(parseTrAmount('150.000,00 TRY')).toBe(150000)
    expect(parseTrAmount('20.00')).toBe(20)
  })
  it('biçimlendirme', () => {
    expect(formatTr(1234567.5)).toBe('1.234.567,50')
  })
})

describe('Türkçe katlama', () => {
  it('büyük/küçük harf ve aksanları eşitler', () => {
    expect(foldTr('NAKLİYE Bedeli')).toBe('nakliye bedeli')
    expect(foldTr('ŞİŞLİ/İST.')).toBe('sisli ist')
    expect(foldTr('Işık ÇAĞDAŞ')).toBe('isik cagdas')
  })
})
