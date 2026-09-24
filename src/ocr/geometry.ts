// OCR için geometri yardımcıları (OpenCV'nin minAreaRect / convexHull karşılıkları).

export type Pt = [number, number]

function cross(o: Pt, a: Pt, b: Pt): number {
  return (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0])
}

/** Andrew monotone chain dışbükey zarf (saat yönünün tersi). */
export function convexHull(points: Pt[]): Pt[] {
  if (points.length < 3) return points.slice()
  const p = points.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1])
  const lower: Pt[] = []
  for (const pt of p) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], pt) <= 0) lower.pop()
    lower.push(pt)
  }
  const upper: Pt[] = []
  for (let i = p.length - 1; i >= 0; i--) {
    const pt = p[i]
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], pt) <= 0) upper.pop()
    upper.push(pt)
  }
  upper.pop()
  lower.pop()
  return lower.concat(upper)
}

export interface RotatedRect {
  /** Köşe noktaları (sırası belirsiz; orderClockwise ile sıralanır). */
  points: Pt[]
  width: number
  height: number
}

/** En küçük alanlı döndürülmüş dikdörtgen (dönen kumpas). */
export function minAreaRect(points: Pt[]): RotatedRect {
  const hull = convexHull(points)
  if (hull.length === 0) return { points: [], width: 0, height: 0 }
  if (hull.length === 1) return { points: [hull[0], hull[0], hull[0], hull[0]], width: 0, height: 0 }
  if (hull.length === 2) {
    const [a, b] = hull
    return { points: [a, b, b, a], width: Math.hypot(b[0] - a[0], b[1] - a[1]), height: 0 }
  }
  let best: RotatedRect | undefined
  let bestArea = Infinity
  for (let i = 0; i < hull.length; i++) {
    const a = hull[i]
    const b = hull[(i + 1) % hull.length]
    const len = Math.hypot(b[0] - a[0], b[1] - a[1])
    if (len === 0) continue
    const ux = (b[0] - a[0]) / len
    const uy = (b[1] - a[1]) / len
    // Kenar yönü (u) ve dik yön (v) üzerinde izdüşümler
    let minU = Infinity
    let maxU = -Infinity
    let minV = Infinity
    let maxV = -Infinity
    for (const p of hull) {
      const du = (p[0] - a[0]) * ux + (p[1] - a[1]) * uy
      const dv = -(p[0] - a[0]) * uy + (p[1] - a[1]) * ux
      if (du < minU) minU = du
      if (du > maxU) maxU = du
      if (dv < minV) minV = dv
      if (dv > maxV) maxV = dv
    }
    const w = maxU - minU
    const h = maxV - minV
    const area = w * h
    if (area < bestArea) {
      bestArea = area
      const corner = (u: number, v: number): Pt => [a[0] + u * ux - v * uy, a[1] + u * uy + v * ux]
      best = { points: [corner(minU, minV), corner(maxU, minV), corner(maxU, maxV), corner(minU, maxV)], width: w, height: h }
    }
  }
  return best!
}

/** Dikdörtgeni her yönde d kadar büyütür (yuvarlak köşeli ofsetin minAreaRect'i ile aynı sonuç). */
export function expandRect(r: RotatedRect, d: number): RotatedRect {
  const [p0, p1, , p3] = r.points
  const ux = r.width ? (p1[0] - p0[0]) / r.width : 1
  const uy = r.width ? (p1[1] - p0[1]) / r.width : 0
  const vx = r.height ? (p3[0] - p0[0]) / r.height : -uy
  const vy = r.height ? (p3[1] - p0[1]) / r.height : ux
  const o: Pt = [p0[0] - d * ux - d * vx, p0[1] - d * uy - d * vy]
  const W = r.width + 2 * d
  const H = r.height + 2 * d
  return {
    points: [o, [o[0] + W * ux, o[1] + W * uy], [o[0] + W * ux + H * vx, o[1] + W * uy + H * vy], [o[0] + H * vx, o[1] + H * vy]],
    width: W,
    height: H,
  }
}

/** Sol-üst, sağ-üst, sağ-alt, sol-alt sırası (PaddleOCR order_points_clockwise). */
export function orderClockwise(pts: Pt[]): Pt[] {
  const xs = pts.slice().sort((a, b) => a[0] - b[0])
  const left = xs.slice(0, 2).sort((a, b) => a[1] - b[1])
  const right = xs.slice(2).sort((a, b) => a[1] - b[1])
  return [left[0], right[0], right[1], left[1]]
}

/** Dışbükey dörtgenin içindeki olasılık haritası ortalaması (DB "fast" skor). */
export function meanInQuad(map: Float32Array, mapW: number, mapH: number, quad: Pt[]): number {
  const xs = quad.map((p) => p[0])
  const ys = quad.map((p) => p[1])
  const x0 = Math.max(0, Math.floor(Math.min(...xs)))
  const x1 = Math.min(mapW - 1, Math.ceil(Math.max(...xs)))
  const y0 = Math.max(0, Math.floor(Math.min(...ys)))
  const y1 = Math.min(mapH - 1, Math.ceil(Math.max(...ys)))
  // Dörtgenin yönü (saat yönü / tersi) fark etmeksizin içte kalma testi
  const sign = Math.sign(cross(quad[0], quad[1], quad[2])) || 1
  let sum = 0
  let n = 0
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      let inside = true
      for (let i = 0; i < 4 && inside; i++) {
        const a = quad[i]
        const b = quad[(i + 1) % 4]
        if (sign * cross(a, b, [x, y]) < -0.5) inside = false
      }
      if (inside) {
        sum += map[y * mapW + x]
        n++
      }
    }
  }
  return n ? sum / n : 0
}

export function dist(a: Pt, b: Pt): number {
  return Math.hypot(a[0] - b[0], a[1] - b[1])
}
