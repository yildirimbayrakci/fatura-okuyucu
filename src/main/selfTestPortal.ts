// Otomatik test: sahte entegratör portalı, yalnız 127.0.0.1'de. Giriş formu yarım saniye sonra çizilir (doldurmanın beklediği
// denensin); "XML indir" bağlantısı alıcısı self-test Excel listesindeki Ayşe Yılmaz (TCKN 10000000146) olan bir e-Fatura verir.

import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'

const PAGE = `<!doctype html><html lang="tr"><head><meta charset="utf-8"><title>Sahte Portal</title></head><body>
<div id="app">Yükleniyor…</div>
<script>
setTimeout(function () {
  document.getElementById('app').innerHTML =
    '<form><input name="kullanici" placeholder="Kullanıcı Adı"><input type="password" name="sifre" placeholder="Şifre">' +
    '<button type="button">GİRİŞ</button></form><a id="indir" href="/fatura.xml">XML indir</a>';
}, 500);
</script></body></html>`

const UBL = `<?xml version="1.0" encoding="UTF-8"?>
<Invoice xmlns="urn:oasis:names:specification:ubl:schema:xsd:Invoice-2"
  xmlns:cac="urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2"
  xmlns:cbc="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2">
  <cbc:UBLVersionID>2.1</cbc:UBLVersionID>
  <cbc:CustomizationID>TR1.2</cbc:CustomizationID>
  <cbc:ProfileID>TEMELFATURA</cbc:ProfileID>
  <cbc:ID>PRT2026000000001</cbc:ID>
  <cbc:UUID>0D6B1C2E-3F4A-4B5C-8D9E-0A1B2C3D4E5F</cbc:UUID>
  <cbc:IssueDate>2026-09-01</cbc:IssueDate>
  <cbc:InvoiceTypeCode>SATIS</cbc:InvoiceTypeCode>
  <cbc:DocumentCurrencyCode>TRY</cbc:DocumentCurrencyCode>
  <cac:AccountingSupplierParty><cac:Party>
    <cac:PartyIdentification><cbc:ID schemeID="VKN">3350432123</cbc:ID></cac:PartyIdentification>
    <cac:PartyName><cbc:Name>PORTAL TEST TEDARİK A.Ş.</cbc:Name></cac:PartyName>
  </cac:Party></cac:AccountingSupplierParty>
  <cac:AccountingCustomerParty><cac:Party>
    <cac:PartyIdentification><cbc:ID schemeID="TCKN">10000000146</cbc:ID></cac:PartyIdentification>
    <cac:Person><cbc:FirstName>AYŞE</cbc:FirstName><cbc:FamilyName>YILMAZ</cbc:FamilyName></cac:Person>
  </cac:Party></cac:AccountingCustomerParty>
  <cac:TaxTotal>
    <cbc:TaxAmount currencyID="TRY">200.00</cbc:TaxAmount>
    <cac:TaxSubtotal>
      <cbc:TaxableAmount currencyID="TRY">1000.00</cbc:TaxableAmount>
      <cbc:TaxAmount currencyID="TRY">200.00</cbc:TaxAmount>
      <cbc:Percent>20</cbc:Percent>
      <cac:TaxCategory><cac:TaxScheme><cbc:Name>KDV</cbc:Name><cbc:TaxTypeCode>0015</cbc:TaxTypeCode></cac:TaxScheme></cac:TaxCategory>
    </cac:TaxSubtotal>
  </cac:TaxTotal>
  <cac:LegalMonetaryTotal>
    <cbc:LineExtensionAmount currencyID="TRY">1000.00</cbc:LineExtensionAmount>
    <cbc:TaxExclusiveAmount currencyID="TRY">1000.00</cbc:TaxExclusiveAmount>
    <cbc:TaxInclusiveAmount currencyID="TRY">1200.00</cbc:TaxInclusiveAmount>
    <cbc:PayableAmount currencyID="TRY">1200.00</cbc:PayableAmount>
  </cac:LegalMonetaryTotal>
  <cac:InvoiceLine>
    <cbc:ID>1</cbc:ID>
    <cbc:InvoicedQuantity unitCode="C62">1</cbc:InvoicedQuantity>
    <cbc:LineExtensionAmount currencyID="TRY">1000.00</cbc:LineExtensionAmount>
    <cac:Item><cbc:Name>DANIŞMANLIK HİZMETİ</cbc:Name></cac:Item>
    <cac:Price><cbc:PriceAmount currencyID="TRY">1000.00</cbc:PriceAmount></cac:Price>
  </cac:InvoiceLine>
</Invoice>`

/** Sunucuyu başlatır; giriş sayfasının adresini döndürür. */
export async function startFakePortal(): Promise<string> {
  const server = createServer((req, res) => {
    if (req.url?.startsWith('/fatura.xml')) {
      res.writeHead(200, { 'Content-Type': 'application/xml', 'Content-Disposition': 'attachment; filename="PRT2026000000001.xml"' }).end(UBL)
      return
    }
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(PAGE)
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()))
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}/giris`
}
