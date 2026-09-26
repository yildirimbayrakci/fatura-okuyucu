// Satırlar Gezgin'e sürüklenirken pencerenin "bırak = içe aktar" davranışı devre dışı kalır (dosyalar yanlışlıkla geri yüklenmesin).
// Sürükleme ana süreçte başladığı için bitişi renderer'a bildirilmez: bir bırakma, tıklama ya da 60 sn sonra kendiliğinden biter.

let until = 0

export const dragOut = {
  start() {
    until = Date.now() + 60_000
  },
  end() {
    until = 0
  },
  get active(): boolean {
    return Date.now() < until
  },
}
