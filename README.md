# Aphos

A Windows desktop app that reads Turkish **e-Fatura / e-Arşiv** invoices, **photographed cash-register receipts (yazar kasa fişi)** and
**photographed notarized vehicle sale contracts (araç satış sözleşmesi)**, categorizes them by keyword rules and exports Excel reports.
Everything runs offline on this PC; no server, no paid service, no data leaves the machine.

## Invoices (e-Fatura / e-Arşiv)

- **PDF with QR (karekod)** — decodes the GİB *Karekod Standardı* JSON (seller/buyer VKN-TCKN, type, date, number, ETTN, totals, VAT per rate).
  The parser tolerates the variants seen in the wild: `vkntckn` / `VknTckn`, `malhizmettoplam` / `MalHizmet`, `kdvmatrah(20.00)` / `KdvMatrahi(20)`, broken JSON, extra URL QR codes on the same page, etc.
- **PDF without QR** (e.g. e-Arşiv printouts from the GİB portal, several invoices in one PDF) — all fields are read from the PDF text layer.
  Marketplace templates are understood too (n11 / hepsiburada: *Tarih:* label, *Hesaplanan GERÇEK USULDE KATMA DEĞER VERGİSİ(%20)*,
  *KDV Matrahı (%20)*, order details above the seller block).
- **Invoice as an image** (JPG/PNG screenshot or photo of an e-Arşiv / e-Fatura) — the QR code is decoded; a dense QR in a low-resolution
  image is retried on a bicubic-upscaled copy. Names come from the OCR text. Without a readable QR the fields are read from the OCR text
  (flagged for checking) instead of mistaking the page for a cash-register receipt. QR quirks are corrected: `kdvmatrah` written as 0,
  `vergidahil` written without VAT. The final-consumer placeholder `11111111111` is noted, not flagged as a check-digit error.
- **Seller / buyer names, withholding (tevkifat), item descriptions** — taken from the PDF text (not in the QR). No document keeps a
  time of day (dates only). Names can be corrected once per VKN in *Cariler* and are remembered.
- **XML (UBL-TR)** and **ZIP** files containing PDFs/XMLs. XML is the richest source (line items); if the same invoice arrives as PDF and XML, the XML version wins and user edits are kept.
- **Duplicate protection** by ETTN (fallback: seller VKN + invoice number).
- **Consistency checks** — VKN/TCKN check digits, ETTN format, VAT = base × rate, totals, payable vs. tax-inclusive (withholding / rounding / other taxes such as energy consumption tax).
- **Clients (mükellefler)** — each client has one or more VKN/TCKNs (sole proprietors often have both). An invoice belongs to the client
  whose number is the buyer (→ *Alış*) or the seller (→ *Satış*); an invoice between two clients shows up under both. See *Clients and workflow* below.
- **Categories** — ordered rules. Priority: manual choice on the invoice → default category of the counterparty → keywords.
  Keywords are matched against item descriptions/notes first, then the counterparty name; case- and Turkish-character-insensitive (`nakliye` = `NAKLİYE`), with consonant softening (`toprak` matches `TOPRAĞI`).
- **Excel export** of the filtered list (*Excel ▾* on the Belgeler page), three layouts:
  - *Fatura raporu* (default): *Faturalar* (one row per invoice, a base/VAT column pair per rate — *KDV Matrahı / KDV* for 20 %, 10 %,
    1 % and 0 % are always there, empty when no document uses the rate, other rates are added when they occur — SUBTOTAL totals that
    follow Excel filters), *Kategori Özeti*, *KDV Özeti*, *Kalemler* (when XML lines exist). Return (İADE) invoices are summed on their own row, not mixed into categories.
  - *İşletme Gider Şablonu* / *İşletme Satışlar Şablonu*: the two target templates of the Excel converter (*Mal Alış - Gider* /
    *SATIŞLAR EARŞİV*, see *Tools*), filled from the listed purchases / sales with the same rules (one row per KDV rate, same headers
    and constants). Suggested file name: `İşletme Gider Raporu 27_09_2026.xlsx` / `İşletme Satışlar Raporu 27_09_2026.xlsx` (the day of
    the export, prefixed with the client's name when one is selected). *Belge türü* is EFAT for e-Fatura and EAFAT
    for e-Arşiv; for receipts, notary receipts, e-SMM and vehicle contracts it is left empty and listed. In the expense template the
    *DBS gider kayıt türü / alt türü* come from the invoice's item lines (the accountant's rules): *kargo* → "Kargo ve Posta Giderleri
    ( GVK 40/1)", *komisyon* → "Komisyon Giderleri ( GVK 40/1)", *reklam* → "İnternet Reklam Hizmet Alım Giderleri (GVK 40/1)",
    *platform hizmet bedeli* → "Diğer Hizmet Giderleri ( GVK 40/1 )", two or more of these kinds → "Diğer Hizmet Giderleri ( GVK 40/1 )",
    always with türü "İndirilecek Giderler (GVK Md. 40)"; only item lines count (not the invoice note, which often says "Kargo Çıkış
    Kodu"), and an invoice that also has other items (goods + shipping) is listed for checking. A preview shows the document and
    row counts, totals per rate and what to check (documents of the other side or without a client are not written; photos not yet
    checked, undated, foreign currency, tevkifat, G.V. stopajı, other taxes, İade / İstisna types, several clients in one file).

## e-SMM (e-Serbest Meslek Makbuzu)

- Read from a **PDF** (the e-SMM XML that GİB requires inside the PDF is used when present; otherwise the QR code plus the page text),
  a **standalone e-SMM XML** (`eArsivVeri` › `serbestMeslekMakbuz`, e.g. downloaded from an integrator portal) or a ZIP of these.
  Both QR variants are understood: the GİB standard (`brutucret`, `gvstopaj`, `kdvtevkifat`, `tahsilat`…) and the short one some
  integrators print (`"tur":"e-SMM"`, `net`, `tahsilat`).
- Amounts: *brüt ücret* (KDV hariç) + KDV = vergiler dahil; **G.V. stopajı** and **KDV tevkifatı** are each optional (either, both or
  neither) and are deducted to give the *net tahsilat*. Stopaj is kept in its own field (drawer row, processing-mode copy field, Excel
  column *G.V. Stopajı*) and never mixed into KDV; KDV tevkifatı goes to the usual *Tevkifat* column (KDV-2 cross-check on purchases).
- Seller = the professional who issued it, buyer = the client of the service (person or company), so it lands under *Satış* for the
  issuer and under *Alış* for the payer. Own document type: *Belge türü › Yalnız e-SMM*, list tag *e-SMM*, Excel *Belge Türü = e-SMM*.
- Also for UBL-TR invoices: withholding subtotals with tax code 0003 / 0011 (G.V. / K.V. stopajı) are stored as stopaj, not as KDV tevkifatı.

## Vehicle sale contracts (araç satış sözleşmeleri)

- The notary's standard *ARAÇ SATIŞ SÖZLEŞMESİ* form, **photographed** (drag & drop, *Dosya ekle*, phone page). A photo is recognized as a
  contract by its title and field labels (*SATIŞ BEDELİ*, *PLAKA NO*, *SATICI* / *ALICI* …); then the whole photo is one document.
- Read fields: **Tarih** (top right, checked against "… günü GG/AA/YYYY" in the text), **Belge no** (the 5-digit number stamped in blue
  next to the title), **Satış bedeli** (digits, checked against the amount in words, e.g. *Yüzyetmişbin Türk Lirası*), **Satıcı** (left
  column) and **Alıcı** (right column): name / company title + TCKN / VKN. Also the **plate** (line text, useful to find the same car
  bought and later sold).
- Only the **first seller** is taken when there are several (*SATICILAR*, *(1/4 Hisse) …*); **proxies** (*VEKİLİ:*) are ignored on both sides.
  A seller/buyer number that fails its checksum is taken from the approval paragraph ("… 19325389752 T.C. kimlik numaralı … ile"),
  which also restores Turkish letters in the name when OCR dropped them there only.
- The blue stamp often overlaps the black title, so after the normal OCR the stamp area is read a second time **from the full-resolution
  photo with only the blue ink kept** (black print and paper turned white). This adds about 1–1.5 s per contract and is always on.
  "№" is often read as "N" plus a digit ("N520326"); the extra digit is dropped and the other reading is used to settle it.
- No KDV: the price is stored as a 0 % line (*Matrah* = satış bedeli). The client is matched by TCKN/VKN like invoices: buyer → *Alış*,
  seller → *Satış*. Own document type: *Belge türü › Yalnız araç satış sözleşmeleri*, list tag *Araç satış sözleşmesi*, Excel
  *Belge Türü = Araç satış sözleşmesi*. It counts in the KDV summary (0 %) and in Ba/Bs like other documents — check whether that fits.
- Like receipts, each contract is **kontrol bekliyor** until approved in its editor (date, belge no, plate, price, seller, buyer).

Accuracy on the 7 sample photos: date, belge no, plate, price, seller and buyer all 7/7 (`tests/vehicle.e2e.test.ts`; the truth values
are real people's data and live next to the photos in `examples/Araç Satış Sözleşmeleri/dogru-degerler.json`, not in the repo). Names are
right apart from dotted capitals: OCR often reads *İ* as *I* (*ÇETIN*); correct those once per TCKN in *Cariler* or in the editor.

## Receipt photos (yazar kasa fişleri)

- Drop JPG/PNG photos like any other file, or click **Telefondan**: the app shows a QR code, the phone (same Wi-Fi, Android or iOS, no app install)
  opens a page, picks the client, takes or picks photos and sends them. Photos are shrunk to JPEG on the phone and saved under
  `%USERPROFILE%\Aphos\Telefondan Gelenler\<client>\<date>\`; each one is read automatically in the background. (Not in Documents:
  Windows' ransomware protection, *Controlled Folder Access*, and most antivirus shields block unsigned apps from writing there; this
  folder is also not synced to OneDrive. Excel reports and backups are suggested in its `Raporlar` / `Yedekler` subfolders;
  *Ayarlar › Veri › Aphos klasörünü aç* opens it.)
- A photo taken with **Fotoğraf çek** opens a crop screen first: drag the corners (or the frame) around the receipts, **Döndür** turns it
  90°, then **Gönder** or **Yeniden çek**. Cropping happens at full resolution before the photo is shrunk, so the receipt keeps more detail
  for OCR. Photos picked with **Galeriden seç** land in a *Seçilen fotoğraflar* tray: **Hepsini gönder** sends them at once, and any
  photo can first be tapped to crop / rotate it in the same editor (**Tamam** returns to the tray; the thumbnail shows *Kırpıldı*).
- **OCR** is PaddleOCR PP-OCRv6 (multilingual, Apache-2.0) run locally with ONNX Runtime in a separate Electron utility process —
  no internet, no paid service. About 10–15 s per photo on a normal office PC.
- **Several receipts per photo**: each receipt's `TOPLAM` line is an anchor (OCR variants such as "T0PLAM", "10PLAN", "OPLAM" on a cut-off
  edge; `TOPKDV` or `FİŞ NO` when TOPLAM is unreadable); its column and its header block (tax-office / VKN line and the dense lines above
  it, stopping at the previous receipt's EKÜ / Z NO / MF lines) give the receipt's boundaries. An anchor's width only takes the nearest
  amount on its row, so a neighbouring receipt's line can't widen it; bank-slip "TOPLAM … TL" lines (also when the slip's numbers look
  like a VKN) and folded receipts are handled.
- **e-Arşiv invoices printed like a receipt** (BİM, File, Pavo POS devices: "E-ARŞİV FATURA", *Fatura No / Belge No*, 11111111111 nihai
  tüketici) are recognized on the same photo as separate documents (*e-Arşiv*, purchase), not as receipts. Their GİB QR is used when it
  can be decoded (the slip is cut out and retried with noise removal / 2–2.5× enlargement — thermal-printed QRs are often damaged);
  otherwise seller name and VKN, belge no, date, ETTN, buyer and the KDV table (rates calculated from the amounts) are read from the text
  and the document is flagged for checking.
- **Fields**: business name, VKN/TCKN (validated by check digit; a single misread digit is repaired when exactly one digit fits), date,
  fiş no, EKÜ no, device serial, items with VAT rate, discount, KDV, TOPLAM, payment type. The receipt's time and Z no are not shown
  or stored (the Z no is still read to separate receipts on one photo and stays inside the duplicate-check key).
  Cross-checks (items vs. TOPLAM vs. payment, KDV vs. rates) produce a confidence score.
- Receipts with a QR code (fuel receipts, e-Arşiv slips) use the QR values; a photographed e-Fatura/e-Arşiv with the GİB QR is read from the QR.
- Every receipt is marked **kontrol bekliyor** until approved: the detail panel shows the receipt cut out of the photo next to editable fields.
- Receipts are purchases (Alış) of the client they are assigned to (see below), share categories/keywords/Cariler with invoices and appear in
  the Excel export with `Belge Türü = Yazar kasa fişi`.

- **Second read for hard receipts** (*Ayarlar › Fiş okuma*, default *Hızlı* = off): the first pass reads the whole photo shrunk to
  2000 px, so with several receipts per photo each receipt is small. The second read cuts the receipt out of the full-resolution photo,
  reads it at ~960 px width and, if it still fails a check, once more after flattening shadows and darkening faded print; the reading that
  passes the most checks wins, and missing ID/date fields are filled from the other readings. *Şüpheli fişleri yeniden oku* re-reads only
  receipts that fail a check (no extra time for clean receipts); *Tüm fişleri* re-reads every receipt (≈2.5× slower). With re-reading on,
  the phone page sends larger photos (4000 px). Every receipt also has a **Yüksek kalitede yeniden oku** button.
  Measured on the sample photos (`APHOS_BENCH=1 npx vitest run tests/receipts.refine.bench.test.ts`): original photos 22/22 in every mode
  (suspicious +8 % time); artificially very faded: fiş no 21 → 22/22 (+31 % time); far away + shadow: KDV 21 → 22/22.
  The gain is larger with full-resolution photos than with WhatsApp-compressed ones.

Accuracy on the 22 sample receipts (4 photos, incl. photocopies and a tilted/folded receipt): 22/22 found, VKN, date, fiş no, total and KDV
all correct (`tests/receipts.e2e.test.ts`, truth in `tests/receipts.truth.ts`). On the second sample set (`examples/new case`, 19 photos with
86 receipts and 7 receipt-style e-Arşiv invoices, on a rug or glued on binder pages, `tests/receiptPhotos.e2e.test.ts`, truth in
`tests/receipts.newcase.truth.ts`): the number of documents is right on every photo, 85/86 receipts and 7/7 e-Arşiv found (the miss is a
faded receipt whose total OCR misreads); VKN 80, date 81, fiş no 83, total 84, KDV 82 of 86; e-Arşiv date / total / KDV 7/7. Dates with a
two-digit year ("22/07/26") or spaces ("19 07 2026") and "FİŞ NO" misread as "IS NO" / "rt$ NO" are understood. The rules were tuned on
these samples, so expect lower accuracy on new receipt layouts until more samples are added to the truth files.

## Clients and workflow (for the accountant)

- **Mükellefler** page: add clients with a name, any number of VKN/TCKNs and a note. Numbers seen often on unassigned documents are suggested.
- **Excel'den yükle** (Mükellefler page): an `.xlsx` with the columns *Unvan*, *TCKN*, *VKN* (header row optional, recognized by name in
  any order). A client found by its TCKN or VKN gets the new title and any missing number (existing numbers are never removed); rows
  with no match become new clients. A preview shows new / updated / unchanged / skipped rows (invalid check digit, missing title, numbers
  belonging to two different clients) before anything is saved. A VKN whose leading zero Excel dropped is restored.
- **Integrator portals** (client form › *Entegratör portalı*): add the client's portal account (Kolaysoft platform: Mikrokom, Kolaysoft,
  İsteksoft, SmartDönüşüm, Uni-dox…; Trendyol e-Faturam; or any other address) with username and password. **Portalı aç** (client row,
  the top bar when a client and month are selected, or *Yükle ▾* on the Belgeler page) opens the portal in its own Aphos window with a remembered session per account; the
  saved username/password are filled into the login form (never submitted automatically, and only on the portal's own domain). Every
  file downloaded there is saved under `%USERPROFILE%\Aphos\Portaldan Gelenler\<client>\<date>\`; XML / ZIP / PDF are imported for that
  client. Passwords are encrypted with Windows' own protection (`userData\portal-sifreleri.bin`); they are never in the database,
  backups or the UI. In the portals, pick the XML / UBL download (bulk ZIP for a month is fine), not PDF or Excel. Fully automatic
  fetching will only be built on the integrators' official web services.
- **Many clients (thousands)**: the Mükellefler page and the import preview show 100 rows per page with search (title words or any
  part of a VKN/TCKN). The sidebar client list has a search box and shows at most 100
  clients per group; the rest are found by typing (or with Ctrl+K). The phone page also gets a search box above its client list.
  Data from 0.3 ("Firmalarım") is converted automatically; receipts keep the company they belonged to.
- **Receipts** show only the shop's number, not the buyer's, so they go to the client chosen when importing: the client selected in the
  sidebar (drag & drop, *Dosya ekle*), or the client picked on the phone page. A receipt that prints a client's VKN/TCKN is matched to it;
  with a single client everything goes to that client. Anything else lands in **Atanmamış** and can be assigned in the drawer or in bulk.
- **Layout**: a narrow page rail on the left (*Pano, Belgeler, Mükellefler, Raporlar*, then *Tanımlar*: *Kategoriler, Cariler*; *Ara*,
  theme and *Ayarlar* at the bottom), the client list next to it, and the page on the right.
- **One period for the whole app**: the top bar of Pano, Belgeler and Raporlar shows **which client** (searchable switcher) and **which
  period** (`‹ Ağustos 2026 ›`, click for a month / year picker, *Tüm dönemler*, *Tarihsiz*). The period is remembered; on first start it
  is the previous month (in September the accountant works on August). A closed month shows *Kapalı* next to it.
- **Client list** (sidebar): no year / month folders. Every client shows this period's state: open documents, `?` for questions, ✓ when all
  are processed, a lock for a closed month. Groups: ★ *Sabitlenenler* (pin with the star), *Bu dönem belgesi olanlar*, *Diğerleri* (folded).
  *Tüm mükellefler*, *Son yükleme* and *Atanmamış* sit at the top. Each client has coloured initials, used everywhere it appears.
- **Dönem panosu** (start page): every client for the selected period with documents, progress, waiting, questions, receipts awaiting
  review, warnings, uncategorized and whether the month is closed, the busiest first. Clicking a row or a number opens that list;
  **Sıradaki** starts processing mode on the client with the most open work. Unassigned and undated documents are flagged above.
- **Belgeler page**: top bar (client · period · Alış/Satış, and for a client's month: *Portalı aç*, *Dönem raporu*, *Soruları kopyala*,
  *Dönemi kapat*), one toolbar (search, *Filtre ▾* for document type / category / warnings / awaiting review with removable chips,
  **Yükle ▾** = file / folder / phone / portal, *Excel ▾* (report or converter template), *İşleme modu*), status tabs (the bulk bar replaces them while rows are ticked),
  the list, and a totals line under it (Alış / Satış base, VAT, total, withholding; uncategorized / warnings / awaiting review shortcuts).
  The detail drawer and processing mode start with **whose document it is**: client, Alış/Satış, booking period, status; then counterparty
  and number.
- **Keyboard**: `Ctrl+K` command palette (go to a client by name or VKN, a page, or an action), `/` list search, `↑` / `↓` previous / next
  document, `Esc` closes the drawer, `Alt+←` / `Alt+→` previous / next period, `?` lists the shortcuts.
- **Status per client**: *Yeni → Kontrol edildi → İşlendi*, plus *Sorulacak* (with the question text) and *Hariç* (left out of totals and
  exports). Tabs above the list filter by status; checkboxes allow bulk status change, client assignment and moving to another period.
- **Booking period** defaults to the invoice month and can be changed per document (late invoices booked in a later month).
- **Closing a month** (*Dönemi kapat*) locks its documents. Documents imported later for a closed month are flagged, with a one-click move
  to the next open month. *Soruları kopyala* puts the month's questions on the clipboard as text for WhatsApp / e-mail.
- **İşleme modu** (processing mode): the filtered list one document at a time, document on the left, values on the right.
  Keys `1`–`9` copy a value (amounts as `1234,56`, dates as `10.07.2026`) for pasting into the accounting program;
  `Enter` marks it *İşlendi* and moves on, `K` / `S` / `H` / `Y` set the other statuses, `↑` / `↓` navigate, `Esc` exits.
  The detail drawer also has copy buttons next to each value.

## Reports (Raporlar)

Per client and month: the same client and period as the top bar (or *Dönem raporu* on a client's month in Belgeler). *Excel'e aktar* writes all of it to one workbook
(*Özet*, *Form Ba*, *Form Bs*, *Numara Boşlukları*). Documents marked *Hariç* and documents in other currencies are left out (and counted).

- **Dönem durumu** — documents, processed, waiting, questions, uncategorized, warnings, receipts (and vehicle contracts) awaiting review;
  each opens the filtered list.
- **KDV özeti** — output VAT (sales) and deductible VAT (purchases, receipts included) by rate; sales VAT − VAT withheld by the buyer −
  deductible VAT = this month's difference (payable or carried forward, *without* the previous month's carry-over); withholding on purchases
  is shown separately for KDV-2. It is a cross-check for the return, not the return itself.
- **Ba / Bs** — counterparties whose monthly total (VAT excluded) with the client reaches the limit (default 5,000 TL, editable on the page),
  with document counts. Cash-register receipts are left out unless ticked. Check the limit and scope against current rules.
- **Numara boşlukları** — gaps in the client's own sales invoice series (GİB numbering: series + year + sequence) for the selected year; a gap
  may be a cancelled invoice or one not imported yet.

Documents whose date could not be read have no month; they are listed under **Tarihsiz** (period picker; the dashboard shows the count) until a date or period is set.

## Tools (Araçlar) — Excel converter

Turns an Excel downloaded from one system into another program's template, on this PC. Pick the file or drop it on the page, check the
preview, then *Excel olarak kaydet* (default folder `%USERPROFILE%\Aphos\Raporlar`; the source file is never changed). If the file is
a sales list while the expense conversion is selected (or the other way round), the page switches to the right conversion.

- **İşletme Gider Dönüşümü**: the integrator's incoming e-Fatura list (e.g. "08 mal alış HAM hali") becomes the
  "Mal Alış - Gider" import template (e.g. "07-26 Mal Alış - Gider", suggested name `08-26 Mal Alış - Gider.xlsx`, prefixed with the
  client's name when the buyer VKN is a known client). One row per KDV rate (an invoice with 1 %, 10 % and 20 % becomes three rows with
  the same date / VKN / number / seller), *Belge tarihi* without the time, *Açıklama* = seller name, rows sorted by *Açıklama*. *Hesap
  kodu*, *Hesap adı* and the DBS gider kayıt türü / alt türü are left empty for the accountant (the list has no item lines; the same
  template exported from *Belgeler* fills the DBS columns from the items); the amount goes to *Alınan mal bedeli*.
- **İşletme Satışlar Dönüşümü**: the e-Arşiv sales list (e.g. "08 SATIŞLAR HAM") becomes the "SATIŞLAR EARŞİV" template (e.g.
  "07-26 SATIŞLAR EARŞİV", suggested name `08-26 SATIŞLAR EARŞİV.xlsx`). One row per KDV rate, in the source order, *Belge tarihi*
  without the time. Cancelled invoices (*Statü* "İptal Edildi") are left out and listed. The buyer's name goes to *Açıklama*, *Adı* and
  *Soyadı* (two words: one each; three or more: the first two are *Adı*, the rest *Soyadı*). *Hesap kodu* and *Hesap adı* are left
  empty (each client has its own account codes; the accountant fills them). Every row gets EAFAT, Normal Satışlar, Mal Satışı /
  Mal Satışı, işlem türü 1100 and *Nihai tük. satış* EVET; a buyer with a real 10/11-digit VKN/TCKN (not 11111111111) gets it in
  *TCK/VKN*, HAYIR and empty *Adı* / *Soyadı*. An *İstisna* invoice at 0 % is treated as an export: *İst./İad. kodu* 301, DBS satış türü "Tam İstisna Kapsamına Giren
  İşlemler", işlem türü empty, and it is listed for checking.
- The preview shows totals per rate, compared with the source's *Vergiler Hariç Tutar* / *KDV Toplamı*, and what to check: tevkifat
  (columns left empty), additional taxes such as ÖİV (not carried over), *KDV Diğer* (rate calculated), foreign currency (converted with
  *Kur*), rows whose rate totals don't match, duplicates, rejected / cancelled invoices, rows without amounts (skipped).

## Document files (Belgeler folder)

- Every imported file also gets a copy with a readable name in **`%USERPROFILE%\Aphos\Belgeler`**:
  `<Client (VKN)>\<year>\<08 Ağustos>\<Alış|Satış>\2026-08-12_<counterparty>_<number>.pdf` (unassigned: `_Atanmamış`, no date:
  `Tarihsiz`). Your own files are never touched; files that arrived through Aphos (phone, portal, Gelen Kutusu) are moved instead of
  copied. A PDF / photo with several documents stays one file (earliest date + original name); a document inside a ZIP becomes its own
  file; an invoice between two clients also appears in the other client's folder (a hard link, no extra space).
- The folder follows the data: when a document's client, booking period or date changes, its file moves too; when a document is deleted,
  its file goes to `Belgeler\_Silinenler\<day>` (never deleted for good). Aphos remembers each file's fingerprint (SHA-256), so a file
  moved or renamed inside Belgeler is found again; if a document's file is missing, the viewer offers **Otomatik bul** / **Dosyayı seç…**.
  Paths are stored relative to Belgeler, so copying the whole `Aphos` folder to a new PC just works.
- *Ayarlar › Belge dosyaları*: on/off, status, **Belgeleri Aphos klasörüne topla** (copies the files of uploads made before this feature,
  after a preview of how many files / how much space / how many are missing), **Dosyaları denetle** (documents whose file is missing →
  *Otomatik bul*; files no document uses → *_Silinenler*). The database backups do not include these files: copy the Belgeler folder to
  another disk now and then.
- **Getting files out**: drag rows from the list onto an Explorer window (the files are copied), or tick rows and use **Dosyaları kopyala…**
  in the bulk bar; the drawer has *Klasörde göster*.
- **Gelen Kutusu** (`%USERPROFILE%\Aphos\Gelen Kutusu`): files pasted there in Explorer are imported in the background. A client's folder
  (`ACME LTD (1234567890)`, created by *Yükle › Gelen kutusu klasörü* on the Belgeler page) assigns them to that client; files in the root
  are matched by VKN/TCKN. Imported files move on into Belgeler; unreadable ones go to `_Okunamadı`, already known ones to
  `_Zaten kayıtlı`. *Ayarlar › Gelen kutusu* turns watching off.

## Using it

Install with `release/Aphos-Kurulum-<version>.exe` or run the portable `release/Aphos-Tasinabilir-<version>.exe`.
The installer upgrades an existing "Fatura Okuyucu" installation (the program's earlier name) in place.
The executables are not code-signed, so Windows SmartScreen may warn on first launch: *More info → Run anyway*.

**Updates**: the installed version checks GitHub (`yildirimbayrakci/aphos-releases`, a public repo that holds only the installers; the
source repo stays private) a few seconds after start, or with *Ayarlar › Güncelleme › Güncellemeleri denetle*. Only the version file is
downloaded; no data is sent. A new version downloads in the background, is verified against its SHA-512, and installs on
*Yeniden başlat ve güncelle* (*Güncelle* button in the left rail) or when the app is closed. Data in `%APPDATA%\Aphos` is kept. The startup check can be turned
off in *Ayarlar*. The portable exe cannot update itself; it only reports a new version and opens the download page.

Drag PDF / XML / ZIP files, photos or whole folders onto the window (or use *Dosya ekle* / *Klasör ekle*). One upload belongs to one
client: if a client is selected in the sidebar, receipts and unmatched documents are assigned to it; otherwise Aphos asks *Bu belgeler
hangi mükellefin?* (search, recently used clients first, or *Mükellef seçmeden yükle*). A document already in the database without a
client takes the chosen client; documents already assigned elsewhere are not moved.

After the import the list switches to **Son yükleme**: only the documents of that upload, with a banner (new / already registered /
problem files) and a warning when documents went to a different client or stayed unassigned because their VKN says so. *Son yükleme*
also appears in the sidebar; phone and portal notifications have a **Göster** button, and phone photos sent within 15 minutes for the
same client form one upload. Uploads are kept for the session (the last 10).

Clicking a row opens the detail drawer on the right. Its **Belge** tab shows the source document inside the app
(PDF pages rendered with PDFium, receipt photos with the receipt's region outlined, XML as indented text; zoom with
the toolbar or Ctrl + mouse wheel). Drag the drawer's left edge to resize it (double-click the edge to reset); once it
is wide enough the document and the details are shown side by side. The width is remembered. In the viewer, hold the left mouse
button on the page and drag to move around (hand tool).

**Dark theme**: *Ayarlar › Görünüm* (Açık / Koyu / Sistem) or the *Tema* button at the bottom of the left rail. Document pages stay white.
Data is stored in a local SQLite database, `%APPDATA%\Aphos\aphos.sqlite`; only changed documents are written, and pending changes are
saved when the window closes. The older `fatura-veritabani.json` is moved into it on first start (checked, then kept as
`fatura-veritabani.json.tasindi-<date>`). Every day on first start a compressed copy goes to `%USERPROFILE%\Aphos\Yedekler\Otomatik`
(the last 7 days, 4 weeks and 6 months are kept); *Ayarlar › Otomatik yedek* shows the last one, takes one now and restores one (the
current state is backed up first). Document files (PDFs, photos) are not in these backups. *Ayarlar › Veri* also has a JSON backup /
restore that works across versions.
On first start, data from the old `%APPDATA%\Fatura Okuyucu\` folder is copied over automatically (the old folder is left untouched).

## Development

Requires Node.js 22.12+ (developed with Node 24).

```bash
npm install
npm run dev        # Electron + Vite with hot reload
npm test           # unit tests + end-to-end test on the sample PDFs in the parent folder (skipped if absent)
npm run typecheck
npm run dist       # builds release/*.exe (NSIS installer + portable), no upload
npm run release    # same, then uploads to the aphos-releases GitHub repo as a published release (needs GH_TOKEN)
```

Publishing an update: bump `version` in `package.json`, then `npm run release` with `GH_TOKEN` set to a fine-grained GitHub token that
has *Contents: Read and write* on `aphos-releases` only. electron-builder creates the `v<version>` release and uploads the installer,
`latest.yml` and the blockmap; installed apps pick it up on their next check.

Automated UI smoke test (imports a folder, saves screenshots of every screen, writes an Excel file, quits):

```bash
APHOS_SELFTEST_OUT=<output folder> APHOS_SELFTEST_INPUT=<folder with invoices> npx electron .
```

## How PDF reading works

1. **PDFium** (WebAssembly, `@embedpdf/pdfium`) renders each page at 200 dpi; **zxing-cpp** (WebAssembly, `zxing-wasm`) decodes QR codes.
2. If no invoice QR is found, the page's embedded images are decoded at native resolution with a sharp (nearest-neighbour) upscale —
   many issuers embed a small 140×140 QR image that blurs when the page is rendered — then 300 and 108 dpi renders are tried.
3. The page text (PDFium text layer) supplies names, withholding and item text; without a QR it supplies everything.
4. **Noter makbuzu** pages ("NOTERLİK E-MAKBUZU") are recognized first and read by their own parser (`src/core/notary.ts`): notary
   office + TCKN as seller, the payer ("İlgilinin Ad Soyad / Unvan (TCKN/VKN)") as buyer, so the client matches as a purchase; Belge No,
   ETTN, journal no and transaction; KDV on the notary fee / other collections (base found by matching the printed KDV to a legal rate),
   harç / değerli kağıt etc. as a 0 % line. They are a document type of their own (*Belge türü › Yalnız noter makbuzları*).
5. **e-SMM**: a PDF's embedded e-SMM XML (PDFium attachments) is preferred; pages with an e-SMM QR or the "Serbest Meslek Makbuzu"
   title are read by `src/core/smm.ts` (QR + text layer, wrapped item descriptions joined).
6. Continuation pages (no invoice header) are attached to the previous invoice and not rendered, which keeps imports fast (~0.15 s per page).

The heavy work runs in a Web Worker so the UI stays responsive.

## Project layout

```
src/core/        pure TypeScript domain logic (shared by app and tests; reusable for a future mobile app)
  qr.ts            GİB karekod JSON parser
  pdfText.ts       text-layer parser (header fields, parties, totals, items)
  ubl.ts           UBL-TR XML parser
  smm.ts           e-SMM (serbest meslek makbuzu): GİB XML, both QR variants, text layer
  notary.ts        noter makbuzu text-layer parser
  build.ts         merges sources into an Invoice + consistency checks
  pdfium.ts        thin PDFium wrapper (text, render, embedded images, attachments)
  pdfPipeline.ts   page scanning and page → invoice grouping
  categorize.ts    direction, counterparty, category rules
  convert.ts       Excel converter (Araçlar): İşletme Gider / İşletme Satışlar template conversions
  templateExport.ts Belgeler rows -> the converter's target templates (Excel ▾ on the Belgeler page)
  report.ts        rows, totals, category / VAT summaries
  exportPayload.ts data handed to the Excel writer
  receipt/         receipt photo pipeline: layout (segmentation), parse (fields + checks), toInvoice, photo
src/ocr/         PaddleOCR port to TypeScript (DB detection, orientation, CTC recognition) on onnxruntime-node + sharp
src/main/        Electron main process (window, app:// protocol, files, JSON store, Excel via ExcelJS,
                 OCR utility process, phone upload server, auto-update via electron-updater)
src/preload/     safe bridge (contextIsolation + sandbox)
src/renderer/    React UI + engine worker
tests/           Vitest tests
```

## Environment notes

- Node 24's `fs.cpSync` crashes on Windows paths containing Turkish characters (such as `yıldoş`); the code avoids it.
- The PDFium Emscripten runtime asserts on a non-ASCII script path in Node; tests pass `thisProgram: 'pdfium'`.

## Not done yet / next steps

- Excel template of your own (current layout is a default).
- Structured line items from PDF text (currently item descriptions are extracted as text for keyword matching; XML gives full lines).
- Real UBL-TR XML samples to test against (the parser is tested with a synthetic file).
- Receipts: more real samples for the truth file; HEIC files dropped directly on the PC are not decoded (the phone page converts to JPEG).
