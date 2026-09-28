import { describe, expect, it } from 'vitest'
import { embeddedXslt, ublView, unitLabel } from '../src/core/ublView'

// Kurgusal UBL-TR 1.2 e-Fatura: adres, iletişim, iskonto, tevkifat, istisna gerekçesi, ödeme ve gömülü XSLT
const XSLT = `<?xml version="1.0" encoding="UTF-8"?><xsl:stylesheet version="1.0" xmlns:xsl="http://www.w3.org/1999/XSL/Transform"><xsl:template match="/"><html><body>Fatura Görünümü</body></html></xsl:template></xsl:stylesheet>`
const b64 = Buffer.from(XSLT, 'utf8').toString('base64')

const XML = `<?xml version="1.0" encoding="UTF-8"?>
<Invoice xmlns="urn:oasis:names:specification:ubl:schema:xsd:Invoice-2"
  xmlns:cac="urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2"
  xmlns:cbc="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2">
  <cbc:ProfileID>TICARIFATURA</cbc:ProfileID>
  <cbc:ID>ABC2026000000012</cbc:ID>
  <cbc:UUID>267C5163-E2B1-406C-A792-C16F794143DA</cbc:UUID>
  <cbc:IssueDate>2026-08-13</cbc:IssueDate>
  <cbc:IssueTime>14:20:19</cbc:IssueTime>
  <cbc:InvoiceTypeCode>TEVKIFAT</cbc:InvoiceTypeCode>
  <cbc:Note>Yalnız BinİkiYüz TL</cbc:Note>
  <cbc:Note>Teslim: depo</cbc:Note>
  <cbc:DocumentCurrencyCode>TRY</cbc:DocumentCurrencyCode>
  <cac:OrderReference><cbc:ID>SIP-77</cbc:ID><cbc:IssueDate>2026-08-01</cbc:IssueDate></cac:OrderReference>
  <cac:DespatchDocumentReference><cbc:ID>IRS-5</cbc:ID><cbc:IssueDate>2026-08-12</cbc:IssueDate></cac:DespatchDocumentReference>
  <cac:AdditionalDocumentReference>
    <cbc:ID>ABC2026000000012</cbc:ID><cbc:IssueDate>2026-08-13</cbc:IssueDate><cbc:DocumentType>XSLT</cbc:DocumentType>
    <cac:Attachment><cbc:EmbeddedDocumentBinaryObject mimeCode="application/xml" encodingCode="Base64" filename="ABC.xslt">${b64}</cbc:EmbeddedDocumentBinaryObject></cac:Attachment>
  </cac:AdditionalDocumentReference>
  <cac:AccountingSupplierParty><cac:Party>
    <cbc:WebsiteURI>www.ornek.com</cbc:WebsiteURI>
    <cac:PartyIdentification><cbc:ID schemeID="VKN">1270705309</cbc:ID></cac:PartyIdentification>
    <cac:PartyIdentification><cbc:ID schemeID="MERSISNO">0127070530900001</cbc:ID></cac:PartyIdentification>
    <cac:PartyName><cbc:Name>ÖRNEK LOJİSTİK LTD. ŞTİ.</cbc:Name></cac:PartyName>
    <cac:PostalAddress><cbc:StreetName>Atatürk Cad.</cbc:StreetName><cbc:BuildingNumber>12</cbc:BuildingNumber><cbc:CitySubdivisionName>Kadıköy</cbc:CitySubdivisionName><cbc:CityName>İstanbul</cbc:CityName><cbc:PostalZone>34710</cbc:PostalZone><cac:Country><cbc:Name>Türkiye</cbc:Name></cac:Country></cac:PostalAddress>
    <cac:PartyTaxScheme><cac:TaxScheme><cbc:Name>Kadıköy</cbc:Name></cac:TaxScheme></cac:PartyTaxScheme>
    <cac:Contact><cbc:Telephone>0216 000 00 00</cbc:Telephone><cbc:ElectronicMail>info@ornek.com</cbc:ElectronicMail></cac:Contact>
  </cac:Party></cac:AccountingSupplierParty>
  <cac:AccountingCustomerParty><cac:Party>
    <cac:PartyIdentification><cbc:ID schemeID="TCKN">10000000146</cbc:ID></cac:PartyIdentification>
    <cac:Person><cbc:FirstName>SABRİ</cbc:FirstName><cbc:FamilyName>ÖRNEK</cbc:FamilyName></cac:Person>
  </cac:Party></cac:AccountingCustomerParty>
  <cac:PaymentMeans><cbc:PaymentMeansCode>42</cbc:PaymentMeansCode><cbc:PaymentDueDate>2026-09-13</cbc:PaymentDueDate>
    <cac:PayeeFinancialAccount><cbc:ID>TR000000000000000000000000</cbc:ID></cac:PayeeFinancialAccount></cac:PaymentMeans>
  <cac:TaxTotal>
    <cbc:TaxAmount currencyID="TRY">200.00</cbc:TaxAmount>
    <cac:TaxSubtotal><cbc:TaxableAmount currencyID="TRY">1000.00</cbc:TaxableAmount><cbc:TaxAmount currencyID="TRY">200.00</cbc:TaxAmount><cbc:Percent>20</cbc:Percent>
      <cac:TaxCategory><cac:TaxScheme><cbc:Name>KDV GERCEK</cbc:Name><cbc:TaxTypeCode>0015</cbc:TaxTypeCode></cac:TaxScheme></cac:TaxCategory></cac:TaxSubtotal>
  </cac:TaxTotal>
  <cac:WithholdingTaxTotal>
    <cbc:TaxAmount currencyID="TRY">40.00</cbc:TaxAmount>
    <cac:TaxSubtotal><cbc:TaxableAmount currencyID="TRY">200.00</cbc:TaxableAmount><cbc:TaxAmount currencyID="TRY">40.00</cbc:TaxAmount><cbc:Percent>20</cbc:Percent>
      <cac:TaxCategory><cbc:TaxExemptionReason>Taşımacılık hizmetleri</cbc:TaxExemptionReason><cac:TaxScheme><cbc:Name>KDV TEVKIFAT</cbc:Name><cbc:TaxTypeCode>624</cbc:TaxTypeCode></cac:TaxScheme></cac:TaxCategory></cac:TaxSubtotal>
  </cac:WithholdingTaxTotal>
  <cac:LegalMonetaryTotal>
    <cbc:LineExtensionAmount currencyID="TRY">1000.00</cbc:LineExtensionAmount>
    <cbc:TaxExclusiveAmount currencyID="TRY">1000.00</cbc:TaxExclusiveAmount>
    <cbc:TaxInclusiveAmount currencyID="TRY">1200.00</cbc:TaxInclusiveAmount>
    <cbc:AllowanceTotalAmount currencyID="TRY">100.00</cbc:AllowanceTotalAmount>
    <cbc:PayableAmount currencyID="TRY">1160.00</cbc:PayableAmount>
  </cac:LegalMonetaryTotal>
  <cac:InvoiceLine>
    <cbc:ID>1</cbc:ID>
    <cbc:Note>Araç: 34 ABC 12</cbc:Note>
    <cbc:InvoicedQuantity unitCode="KGM">250</cbc:InvoicedQuantity>
    <cbc:LineExtensionAmount currencyID="TRY">1000.00</cbc:LineExtensionAmount>
    <cac:AllowanceCharge><cbc:ChargeIndicator>false</cbc:ChargeIndicator><cbc:MultiplierFactorNumeric>0.1</cbc:MultiplierFactorNumeric><cbc:Amount currencyID="TRY">100.00</cbc:Amount></cac:AllowanceCharge>
    <cac:TaxTotal><cbc:TaxAmount currencyID="TRY">200.00</cbc:TaxAmount>
      <cac:TaxSubtotal><cbc:TaxableAmount currencyID="TRY">1000.00</cbc:TaxableAmount><cbc:TaxAmount currencyID="TRY">200.00</cbc:TaxAmount><cbc:Percent>20</cbc:Percent>
        <cac:TaxCategory><cac:TaxScheme><cbc:TaxTypeCode>0015</cbc:TaxTypeCode></cac:TaxScheme></cac:TaxCategory></cac:TaxSubtotal>
    </cac:TaxTotal>
    <cac:Item><cbc:Description>Kadıköy teslim</cbc:Description><cbc:Name>NAKLİYE BEDELİ</cbc:Name><cac:SellersItemIdentification><cbc:ID>NK-1</cbc:ID></cac:SellersItemIdentification></cac:Item>
    <cac:Price><cbc:PriceAmount currencyID="TRY">4.40</cbc:PriceAmount></cac:Price>
  </cac:InvoiceLine>
</Invoice>`

describe('UBL okunur görünüm', () => {
  it('belge bilgileri, taraflar, referanslar', () => {
    const v = ublView(XML)!
    expect(v).toMatchObject({ no: 'ABC2026000000012', date: '2026-08-13', time: '14:20', scenario: 'TICARIFATURA', type: 'TEVKIFAT', currency: 'TRY' })
    expect(v.supplier).toMatchObject({
      name: 'ÖRNEK LOJİSTİK LTD. ŞTİ.',
      taxOffice: 'Kadıköy',
      address: 'Atatürk Cad. No: 12, 34710 Kadıköy İstanbul',
      phone: '0216 000 00 00',
      email: 'info@ornek.com',
      web: 'www.ornek.com',
    })
    expect(v.supplier.ids).toEqual([
      { scheme: 'VKN', value: '1270705309' },
      { scheme: 'MERSISNO', value: '0127070530900001' },
    ])
    expect(v.customer.name).toBe('SABRİ ÖRNEK')
    // XSLT eki referanslarda gösterilmez
    expect(v.references).toEqual([
      { label: 'Sipariş', value: 'SIP-77 · 2026-08-01' },
      { label: 'İrsaliye', value: 'IRS-5 · 2026-08-12' },
    ])
    expect(v.notes).toEqual(['Yalnız BinİkiYüz TL', 'Teslim: depo'])
  })

  it('kalemler, vergiler, toplamlar, ödeme', () => {
    const v = ublView(XML)!
    expect(v.lines).toEqual([
      {
        no: '1',
        name: 'NAKLİYE BEDELİ',
        description: 'Kadıköy teslim · Kod: NK-1',
        quantity: 250,
        unit: 'kg',
        unitPrice: 4.4,
        discount: 100,
        discountRate: 10,
        vatRate: 20,
        vatAmount: 200,
        amount: 1000,
        notes: ['Araç: 34 ABC 12'],
      },
    ])
    expect(v.taxes).toEqual([
      { name: 'KDV GERCEK', code: '0015', rate: 20, base: 1000, amount: 200, withholding: undefined, reason: undefined },
      { name: 'KDV TEVKIFAT', code: '624', rate: 20, base: 200, amount: 40, withholding: true, reason: 'Taşımacılık hizmetleri' },
    ])
    expect(v.totals.map((t) => [t.label, t.value])).toEqual([
      ['Mal / hizmet toplam tutarı', 1000],
      ['Toplam iskonto', 100],
      ['Vergiler hariç tutar', 1000],
      ['Vergiler dahil tutar', 1200],
      ['Ödenecek tutar', 1160],
    ])
    expect(v.payment).toEqual([
      { label: 'Ödeme şekli', value: 'Banka hesabına ödeme' },
      { label: 'Son ödeme tarihi', value: '2026-09-13' },
      { label: 'Hesap (IBAN)', value: 'TR000000000000000000000000' },
    ])
  })

  it('gömülü XSLT çözülür; yoksa null', () => {
    expect(embeddedXslt(XML)).toBe(XSLT)
    expect(embeddedXslt(XML.replace(/<cac:AdditionalDocumentReference>[\s\S]*?<\/cac:AdditionalDocumentReference>/, ''))).toBeNull()
  })

  it('fatura olmayan XML ve birim kodları', () => {
    expect(ublView('<eArsivVeri><x>1</x></eArsivVeri>')).toBeNull()
    expect(ublView('bozuk <')).toBeNull()
    expect(unitLabel('C62')).toBe('adet')
    expect(unitLabel('XYZ')).toBe('XYZ')
    expect(unitLabel(undefined)).toBeUndefined()
  })
})
