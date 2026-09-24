import { describe, expect, it } from 'vitest'
import { invoiceFromUbl } from '../src/core/build'
import { parseUblXml } from '../src/core/ubl'

// Kısaltılmış UBL-TR 1.2 e-Fatura örneği (kurgusal).
const XML = `<?xml version="1.0" encoding="UTF-8"?>
<Invoice xmlns="urn:oasis:names:specification:ubl:schema:xsd:Invoice-2"
  xmlns:cac="urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2"
  xmlns:cbc="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2">
  <cbc:UBLVersionID>2.1</cbc:UBLVersionID>
  <cbc:CustomizationID>TR1.2</cbc:CustomizationID>
  <cbc:ProfileID>TICARIFATURA</cbc:ProfileID>
  <cbc:ID>AZD2026000000447</cbc:ID>
  <cbc:UUID>267C5163-E2B1-406C-A792-C16F794143DA</cbc:UUID>
  <cbc:IssueDate>2026-07-13</cbc:IssueDate>
  <cbc:IssueTime>14:20:19</cbc:IssueTime>
  <cbc:InvoiceTypeCode>TEVKIFAT</cbc:InvoiceTypeCode>
  <cbc:Note>Yalnız BeşYüzSeksenBeşBinSekizYüz TL</cbc:Note>
  <cbc:DocumentCurrencyCode>TRY</cbc:DocumentCurrencyCode>
  <cac:AccountingSupplierParty><cac:Party>
    <cac:PartyIdentification><cbc:ID schemeID="MERSISNO">0000000000000000</cbc:ID></cac:PartyIdentification>
    <cac:PartyIdentification><cbc:ID schemeID="VKN">1270705309</cbc:ID></cac:PartyIdentification>
    <cac:PartyName><cbc:Name>ÖRNEK LOJİSTİK LTD. ŞTİ.</cbc:Name></cac:PartyName>
  </cac:Party></cac:AccountingSupplierParty>
  <cac:AccountingCustomerParty><cac:Party>
    <cac:PartyIdentification><cbc:ID schemeID="TCKN">10000000146</cbc:ID></cac:PartyIdentification>
    <cac:Person><cbc:FirstName>SABRİ</cbc:FirstName><cbc:FamilyName>ÖRNEK</cbc:FamilyName></cac:Person>
  </cac:Party></cac:AccountingCustomerParty>
  <cac:TaxTotal>
    <cbc:TaxAmount currencyID="TRY">101000.00</cbc:TaxAmount>
    <cac:TaxSubtotal>
      <cbc:TaxableAmount currencyID="TRY">505000.00</cbc:TaxableAmount>
      <cbc:TaxAmount currencyID="TRY">101000.00</cbc:TaxAmount>
      <cbc:Percent>20</cbc:Percent>
      <cac:TaxCategory><cac:TaxScheme><cbc:Name>KDV</cbc:Name><cbc:TaxTypeCode>0015</cbc:TaxTypeCode></cac:TaxScheme></cac:TaxCategory>
    </cac:TaxSubtotal>
  </cac:TaxTotal>
  <cac:WithholdingTaxTotal>
    <cbc:TaxAmount currencyID="TRY">20200.00</cbc:TaxAmount>
  </cac:WithholdingTaxTotal>
  <cac:LegalMonetaryTotal>
    <cbc:LineExtensionAmount currencyID="TRY">505000.00</cbc:LineExtensionAmount>
    <cbc:TaxExclusiveAmount currencyID="TRY">505000.00</cbc:TaxExclusiveAmount>
    <cbc:TaxInclusiveAmount currencyID="TRY">606000.00</cbc:TaxInclusiveAmount>
    <cbc:AllowanceTotalAmount currencyID="TRY">0.00</cbc:AllowanceTotalAmount>
    <cbc:PayableAmount currencyID="TRY">585800.00</cbc:PayableAmount>
  </cac:LegalMonetaryTotal>
  <cac:InvoiceLine>
    <cbc:ID>1</cbc:ID>
    <cbc:InvoicedQuantity unitCode="C62">1</cbc:InvoicedQuantity>
    <cbc:LineExtensionAmount currencyID="TRY">505000.00</cbc:LineExtensionAmount>
    <cac:TaxTotal><cbc:TaxAmount currencyID="TRY">101000.00</cbc:TaxAmount>
      <cac:TaxSubtotal><cbc:TaxableAmount currencyID="TRY">505000.00</cbc:TaxableAmount><cbc:TaxAmount currencyID="TRY">101000.00</cbc:TaxAmount><cbc:Percent>20</cbc:Percent>
        <cac:TaxCategory><cac:TaxScheme><cbc:TaxTypeCode>0015</cbc:TaxTypeCode></cac:TaxScheme></cac:TaxCategory></cac:TaxSubtotal>
    </cac:TaxTotal>
    <cac:Item><cbc:Name>NAKLİYE BEDELİ</cbc:Name></cac:Item>
    <cac:Price><cbc:PriceAmount currencyID="TRY">505000.00</cbc:PriceAmount></cac:Price>
  </cac:InvoiceLine>
</Invoice>`

describe('UBL-TR XML', () => {
  it('faturayı ayrıştırır', () => {
    const [u] = parseUblXml(XML)
    expect(u).toMatchObject({
      no: 'AZD2026000000447',
      ettn: '267c5163-e2b1-406c-a792-c16f794143da',
      date: '2026-07-13',
      time: '14:20:19',
      scenario: 'TICARIFATURA',
      type: 'TEVKIFAT',
      currency: 'TRY',
      seller: { id: '1270705309', name: 'ÖRNEK LOJİSTİK LTD. ŞTİ.' },
      buyer: { id: '10000000146', name: 'SABRİ ÖRNEK' },
      lineTotal: 505000,
      taxInclusive: 606000,
      payable: 585800,
      withholding: 20200,
      vat: [{ rate: 20, base: 505000, amount: 101000 }],
    })
    expect(u.lines).toEqual([
      { name: 'NAKLİYE BEDELİ', quantity: 1, unit: 'C62', unitPrice: 505000, amount: 505000, vatRate: 20, vatAmount: 101000 },
    ])
  })

  it('zarf içindeki faturaları da bulur ve tutarlılık uyarısı üretmez', () => {
    const wrapped = `<StandardBusinessDocument><Package><Elements><ElementList>${XML.replace(/<\?xml[^>]*\?>/, '')}</ElementList></Elements></Package></StandardBusinessDocument>`
    const list = parseUblXml(wrapped)
    expect(list).toHaveLength(1)
    const inv = invoiceFromUbl(list[0], { kind: 'xml', file: 'a.xml', fileName: 'a.xml', importedAt: '' })
    expect(inv.issues.filter((i) => i.level === 'warn')).toEqual([])
    expect(inv.itemsText).toBe('NAKLİYE BEDELİ')
  })
})
