// Karekod SVG yardımcıları (bağımlılıksız; testlerde de kullanılır).

/**
 * zxing'in SVG'si sabit width/height taşır ve viewBox içermez; CSS ile küçültülünce ölçeklenmek yerine
 * kırpılır (karekodun sağ/alt köşeleri görünmez, okunamaz). viewBox ekleyip sabit boyutu kaldırıyoruz.
 */
export function scalableSvg(svg: string): string {
  const w = /<svg[^>]*\swidth="(\d+(?:\.\d+)?)"/.exec(svg)?.[1] ?? '100'
  const h = /<svg[^>]*\sheight="(\d+(?:\.\d+)?)"/.exec(svg)?.[1] ?? w
  return svg
    .replace(/<\?xml[^>]*\?>/, '')
    .replace(/<!DOCTYPE[^>]*>/, '')
    .replace(/<svg\b([^>]*)>/, (_m, attrs: string) => {
      const rest = attrs.replace(/\s(width|height|viewBox|preserveAspectRatio|shape-rendering)="[^"]*"/g, '')
      return `<svg${rest} viewBox="0 0 ${w} ${h}" preserveAspectRatio="xMidYMid meet" shape-rendering="crispEdges">`
    })
    .trim()
}
