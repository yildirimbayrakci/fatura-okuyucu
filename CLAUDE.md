# Aphos — context for Claude

Windows desktop app (Electron) for a Turkish **accountant (mali müşavir)** who processes clients' e-Fatura / e-Arşiv invoices,
photographed cash-register receipts (yazar kasa fişi) and photographed vehicle sale contracts (araç satış sözleşmesi), then enters them
into accounting / integrator software.
Written by the owner (a Java/React full-stack developer working alone) with Claude. README.md has the user-facing feature list.
DEVIR-NOTU.md (Turkish) is the handover note of 2027-01-01 for a second developer: setup, what is not in the repo, state at handover.

## Working agreements (from the owner)

- **Free and local only.** No paid services, no cloud OCR/AI, nothing leaves the PC. One user, not published. The one exception is the
  update check: it only downloads `latest.yml`/installers from the public `aphos-releases` GitHub repo (installers only; source stays private).
- **Integrator portals (2026-09-25):** the portal (embedded in the client tab since 2026-09-28) is manual — the accountant presses *Giriş* and downloads; Aphos only fills
  the saved login form and imports what is downloaded. Automatic fetching goes through **official web services only** (e.g. Trendyol's
  documented API, a web-service account from Mikrokom/Kolaysoft); no unattended logins into portals or use of their internal calls.
  Passwords only in the `safeStorage`-encrypted secrets file (never in the DB, backups or logs).
- **No release builds unless asked.** Don't bump the version or run `npm run dist` / `npm run release` until the owner says to pack. For
  checks use `npx electron-vite build` + the self-test. `npm run release` publishes to GitHub, so it is always the owner's call.
- **UI text is Turkish**; code comments are Turkish; README and this file are English. The owner writes to Claude in English.
- **Slower features go behind a setting, default off** (e.g. *Ayarlar › Fiş okuma* defaults to *Hızlı*).
- When given a batch of tasks, run the full test suite + screenshot self-test **once at the end**, not after every step.
- **Commit only when asked.** Old installers in `release/` are removed by moving them to the Recycle Bin (keep the latest).
- Before building features that depend on the accountant's answers (see *Open items*), ask; don't guess formats.
- Tax logic (KDV, Ba/Bs) is presented as a cross-check with explicit caveats, never as the official return.

## Stack

Electron 44 · electron-vite 5 · Vite 7 · React 19 · TypeScript ~5.9 · vitest 5 · electron-builder 26 (NSIS + portable).
PDF: PDFium WASM (`@embedpdf/pdfium`). QR: `zxing-wasm`. XML: `fast-xml-parser`. ZIP: `jszip`. Excel: `exceljs`.
OCR: PaddleOCR PP-OCRv6 small (det + multilingual rec) + ch_ppocr v2 cls, ONNX models in `resources/ocr`, run with
`onnxruntime-node` in an Electron **utility process**; images via `sharp`.

## Layout

- `src/core/` — pure logic shared by renderer, main and tests (no DOM, no Electron).
  - `types.ts` data model · `db.ts` defaults, `normalizeDb` (migrations!), merge · `build.ts` invoice finalize/merge
  - `dashboard.ts` per-period client stats (`periodOverview`, `inPeriod`, `shiftPeriod`, `previousMonth`) for the sidebar and Pano
  - `dbDiff.ts` save diff (`diffDb` by object identity, `applyChanges`, `dedupeInvoices`)
  - `qr.ts`, `pdfText.ts`, `pdfium.ts`, `pdfPipeline.ts` (`readPdf`: pages + embedded e-SMM XML), `ubl.ts` — invoice readers
  - `notary.ts` noter makbuzu · `smm.ts` e-SMM (GİB `eArsivVeri` XML, standard + short QR, text layer) · `docTypes.ts` document kinds
  - `vehicle.ts` araç satış sözleşmesi from photo OCR (`isVehicleContract`, `stampRegion`, `stampNumber`, parties by column, body
    fallback; OCR variants: "SATI BEDELI" (Ş dropped, `PRICE_LABEL`), a phone number glued to the label ("ALICI5362776649"),
    Ğ read as "Č") · `money.ts` `parseTrWords` (amount in words)
  - `categorize.ts` client assignment (`assignClients`) + direction + category · `report.ts` rows (`buildRows`), summaries
  - `work.ts` per-client status / booking period / closed months · `reports.ts` VAT summary, Ba/Bs, invoice-number gaps
  - `convert.ts` Excel converter (Araçlar): `SheetCell` / `SheetSpec`, header lookup by folded name (`findHeader`), `CONVERTERS`,
    `listKind` (purchase vs sales list: which side's VKN is constant; the page switches converter when the file is the other kind).
    Both read the integrator invoice list with `readInvoiceList` (one line per KDV rate, date without time; warnings for tevkifat,
    ek vergi, KDV Diğer, currency, totals, duplicates) and fill a `Template` (headers verbatim from the sample, KDV ORANI as a plain number):
    - *İşletme Gider Dönüşümü* (`convertIsletmeGider`): gelen e-Fatura list → "Mal Alış - Gider"; AÇIKLAMA = seller, sorted by AÇIKLAMA;
      Hesap kodu/adı left empty, amount in ALINAN MAL BEDELİ. DBS gider kayıt türü/alt türü by `dbsExpense(TemplateDoc.items)`
      (accountant's rules, 2026-10-02; texts verbatim incl. odd spacing): item line with kargo / komisyon / reklam / platform hizmet
      bedeli → its alt türü, 2+ kinds → "Diğer Hizmet Giderleri ( GVK 40/1 )", türü "İndirilecek Giderler (GVK Md. 40)"; items with
      other lines too are warned. The integrator list has no item lines (its *Açıklama* note says "Kargo Çıkış Kodu" on ordinary
      purchases, so it is not used): empty in the converter, filled only in the Belgeler export.
    - *İşletme Satışlar Dönüşümü* (`convertIsletmeSatis`): e-Arşiv sales list → "SATIŞLAR EARŞİV"; source order; Statü "İptal Edildi"
      skipped (warned); HESAP KODU / HESAP ADI empty (codes differ per client; the accountant fills them); AÇIKLAMA = buyer, ADI/SOYADI
      by `splitPersonName` (3+ words: first two = ADI); constants EAFAT / EVET / Normal Satışlar / Mal Satışı / 1100; buyer with a real
      VKN/TCKN (`isPlaceholderId` false) → TCK/VKN + NİHAİ TÜK. SATIŞ HAYIR + ADI/SOYADI empty (accountant, 2026-10-02); İstisna invoice
      at 0 % = export (owner's rule):
      İST./İAD. KODU 301, "Tam İstisna Kapsamına Giren İşlemler", İŞLEM TÜRÜ empty, warned.
    The templates are filled from `TemplateDoc`s (`giderSheet` / `satisSheet`, `Converter.build`; `TemplateDoc.code` = BELGE TÜRÜ,
    undefined = the template's EFAT / EAFAT, null = unknown → empty), so the Belgeler export can reuse them.
  - `templateExport.ts` Belgeler *Excel ▾* › *İşletme Gider Şablonu* / *İşletme Satışlar Şablonu* (`Converter.exportName`; file
    `templateExportFileName` = `Converter.exportFile` + export day, e.g. "İşletme Satışlar Raporu 27_09_2026"): `buildTemplateExport(converter, rows)` takes the
    listed rows of the template's direction (`in` / `out`; others and unassigned only counted), groups `inv.vat` per rate, BELGE TÜRÜ by
    `templateDocCode` (e-Fatura EFAT, e-Arşiv EAFAT, fiş / noter / e-SMM / araç unknown → empty + warning), item names (`inv.lines`,
    else `itemsText` split on " | "; never the note) for the DBS rule, and warns per document
    (unreviewed photo, undated, currency, tevkifat, stopaj, other taxes). UI: `TemplateExportDialog` (preview + save via `saveSheet`).
  - `clientImport.ts` client list from Excel (`planClientImport`: match by TCKN/VKN, rename + add numbers, create, skip)
  - `archive.ts` Belgeler folder planner (pure): `clientFolder`, `placementFolder`, file names, `planArchive` (store / move / path
    fixes, hard-link folders for two-client documents), `applyArchiveResults`, `releasedFiles`, `relinkGroup`
  - `portals.ts` portal kinds/presets, `portalName`, `normalizePortals` (`Client.portals`: id, kind, url, username; never passwords)
  - `docTypes.ts` document kinds (`docKind`: fatura / fis / noter / smm / arac; `awaitsReview` / `isReviewed` for photo documents) · `notary.ts` noter e-makbuzu
    parser (scrambled text layer → fields by shape; KDV base = printed amount matching KDV at a legal rate; rest as 0 % line)
  - `ublView.ts` readable XML view data (`ublView`: parties with address / tax office / contact, references, lines, taxes incl.
    withholding + exemption reasons, totals, payment, notes; `embeddedXslt`: the invoice's own XSLT; `viewFromInvoice` for non-UBL
    XML such as e-SMM); `tests/ublView.test.ts`
  - `nameCase.ts` `displayName`: capitals → Turkish title case for display (legal suffixes, acronyms, "ve"); `tests/nameCase.test.ts`
  - `importBatch.ts` "Son yükleme" batches (`addBatch` merges phone/portal uploads within 15 min, `summarizeBatch`)
- Renderer extras: `ui.tsx` has `usePaged` + `Pager` (100 rows/page); `filters.ts` `clientMatches`; `update.ts` update-status hook;
  `summaryCards.ts` (which four Belgeler summary cards: Satışlar, Alışlar, KDV farkı, İlerleme, Tevkifat, Stopaj, Ba/Bs, Açık sorular).
  `blerp.tsx` = the owner's easter egg (inside joke, 2026-11-28): `assets/okuyom.mp4` (1.5 s, sound) pops up in the middle, plays
  once and fades (click = dismiss) when an import finishes (also phone / portal / inbox), an Excel / report / converter / template
  export or *Dosyaları kopyala* succeeds, or İşleme modu reaches *Liste bitti* (`celebrate()`; ignored while playing). Off by default;
  5 quick clicks on the sidebar "A" toggle it (`localStorage` `aphos.okuyom`; on = toast + plays at once, off = toast). `.blerp` is in
  `PortalPane`'s `OVERLAYS`; the `app://` scheme has `stream: true` and an `.mp4` MIME for it. Self-test `summary.blerp` (muted).
  - `receipt/` — `layout.ts` segmentation (`segmentReceipts`): anchors = TOPLAM (`TOTAL_LABEL` incl. OCR variants "T0PLAM" / "10PLAN" /
    cut-off "OPLAM"), else TOPKDV, else FİŞ NO (`FIS_LABEL`, tolerant: "IS NO", "rt$ NO", "HS-NO"; not POS / İŞLEM / SİPARİŞ / "S No");
    an anchor's width takes only the nearest amount-only box on its row (a neighbour's "50,320 LT X 65,97" used to widen it and kill the
    neighbour's anchor); a lower anchor without its own FİŞ NO / VKN line above is the upper one's continuation (bank slips; bank-row
    numbers like "İŞYERİ NO 2600919662" don't count as VKN lines); header walk stops at the previous receipt's EKÜ / Z NO / MF-serial
    lines (`RECEIPT_END`). Receipt-style e-Arşiv slips (BİM, File, Pavo; anchor = "E-ARŞİV FATURA" title + nearby Fatura/Belge No / ETTN,
    or a belge-no line confirmed by ETTN / NİHAİ TÜKETİCİ / GMU; never on A4 pages, `A4_MARK` "Senaryo" / "Özelleştirme") are regions
    with `kind: 'earsiv'` that own the TOPLAM lines below them until a FİŞ NO. `index.ts` `parsePhotoDocs` → `{ receipts, slips }`
    (`parseReceiptsFromOcr` = receipts only). `slip.ts` `parseSlip` (belge no with OCR digit fixes, date — year from the belge no when
    garbled, seller = first legal-suffix line + VKN/VDM/VDN line (a check-digit failure is kept and warned), buyer, ETTN, KDV table:
    rates computed from amounts because "%" reads as "9"/"96"; BİM prints amounts half a line up, so the total comes from the table and
    is cross-checked against nearby printed totals; crumpled slip without readable totals: item amounts summed, accepted only if
    the sum's digits appear in the garbled TOPLAM row ("26390011" = 2.639,00 TL), VAT from the item rates; ETTN label "ETIN" and "/"
    for "f" accepted; date "10.09 2026"; a partly read belge no is never completed (its end can be under the roll's edge stripe), only
    shown in the warning) + `slipToInvoice` (GİB QR inside the slip → `invoiceFromQr` with the slip's name;
    else text, warned). `parse.ts` fields + checks (`validate`, `revalidate`; dates also "19 07 2026" and "TARİH: 22/07/26"; header
    date / fiş no only above TOPLAM ("FIS: C46" without NO too); 0,00 items ignored; single-rate receipt uses the printed KDV (device
    rounding 117,38 vs 117,37 from the base); no valid ID → a VD-line TCKN with one misread digit is repaired by `repairTckn` (unique
    fix under both check digits) and warned (`taxIdRead`); name walk skips slogans ("YİNE BEKLERİZ") and takes "SHELL PETROL A.Ş."
    from "… A.Ş. ŞEVKAT MAH."), `photo.ts` photo → invoices (slips first, QR outside slips = A4 path, A4 text
    fallback only without slips; `readPhotoCodes`: A4 e-invoice without a decoded QR → `upscaleSmooth` 1.5x / 2.5x / 3x ≤16 MP; each
    slip region (`slipRegions`) without a GİB QR → crop (+ a slip-width margin below) and retry 1x denoise / 2.5x / 2x denoise;
    `PhotoCodeReader` takes `{ denoise }` = zxing `tryDenoise`),
    `docLines.ts` (`looksLikeEInvoice`, `isA4EInvoice` (importer: no second read), `photoDocLines`: OCR boxes → PDF-like lines, left
    column then right, label + value joined; used for names on QR photos and as a text fallback via `parsePageText` when no QR),
    `refine.ts` second-read selection, `toInvoice.ts` receipt → Invoice, edits, re-read merge
- `src/ocr/` — `paddle.ts` (PaddleOcr, `loadImage` caps at 2000 px, `cropForOcr`, `recognizeCrop`), `enhance.ts` (shadow
  flattening + faded-ink darkening), `refineRegions.ts` (second read with early stop), `stamp.ts` (blue-ink-only read of a region,
  OCR request kind `stamp` / IPC `ocrStamp`; no 5-digit number in the whole region → overlapping horizontal bands, ≥2 bands must
  agree: a hand-stamped date over the number made the detector merge both into one box; still nothing → faint light-blue stamp:
  located in a gamma-boosted blue map (`faintBlueImage`), read from the original color crop of that quad (the blue map breaks thin
  light strokes, "2" → "4"; `PaddleOcr.detectQuads` / `readQuads`), color and red-channel reads must agree, line marked `guess` →
  belge no filled with a "tahmin edildi; kontrol edin" warning), `geometry.ts`, `image.ts`
- `src/main/` — `index.ts` window, `app://` protocol + CSP, IPC, self-test hooks, flush-before-close · `store.ts` `Storage`
  (electron-free: JSON → SQLite migration with verify, JSON fallback, serialized writes, legacy copy from `%APPDATA%\Fatura Okuyucu`)
  · `archive.ts` Belgeler file ops (hash, copy vs move, ZIP entry extraction, "(2)" names, hard links, locate by SHA-256, `_Silinenler`)
  · `inbox.ts` Gelen Kutusu watcher (`fs.watch` recursive, size-stable, folder → client, `_Okunamadı` / `_Zaten kayıtlı`)
  · `sqliteStore.ts` `node:sqlite` store (WAL, `PRAGMA user_version` schema) · `backups.ts` daily gzip backups + retention + restore
  · `ocrHost.ts`/`ocrWorker.ts` OCR utility process · `phoneServer.ts`/
  `phonePage.ts` phone upload page (client search, crop editor after camera, gallery tray with optional crop) · `excel.ts` list export + period report workbook +
  `readSheetRows` + converter I/O (`readSheetValues` keeps numbers, dates → `YYYY-MM-DDTHH:mm`; `writeSheetSpec`) · `updater.ts` electron-updater (GitHub feed, status events, portable = notify only) · `portal.ts` integrator
  portal as a `WebContentsView` inside the main window (partition `persist:portal-<accountId>`; renderer sends the placeholder's bounds,
  view hidden but kept alive when the section/tab changes or a renderer overlay is open (for an overlay `portalSnapshot` captures
  the page, the placeholder paints that image, only then `portalHide`: no blank frame under a menu; portal views use
  `backgroundThrottling: false` so they have a frame ready when shown again); login-form fill on the account's own host only;
  download events → `IPC.portalDownload`, finished XML/ZIP/PDF → import; Alt+←/→ / F5 in the view, tab shortcuts forwarded as `IPC.shortcut`)
  · `secrets.ts`
  `safeStorage` password file `userData/portal-sifreleri.bin` · `fileNames.ts` safe names, `localDay` · `selfTestPortal.ts` fake portal
- `src/preload/index.ts` — sandboxed contextBridge API; contract in `src/shared/api.ts` (IPC names + types)
- `src/renderer/src/` — React app. `store.tsx` (db + rows + toasts; saves `diffDb` vs. last saved state, full save when unknown), `importer.tsx` (import queue, photo OCR + second read),
  `filters.ts`, `workActions.ts` (Db→Db status/assign/period/close), `themes.ts` (theme data: ~23 seed colours per theme,
  pure, tested by `tests/themes.test.ts`) + `theme.ts` (applies seeds as `--c-*` on `<html>`, `localStorage` `aphos.theme`), `engine/` (Web Worker: PDF/QR/XML/ZIP,
  viewer rendering). Pages: Dashboard (*Dönem panosu*, start page), Invoices (compact context bar, summary cards, attention line, toolbar with an `.icon-bar` (Dosya / Klasör ekle, Telefondan, Portaldan, Gelen kutusu, Excel ▾ =
  report / converter templates; icons only, `Tip` hover tooltips from `ui.tsx`), status tabs / bulk bar, then `.list-split`: list with sticky totals rows under the columns) + document panel
  as the page's second grid column, full height from the tab bar down (`InvoiceDetail`, only while a document is open, no space reserved
  when closed; the left column narrows: below 900 px the four summary cards become the one-line `.sum-strip` (same chosen figures),
  below 760 px the search box shrinks; list columns drop by container query when the list is narrow; viewer on top and details
  below at any width with a draggable divider, `aphos.drawerDocHeight`; the ↑ button in the viewer bar (left of the folder icon,
  `ViewerCollapseContext`, absent in İşleme modu) collapses the viewer to a thin bar that reopens it,
  `aphos.drawerDocOpen`; no Belge / Bilgiler tabs)). Deleting documents:
  row trash icon, bulk *Sil*, Delete key, all via `useDeleteDocuments` (`archiver.tsx`: confirm, closed months skipped,
  files to `_Silinenler`); the document panel itself has no delete button (owner's choice),
  Clients, Reports (own client switcher in the Raporlar tab; also the *Dönem raporu* section of a client tab), Tools (*Araçlar* › Excel dönüştürücü: pick/drop, preview, save; while on this
  page a file dropped on the window goes to the converter via `TOOL_DROP_EVENT`, not the importer), Categories, Parties, Settings. App layout: `.sidebar` (dark chrome: brand + Ctrl K, ungrouped main
  pages + collapsible groups *Tanımlar* / *Araçlar*, Ayarlar) + `.workspace` (`TabBar`, then the active tab's page).
  **Tabs (browser-like, 2026-09-28):** `tabs.ts` (pure, `tests/tabs.test.ts`): every page and every client is at most one tab
  (`page:<id>` / `client:<id>`); a left-menu item opens its page as a tab or jumps to it; new tabs open right of the active one; each tab
  keeps its own filters + open document, the period stays global; only the active tab is mounted (`<main key={tab.id}>`); tabs
  remembered in `localStorage` `aphos.tabs` (migrated from `aphos.clientTabs`); Ctrl+T picker, Ctrl+W / middle click close, Ctrl+Tab,
  Ctrl+1…9, drag to reorder, right-click menu (close / others / to the right / client tabs / all; `closeGroup`, also in Ctrl+K). `nav.tsx` `useNav()` (`openPage`, `openClient(id, {section, filters})`, `openList(patch)`: a real client
  → its tab, else the Belgeler tab). The Belgeler tab = all clients / Atanmamış / Son yükleme (view switch in its context bar); a client
  tab = the client's page with sections `ClientSections` (Belgeler · Dönem raporu · Portal; several portal accounts = dropdown, none =
  *Portal ekle* → client form) shown in the context bar via `ClientSectionsContext`. `PortalPane` = toolbar (back / forward / reload /
  home / address), the placeholder for the portal view, and a downloads shelf (`portalStore.ts`: downloading → reading → n new /
  already saved / problem, *Göster* opens the batch); toasts move to the top while a portal is shown.
  Components: `ContextBar` (title = client name + VKN/TCKN, section switch in client tabs, actions, direction, `PeriodStepper`;
  `pickClient` = `ClientSwitcher` as title (Raporlar tab); `ClientSwitcher` also used for the rules scope on Kategoriler / Cariler),
  `TabBar` ("+" / Ctrl+T opens `ClientList` as a picker: search, pinned, per-period counts via `core/dashboard.ts`), `CommandPalette` + `ShortcutSheet` (Ctrl+K, ?), `ui.tsx` `Dropdown` / `MenuItem` / `ClientAvatar`,
  `InvoiceDetail` (drawer), `DocViewer` (PDF/photo/XML, hand tool, zoom; photo with a known region: *Fiş* (only the region,
  zoom enlarges it) / *Tüm fotoğraf*; XML: *Belge* (embedded XSLT via `XSLTProcessor` in a `sandbox=""` srcdoc iframe; falls back
  if Chromium drops XSLT) / *Özet* (`UblSummary`) / *Kaynak* (raw XML), `aphos.xmlMode`),
  `WorkPanel`, `ProcessMode` (keyboard processing), `ReceiptPanel` (crop + editor + high-quality re-read), `VehiclePanel` (contract
  editor), `PhoneDialog`.
- `tests/` — unit tests + e2e tests on the sample files (skipped if the samples are missing).

Sample documents live in **`examples/`** inside the project (git-ignored: real client data): `e-fatura/`, `e-arşiv/` (incl. QR-less
`1.pdf`–`3.pdf` and the images `Grundig.jpeg` / `HM.jpeg`, `tests/eInvoicePhoto.e2e.test.ts`), `receipt/`
(the 4 truth-file photos), `new case/` (2026-10-21: 19 multi-receipt photos incl. 7 with receipt-style e-Arşiv slips, `e_arsiv_*.jpeg`;
truth `tests/receipts.newcase.truth.ts`, test `tests/receiptPhotos.e2e.test.ts`, `APHOS_DRAW_DIR=<dir>` draws the found regions;
OCR / QR results cached in `tests/.output/newcase-*`, bump `QR_CACHE` when QR reading changes; 2026-11-24: + 3 photos from the
accountant's "aphos hatalı" folder, `2026-09-09_*` / `2026-10-14_*`), `notary receipt - makbuz/`, `e-smm/` (20 lawyer e-SMM PDFs with embedded XML), `Araç Satış Sözleşmeleri/`
(11 contract photos + `dogru-degerler.json`, the truth for `tests/vehicle.e2e.test.ts`; `stampFaint` = stamp too faint, must stay empty
rather than wrong; kept there because it holds private persons' names and TCKNs). `e-arşiv/ödeal satış faturaları.pdf`: 18 Ödeal
e-Arşivs in one PDF ("Vergi No" label and number on separate lines). Tests read them via
`tests/helpers/samples.ts`; without `examples/` they fall back to the old layout (project inside `yıldoş/`: `../Örnek YKF foto`, `../Örnek faturalar PDF`, `../Gelen E-Arşivler.pdf`).
Use `APHOS_SELFTEST_INPUT=<project>/examples` for the screenshot self-test.

## Data model essentials

- `Db = { version: 1, invoices, categories, settings: { clients, parties, babsLimit?, receiptOcr? } }`, stored in
  `%APPDATA%\Aphos\aphos.sqlite` (Node's built-in `node:sqlite`, no native module). Step 1 of the move: each invoice / client /
  category / party is a JSON row (`documents.json` etc., plus a few copied columns), settings one row; the renderer still loads the whole
  `Db` and `normalizeDb` still does data migrations. Any data-shape change needs a migration in `normalizeDb` + a test in
  `tests/clients.test.ts`; a table/column change needs `SCHEMA_VERSION` + a step in `SqliteStore.migrateSchema` + `tests/storage.test.ts`.
- **Saving:** state is immutable; `update()` must return unchanged invoices as the same objects (the diff is by identity, an in-place
  mutation is never saved). The old `fatura-veritabani.json` is migrated on first start, deep-compared inside the transaction, then renamed
  `.tasindi-<stamp>`; if the compare fails this version keeps writing the JSON. If data can't be read, saves are refused (no overwrite).
  Daily backup `Aphos\Yedekler\Otomatik\aphos-<date>_<time>.sqlite.gz` (quick_check first; keep 7 days / 4 weeks / 6 months);
  restore swaps the file, keeps `aphos.sqlite.onceki-<stamp>` and reloads the window.
- **Client (mükellef)** has several `taxIds` (VKN and/or TCKN). Assignment: invoice buyer/seller number → client (purchase/sale;
  an invoice between two clients yields two rows). Receipts have no buyer: explicit `clientId` (import context / phone page),
  else a client number printed on the receipt, else the only client, else unassigned. ID match beats explicit `clientId` for invoices.
- **Row** = one invoice seen from one client; key `${inv.key}|${clientId ?? '_'}`. Use `findRow` when a key may change.
- **Per-client work** in `inv.work[clientId]` (`'_'` = unassigned, used as fallback): status `new|checked|ask|done|excluded`,
  booking `period` (YYYY-MM, default invoice month; empty date → undated, "Tarihsiz" in the period picker), `question`, manual `categoryId`.
  Legacy `inv.categoryId` is a fallback. Closed months: `client.closed[period] = ISO`; rows get `locked` / `late`.
- **No time of day on any document** (owner's request): `Invoice` has no `time`; `normalizeDb` strips it from older data.
- **Receipts** (scenario `OKCFIS`): number shown as `F0001` (fiş no only); no Z no stored or shown. The parser still reads Z no
  (receipt segmentation) and `receiptKey` still contains it, so old and new imports dedupe alike; `normalizeDb` strips `receipt.zNo`
  and the `Z0121-` prefix from older data.
- **Noter makbuzu** (scenario `NOTERMAKBUZ`, type `MAKBUZ`): seller = notary office (notary TCKN), buyer = payer → purchase of the client.
- **Uploads:** a non-quiet import with no client selected asks for one (`ClientPickDialog`); a duplicate without a client adopts the
  chosen one (`mergeIntoDb`); the list then shows the batch (`filters.batch`, session-only in `importer.tsx`).
- Document kinds (`docTypes.ts`): scenario `OKCFIS` = fiş, `NOTERMAKBUZ` = noter makbuzu, `ESMM` = e-SMM, `ARACSATIS` = araç satış
  sözleşmesi (type `SOZLESME`), else fatura.
- **Araç satış sözleşmesi** (photo): `no` = the 5-digit blue stamp, seller = first seller (left column), buyer = right column, proxies
  (`VEKİLİ`) ignored; price as a 0 % VAT line; `inv.vehicle` = { plate, confidence, reviewed, rows }. Key
  `ARAC|date|sellerId|buyerId|plate|price` (no belge no: it is the least reliable field). The importer runs `ocrStamp` on
  `stampRegion(ocr)` when `isVehicleContract`; the worker skips QR decoding for contracts.
  e-SMM: `lineTotal` = brüt ücret, `incomeTaxWithholding` = G.V. stopajı, `withholding` = KDV tevkifatı (both optional),
  `payable` = net tahsilat; `finalizeInvoice` subtracts stopaj before the tevkifat/rounding check.
- Category priority: manual → the client's cari rule → the client's keywords → counterparty default → keywords (items/notes first,
  then counterparty name; Turkish folding + softening). Categories are shared by all clients; per-client rules live in
  `Client.categoryRules` = { parties?: VKN → categoryId, keywords?: categoryId → string[] } (`cleanRules` in `normalizeDb` drops rules
  to deleted categories). Edited on Kategoriler / Cariler with the *Kurallar* scope switcher (Genel or a client; opens on the global
  client), listed/removable in the client form, and offered in the drawer after a manual category change (*Evet, kural yap*).
- **Files:** `source.file` is always the absolute path to read. Since the archive (1c) an imported file is also copied into
  `%USERPROFILE%\Aphos\Belgeler\<Client (VKN)>\<YYYY>\<MM Ay>\<Alış|Satış>\<date>_<party>_<no>.<ext>` and `source.stored` = { rel, sha256,
  size, links?, original } (rel is relative, so a moved Aphos folder / new PC only needs a path fix). The renderer's `ArchiverProvider`
  (`archiver.tsx`) reconciles 1.5 s after any db change: new uploads (after `settings.archive.since`) are stored, documents whose client /
  period / date changed are moved; older uploads only via *Belgeleri Aphos klasörüne topla*. Files from Aphos' own incoming folders
  (phone, portal, inbox) are moved, others copied; ZIP entries are extracted (entry cleared, fileName = entry name). Deleting documents
  goes through `removeInvoices` (files to `Belgeler\_Silinenler\<day>`; nothing is ever hard-deleted). The viewer probes the file and
  offers *Otomatik bul* (SHA-256 / name search) / *Dosyayı seç…*.

## Commands

```bash
npm install            # then on a fresh checkout: node node_modules/electron/install.js (npm install does not download Electron's binary)
npm run dev            # hot reload
npm run typecheck
npm test               # ~40 s; e2e parts need the sample folders
npm run dist           # release/Aphos-Kurulum-<v>.exe + Aphos-Tasinabilir-<v>.exe (bump package.json version first; only when asked)
npm run release        # dist + upload to github.com/yildirimbayrakci/aphos-releases (GH_TOKEN; only when the owner says so)
                       # scripts/ensure-release.mjs creates the v<version> release first (nsis + portable uploads raced to create it → 422)
APHOS_BENCH=1 npx vitest run tests/receipts.refine.bench.test.ts   # second-read benchmark (~3 min per variant set)
```

**Screenshot self-test** (run after `npx electron-vite build`, or with `release/win-unpacked/Aphos.exe`):
`APHOS_PHONE_HOST=127.0.0.1 APHOS_SELFTEST_OUT=<dir> APHOS_SELFTEST_INPUT=<yıldoş folder> npx electron .`
It imports the samples into a separate userData, walks the screens (list, drawer, viewer, resize, client/month, processing
mode keys, clients, client picker, reports, Kobalt theme, settings, phone dialog), writes PNGs + `summary.json` (DOM/canvas checks, re-read
counts) + `rapor.xlsx`, then quits. Steps live in `App.tsx`. Always read `summary.json`, not only the PNGs.
With all of `examples/` (~30 photos incl. `new case`) a run takes ~5 minutes; the safety quit is at 20 minutes (`index.ts`; one
slow first run after a build exceeded the old 10). No `summary.json` + "OCR süreci kapandı (kod 0)" in the log = the safety quit hit
while OCR was still running, not an OCR crash; rerun.
The self-test also imports a generated 2500-client Excel list (paging/search timings in `summary.clientImport` etc.). With
`APHOS_UPDATE_TEST_CONFIG=<app-update.yml pointing to a local generic feed>` it also checks, downloads and verifies an update
(`summary.update`) without installing it; the updater cache then sits in `%LOCALAPPDATA%\<updaterCacheDirName>`.
It also runs a fake local portal (`selfTestPortal.ts`): saves a portal password, opens the portal section of the client's tab, checks
the form fill, downloads a UBL and checks it was imported for the right client (`summary.portal`: `dbHasPassword` must be false,
`shelf` = downloads shelf text; the screenshot `05e2-portal-sekmesi` does not contain the portal page itself, it is a native view).

## Pitfalls learned the hard way

- **Dev runs must never touch the installed app's real data.** When `!app.isPackaged`, `index.ts` (`devData`) moves `userData` and
  `incomingRoot()` to `<project>/.dev-data` (git-ignored), skips the "Fatura Okuyucu" legacy copy and shows "TEST verisi" in the window
  title. Build every new path from `app.getPath('userData')` or `incomingRoot()`, never from `home` / `appData` directly. A packaged build
  (`release/win-unpacked/Aphos.exe`, portable, installer) opens the real folders: don't run it on a PC with real data.

- **Editing:** backslashes and regexes get mangled by Bash heredocs / inline Python; some heredocs make the Bash tool fail to
  parse. Use the Edit/Write tools for code with backslashes; for scripted edits write the script to a file first.
- Paths contain Turkish characters (`yıldoş`): Node's `fs.cpSync` crashes on them; PDFium needs `thisProgram: 'pdfium'` in Node.
- **Windows 260-character paths:** `sharp` (libvips) reports "Input file is missing" for paths over 260 characters even though the file
  exists; Node's `fs` is fine. `loadImage` therefore reads the file into a Buffer first. The Belgeler archive keeps full paths
  ≤ `MAX_PATH_LEN` (240): client folder name capped at 48 characters, file names shortened by `fitName` (Explorer copy also fails past 260).
- Hidden-window screenshots can be a stale frame: the self-test invalidates + captures twice. Verify via DOM data in the summary.
- **Dense QR in a low-res image** (e-Arşiv screenshot, ~2.3 px per module + JPEG): zxing fails at 1x and with nearest / bilinear
  upscaling; bicubic (`upscaleSmooth`) works at 1.5x, 2.5x, 3x but not 2x on `Grundig.jpeg`, hence several factors.
- Integrator QR quirks seen: `kdvmatrah(10)` = 0.00 with the VAT filled (H&M/Trendyol), `vergidahil` = net amount while `odenecek`
  = net + VAT (Arçelik). Both corrected in `qr.ts` / `invoiceFromQr`.
- React StrictMode double-registers listeners → module-level "registered" flags (`App.tsx`).
- Clipboard goes through IPC (`copyText`); the sandboxed preload has no clipboard module.
- **Text fields that stop taking input** (Ctrl+K, list search): Electron on Windows loses keyboard focus after a native `confirm()` /
  `alert()`, and focus can stay in a hidden portal `WebContentsView` after the window is re-activated. `focusFix.ts` wraps
  confirm/alert and clicks on a field while `!document.hasFocus()` → IPC `fixFocus` (blur + focus the window); the main window's
  `focus` event gives the keyboard back to the renderer unless a portal is shown (`portalShown()`).
- **Theme:** two light themes, Antrasit (default) and Kobalt; no dark theme. Seeds live in `themes.ts` and are written as `--c-*` on
  `<html>`; every other token in `styles.css` `:root` is derived from them (`color-mix`). Add new colours as derived tokens (or a new seed
  in every theme + the contrast test), never literals. Direction (Alış / Satış) is not colour-coded; `--out` means "Sorulacak" violet.
  The main process only keeps the window background per theme (`arayuz.json`); old light/dark/system values fall back to Antrasit.
  PDF pages and the phone QR box stay white (`--paper`). Font: Bahnschrift (tabular figures) for all UI text.
  Native `<select>`s use Chromium's customizable select (`appearance: base-select`, block at the end of `styles.css`): the list is
  drawn like our dropdown panels. In that mode a select is as wide as the *chosen* option, hence a `min-width` (narrow ones override it).
  Bulk bar (rows selected) = light bar with *Durum ▾* / *Mükellefe ata ▾* (`ClientPickList`) / *Döneme taşı ▾* (`PeriodGrid`, both
  from `ContextBar.tsx`) + copy / delete icons; no native month input.
  **No native pickers or dialogs:** month / date fields use `MonthPicker` / `DatePicker` (`components/pickers.tsx`; the date can be typed
  as gg.aa.yyyy or picked from the calendar), confirmations use `await ask({ title, message, ok, danger })` (`components/dialogs.tsx`,
  rendered by `<DialogHost />` in `App.tsx`; Turkish buttons, Esc = Vazgeç, Enter = the focused confirm button). Never call
  `confirm()` / `alert()` or add `type="date"` / `type="month"` inputs. Dropdown panels open upward when there is no room below.
- The receipt parser was tuned on 4 photos / 22 receipts (22/22) and the 22 `new case` photos (107 receipts + 9 e-Arşiv slips: counts
  right on every photo, 106/107 + 9/9 found) — expect lower accuracy on new layouts; add new samples to the truth files before tuning and
  check both e2e tests (a fix for one photo easily breaks another, e.g. the bank-row VKN rule first hid a neighbour's real VD line).
- Thermal-printed e-Arşiv QRs (BİM) are often unreadable even when cropped (white streaks); the text fallback must stay good.
- OCR first pass sees at most 2000 px; the phone page uploads 2600 px (4000 px when second read is on).
- Git for Windows defaults to `core.autocrlf=true`: runtime-read text files arrive with CRLF on a fresh checkout. Split on `/\r?\n/`;
  `.gitattributes` keeps `resources/ocr/**` byte-exact.
- Phone page never loads = Windows Firewall (a Block rule from a cancelled prompt, or allowed only for *Private* while the Wi-Fi is
  *Public*). Fix: remove Aphos block rules + inbound TCP 47800-47810 from `LocalSubnet`, all profiles.
- **Never write into Documents / Desktop / Pictures.** Windows' Controlled Folder Access (on on the dev PC) and antivirus ransomware
  shields block the unsigned app there (Defender event 1123), and the portable exe's path changes every build so it can't be
  allow-listed. Everything Aphos writes goes to `%USERPROFILE%\Aphos` (`incomingRoot()` in `index.ts`): `Telefondan Gelenler`,
  `Portaldan Gelenler`, `Belgeler` (archive), `Gelen Kutusu` (watched), `Yedekler\Otomatik`, and the save dialogs' defaults `Raporlar` (Excel) / `Yedekler` (JSON backup); `writeGuarded` turns
  EPERM/EACCES into a readable message.
- Smart App Control (Windows 11) can block `npm run dist` (it runs the unsigned installer) and Electron's `dxcompiler.dll`; rerun dist,
  and pass `--disable-gpu` to the screenshot self-test.
- `electron-builder.yml` keeps appId `tr.local.faturaokuyucu` so installs upgrade the old "Fatura Okuyucu" in place.
- **No real VKN/TCKN in the repo (2027-01-01):** tests, comments and docs use invented numbers with valid check digits (`?099001…`,
  `01990010…`). Tests that compare with the real samples translate them with `realValue` / `withRealIds` (`tests/helpers/samples.ts`) from
  the git-ignored `examples/gercek-degerler.json` (`{ "<test value>": "<real value>" }`); without that file the ID checks on the samples
  fail. New samples: add an invented number here and its real value there. Commits before this date still contain real numbers, so keep
  the remote repo private.

## History (versions)

0.1–0.2 invoice PDFs/QR/XML, categories, Excel, receipt OCR · 0.3 rename to Aphos, phone QR fix · 0.3.1 in-app viewer,
resizable drawer · 0.4 clients, per-client status/period, closed months, sidebar tree, bulk actions, processing mode, copy buttons,
hand tool · 0.5 Reports (VAT summary, Ba/Bs, number gaps, checklist, Excel), dark theme, undated ("Tarihsiz") fix ·
0.6 optional second read for hard receipts + per-receipt "Yüksek kalitede yeniden oku" · 0.6.1 OCR dictionary CRLF fix (git autocrlf
broke all receipt reading on a fresh checkout), phone firewall hint · 0.7 client list import from Excel (Mükellefler › Excel'den yükle) ·
0.8 paging/search for thousands of clients (page, sidebar, phone), phone crop editor after the camera, auto-update from GitHub
(`aphos-releases`) · 0.8.1 bulk-action bar button/select text readable in the light theme (self-test step `03a-toplu-secim`) ·
0.9 integrator portal window (saved logins, downloads auto-imported per client), Noter makbuzu document type, upload flow (ask client,
"Son yükleme" view), gallery tray with optional crop on the phone, no time of day / receipt Z no, tests on `examples/` ·
0.9.1 (not published yet) incoming files, reports and backups in `%USERPROFILE%\Aphos` (Controlled Folder Access), e-SMM document
type (embedded XML / QR / text; G.V. stopajı field) · 0.9.2 version bump · 0.9.3: Araç satış sözleşmesi document type from photos
(blue stamp read, first seller only, proxies ignored; 7/7 on the samples) · 0.9.4–0.9.13 (all published; per version: `git log`): SQLite storage (step 1: JSON migration, diff saves,
flush on close, daily automatic backups + restore in *Ayarlar › Otomatik yedek*) · UI rework (left rail + period-based client list, global
period remembered in `localStorage` `aphos.period` (first run: previous month), `Client.pinned`, Dönem panosu start page, context bar,
slimmer Belgeler page, "whose document" drawer header, Ctrl+K palette, list keys) · file archive `Aphos\Belgeler` (1c: copy on import,
fingerprint, auto move/relink, `_Silinenler`), collect old uploads + copy-out (1d: drag rows to Explorer, *Dosyaları kopyala…*),
`Aphos\Gelen Kutusu` watched folder per client (1e) · *Araçlar › Excel dönüştürücü* (İşletme Gider Dönüşümü, İşletme Satışlar Dönüşümü) · Belgeler *Excel ▾*: default report or either
converter template · per-client category rules (cari + keywords) · e-Arşiv as JPG/PNG (QR upscale retry, names/text fallback from OCR),
QR-less marketplace e-Arşiv PDFs (n11 / hepsiburada templates) · browser-like tabs (pages + client pages), portal embedded in the
client tab with a downloads shelf, wide document panel stacks viewer over details · multi-receipt photo segmentation fixes + receipt-style
e-Arşiv slips in photos (BİM / File / Pavo; QR crop retry, text fallback) · Fatura raporu always has KDV 20/10/1/0 columns
(`STANDARD_RATES` in `exportPayload.ts`) · Gider template DBS türü from item keywords · Satış template: real VKN/TCKN → ADI/SOYADI empty ·
reading fixes from the accountant's failed samples (2026-11-24: contract price / buyer labels + stamp bands, crumpled e-Arşiv slips,
receipt fiş no / KDV rounding / TCKN repair / names, Ödeal PDF seller name) ·
0.9.13 (2026-11-28): no TOPLAM row on the *Faturalar* sheet of the Fatura raporu, hidden surprise video (`blerp.tsx`).

## Open items

- **UI rework (Antrasit, 2026-09-27):** spec `design/DESIGN.md` (Google Stitch DESIGN.md format), mockups in
  `design/mockups/` (`index.html`; `a-lab.html` with the settings link in DESIGN.md is the reference). Applied: themes
  (Antrasit default + Kobalt, dark / Sistem removed), dark sidebar with groups, client tabs + picker, compact header, summary
  cards, one-line attention, status dots, direction arrows, totals under the columns, document panel beside the list, bold icons.
  Also applied (2026-09-28): "⋯" month menu (Dönem raporu / Dönemi kapat; *Soruları kopyala* removed on the owner's request), pencil to choose the four
  summary cards (`summaryCards.ts`, `localStorage` `aphos.sumCards`), company names in title case for display only
  (`displayName`; search / copy / export keep the original), Pano / Mükellefler / Raporlar / Ayarlar in the same language
  (compact `PageHeader`, flat `.panel` cards, `.table-flat` lists, attention line; Ayarlar has a sticky section list).
  Kategoriler, Cariler, Araçlar followed (page note under the header, flat lists, Cariler paged). All controls in a row are 32 px
  (block at the end of `styles.css`); İşleme modu header spaced like the panel header.

- **Archive root is fixed** at `%USERPROFILE%\Aphos\Belgeler`. Waiting for the accountant: where his own documents folder is and how he
  names it; if it is outside Documents/Desktop the root could become a setting (needs a "move all files" step).
- **Waiting for the accountant's answers:** which accounting program(s) (Luca, Zirve, Logo, Mikro, ETA…) and their import template
  → journal/voucher export with account-code mapping; how documents arrive (e-mail → IMAP intake?); client count/volume.
- **Integrator connectors:** manual portal window + auto-import done and proven on real Mikrokom and Trendyol accounts (bulk XML ZIPs →
  172 invoices imported for the right clients; use XML/UBL downloads, not PDF/Excel). Automatic fetching only via official web services:
  Trendyol's documented API (developers.trendyolefaturam.com; per-account approval + ≤3 public IPv4 whitelist); ask Mikrokom/Kolaysoft
  support for web-service access and documentation. Waiting for the owner on both.
- **Waiting for the owner:** 10–20 photos of problem receipts in `yıldoş\Kötü Fişler` → rerun the benchmark, extend the truth file;
  feedback on the invoice (app 1) side.
- **Belgeler Excel templates:** BELGE TÜRÜ codes for fiş, noter makbuzu, e-SMM, araç satış sözleşmesi are unknown (left empty, warned);
  EAFAT for e-Arşiv purchases is taken from the sales sample. Ask the accountant for the program's code list.
- **Excel converter:** two fixed conversions so far (samples in `examples/excel template/<converter name>/`: raw August list + July
  target, so different data). Later: user-defined template-to-template mappings. Open: tevkifat columns (only warned, left empty), whether the
  accountant wants 61/71 suggested per seller (he chose to leave them empty for now); whether the converter should also guess the DBS gider
  türü (the integrator list has no item lines; only seller names / the *Açıklama* note).
- **Customizable Pano (idea, parked 2026-09-28):** the owner wants Pano turned into a user-built dashboard later. Mockup
  `design/mockups/pano.html` (fake data): 4-column grid, widgets S/M/L/Tam wide, *Düzenle* mode (drag, width, ⚙ settings, ✕, *Widget ekle*
  gallery), several dashboards (Günlük / Ay sonu). Widgets: sayı kartı + Dönem durumu + Dikkat (today's Pano content, nothing lost),
  Belgesi gelmeyenler, Açık sorular, Kapanış tablosu, Ba/Bs izleme, Son yüklemeler, Favori mükellefler, Kısayollar, Yükleme alanı,
  Notlar, Yapılacaklar, Vergi takvimi (editable preset, caveat), KDV/tevkifat hesaplayıcı, Sistem durumu. Layout, notes and to-dos go in
  the DB (backups), not localStorage. Undecided: which widgets first, one or several dashboards, client-linked notes shown in client tabs.
- Ideas not started: e-Fatura registered-user list check, TCMB exchange rates for foreign-currency invoices, text selection in the
  PDF viewer, per-field confidence highlighting in the receipt editor, blur/glare check on the phone page, POS slip as fallback for
  receipt total/date, remembering shop name/rate by VKN, configurable copy format (now `1234,56` / `10.07.2026`).
