// Ortak veri modeli. Renderer, main ve testler bu tipleri paylaşır.

export type Direction = 'in' | 'out' | 'unknown'
/** qr/text/xml: e-Fatura/e-Arşiv; photo: fotoğraftan OCR ile okunmuş yazar kasa fişi ya da araç satış sözleşmesi. */
export type SourceKind = 'qr' | 'text' | 'xml' | 'photo'

/** Fotoğraftaki bölge (özgün fotoğraf pikselleri). */
export interface PhotoRegion {
  x: number
  y: number
  w: number
  h: number
}

/** Yazar kasa (ÖKC) fişine özgü bilgiler. Z no ve saat gösterilmez (Z no yalnız kayıt anahtarında). */
export interface ReceiptInfo {
  ekuNo?: string
  fisNo?: string
  deviceSerial?: string
  taxOffice?: string
  payment?: string
  /** Fişte geçen diğer kimlik numaraları (ör. hem TCKN hem VKN yazıyorsa). */
  otherIds?: string[]
  /** OCR kontrollerinden geçme oranı (0..1). */
  confidence: number
  /** Kullanıcı alanları kontrol edip onayladı. */
  reviewed?: boolean
  /** Fotoğraftaki ham satırlar (kontrol için). */
  rows?: string[]
}
/** Fotoğraftan okunan araç satış sözleşmesine özgü bilgiler (belge no = damgadaki 5 haneli numara, Invoice.no). */
export interface VehicleInfo {
  plate?: string
  /** OCR kontrollerinden geçme oranı (0..1). */
  confidence: number
  /** Kullanıcı alanları kontrol edip onayladı. */
  reviewed?: boolean
  /** Fotoğraftaki ham satırlar (kontrol için). */
  rows?: string[]
}

export type IssueLevel = 'info' | 'warn'

export interface Issue {
  level: IssueLevel
  msg: string
}

/** Tek bir KDV oranına ait matrah ve vergi. */
export interface VatLine {
  rate: number
  base: number
  amount: number
  /** Matrah belgeden okunmadı, vergi tutarından hesaplandı. */
  derived?: boolean
}

export interface InvoiceLine {
  name: string
  quantity?: number
  unit?: string
  unitPrice?: number
  amount?: number
  vatRate?: number
  vatAmount?: number
}

export interface Party {
  id: string
  name?: string
}

export interface InvoiceSource {
  kind: SourceKind
  file: string
  fileName: string
  /** PDF içinde faturanın bulunduğu sayfalar (1'den başlar). */
  pages?: number[]
  /** ZIP içinden geldiyse arşivdeki yol. */
  entry?: string
  /** Fotoğraftan okunduysa fişin fotoğraftaki yeri. */
  region?: PhotoRegion
  importedAt: string
  /** Dosyanın Aphos'un Belgeler klasöründeki kopyası (varsa file bu kopyayı gösterir). */
  stored?: StoredFile
}

/** Belgeler klasöründeki dosya: yer, parmak izi, diğer mükellef klasörlerindeki bağlantılar. */
export interface StoredFile {
  /** Belgeler klasörüne göre yol ("/" ile) */
  rel: string
  /** İçeriğin SHA-256 özeti (taşınan / yeniden adlandırılan dosyayı bulmak için) */
  sha256: string
  size: number
  /** Belge başka mükellefin klasöründe de görünsün diye sabit bağlantılar (göreli) */
  links?: string[]
  /** İçe aktarıldığı ilk yer (ZIP içindeyse "arşiv.zip › giriş") */
  original?: string
}

export interface Invoice {
  /** Tekil anahtar: ETTN (küçük harf) ya da satıcıId|faturaNo. */
  key: string
  ettn?: string
  no: string
  /** YYYY-MM-DD (saat tutulmaz) */
  date: string
  scenario?: string
  type?: string
  currency: string
  seller: Party
  buyer: Party
  /** Mal/hizmet toplam tutarı (LineExtensionAmount / "malhizmettoplam"). */
  lineTotal: number
  discountTotal?: number
  vat: VatLine[]
  /** Vergiler dahil toplam. */
  taxInclusive: number
  /** Ödenecek tutar. */
  payable: number
  /** Tevkif edilen KDV. */
  withholding?: number
  /** Gelir/kurumlar vergisi stopajı (e-SMM'de "G.V. Stopaj"); ödenecek tutardan düşülür, KDV ile ilgisi yoktur. */
  incomeTaxWithholding?: number
  /** KDV dışındaki vergi/fonlar (ör. elektrik tüketim vergisi). */
  otherTaxes?: number
  /** Ödenecek tutardaki küsurat yuvarlaması. */
  rounding?: number
  lines?: InvoiceLine[]
  /** Kalem açıklamaları (anahtar kelime eşleştirmesi için). */
  itemsText?: string
  source: InvoiceSource
  qrRaw?: string
  issues: Issue[]
  /** Kullanıcının elle seçtiği kategori. */
  categoryId?: string | null
  note?: string
  /** Yazar kasa fişi ise fişe özgü bilgiler. */
  receipt?: ReceiptInfo
  /** Araç satış sözleşmesi ise sözleşmeye özgü bilgiler. */
  vehicle?: VehicleInfo
  /**
   * Kullanıcının / içe aktarmanın seçtiği mükellef. Fişlerde alıcı yazmadığı için asıl atama budur;
   * faturalarda yalnızca VKN/TCKN hiçbir mükellefle eşleşmezse kullanılır.
   */
  clientId?: string
  /** Mükellef bazında iş durumu (mükellef id -> iş). "_" anahtarı henüz atanmamış belge içindir. */
  work?: Record<string, ClientWork>
}

/** Belgenin iş akışındaki yeri (mükellef bazında). */
export type DocStatus = 'new' | 'checked' | 'ask' | 'done' | 'excluded'

/** Bir belgenin bir mükellef açısından işlenmesi. */
export interface ClientWork {
  status?: DocStatus
  /** Kayıt dönemi (YYYY-MM). Boşsa belge tarihinin ayı. */
  period?: string
  /** Mükellefe sorulacak konu ("Sorulacak" durumunda). */
  question?: string
  /** Bu mükellef için elle seçilen kategori (null: kategorisiz). */
  categoryId?: string | null
  /** Durumun son değiştiği an (ISO). */
  statusAt?: string
}

/** Mali müşavirin mükellefi (müşterisi). */
export interface Client {
  id: string
  name: string
  /** VKN ve/veya TCKN; şahıs işletmelerinde ikisi birden olabilir. */
  taxIds: string[]
  note?: string
  /** Kapatılmış (beyan edilmiş) dönemler: YYYY-MM -> kapatılma anı (ISO). */
  closed?: Record<string, string>
  /** Mükellefin entegratör portalı hesapları (şifreler burada değil, şifreli ayrı dosyada). */
  portals?: PortalAccount[]
  /** Kenar çubuğunda en üstte (sabitlenmiş). */
  pinned?: boolean
  /** Bu mükellefe özel kategori kuralları; genel kurallardan önce uygulanır. */
  categoryRules?: ClientCategoryRules
}

/**
 * Mükellefe özel kategori kuralları. Kategoriler ortaktır; yalnız hangi belgenin hangi kategoriye düşeceği mükellefe göre değişir.
 * Öncelik: elle seçim > mükellefin cari kuralı > mükellefin anahtar kelimesi > genel cari varsayılanı > genel anahtar kelime.
 */
export interface ClientCategoryRules {
  /** Cari VKN/TCKN -> kategori id */
  parties?: Record<string, string>
  /** Kategori id -> bu mükellefte o kategoriye götüren anahtar kelimeler */
  keywords?: Record<string, string[]>
}

/** kolaysoft: Kolaysoft altyapılı portallar (Mikrokom, Kolaysoft, İsteksoft, SmartDönüşüm, Uni-dox…). */
export type PortalKind = 'kolaysoft' | 'trendyol' | 'other'

export interface PortalAccount {
  id: string
  kind: PortalKind
  /** Giriş sayfasının adresi */
  url: string
  username?: string
}

export interface PartyInfo {
  /** Kullanıcının düzelttiği/onayladığı unvan. */
  name?: string
  /** Bu cariden gelen/giden faturalar için varsayılan kategori (tüm mükellefler; mükellefin cari kuralı önce gelir). */
  categoryId?: string | null
}

export type CategoryDirection = 'in' | 'out' | 'both'

export interface Category {
  id: string
  name: string
  color: string
  direction: CategoryDirection
  keywords: string[]
}

export interface Settings {
  clients: Client[]
  parties: Record<string, PartyInfo>
  /** Ba/Bs bildirim sınırı (TL, KDV hariç). Boşsa varsayılan. */
  babsLimit?: number
  /** Fiş okuma: fast (tek okuma), suspicious (kontrolü geçmeyen fişleri yeniden oku), all (her fişi yeniden oku). */
  receiptOcr?: 'fast' | 'suspicious' | 'all'
  /** Güncelleme denetimi: boşsa açılışta, 'manual' ise yalnız Ayarlar'daki düğmeyle. */
  updateCheck?: 'manual'
  /** Belgeler klasörü: off = dosyalar olduğu yerde kalır; since = bu andan sonra yüklenenler kendiliğinden toplanır. */
  archive?: { off?: true; since?: string }
  /** Gelen kutusu klasörü izlensin mi (boşsa evet) */
  inbox?: 'off'
}

export interface Db {
  version: 1
  invoices: Invoice[]
  categories: Category[]
  settings: Settings
}
