import { encode } from 'uqr'

/** Bytes that fit in the largest QR code (version 40, lowest error correction). */
export const maxQrBytes = 2953
/** Beyond version 25 the squares get so small that many phone cameras struggle. */
export const reliableQrBytes = 1273
/** Scanners need this many blank squares on every side. */
export const quietZone = 4

export type QrCode = {
  /** Squares per side, including the quiet zone. */
  size: number
  /** SVG path of the dark squares, one unit each. */
  path: string
  dense: boolean
}

/** Draws a link as a QR code, or returns null when the link does not fit. */
export function linkQrCode(link: string): QrCode | null {
  const bytes = new TextEncoder().encode(link).length
  if (bytes > maxQrBytes) return null
  const { data, size } = encode(link, { ecc: 'L', border: quietZone })
  let path = ''
  data.forEach((row, y) => {
    for (let x = 0; x < size; x++) {
      if (!row[x]) continue
      const start = x
      while (row[x + 1]) x++
      path += `M${start} ${y}h${x - start + 1}v1H${start}z`
    }
  })
  return { size, path, dense: bytes > reliableQrBytes }
}

/** Renders whole pixels per square, so the edges stay sharp when the image is scaled. */
export async function qrCodePng({ size, path }: Pick<QrCode, 'size' | 'path'>) {
  const scale = Math.ceil(1024 / size)
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = size * scale
  const context = canvas.getContext('2d')
  if (!context) throw new Error('Canvas unavailable')
  context.fillStyle = '#fff'
  context.fillRect(0, 0, canvas.width, canvas.height)
  context.scale(scale, scale)
  context.fillStyle = '#000'
  context.fill(new Path2D(path))
  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((blob) => blob ? resolve(blob) : reject(new Error('PNG encoding failed')), 'image/png')
  })
}

/** Whether a link only opens on the computer that made it, so a phone cannot follow it. */
export function isLocalLink(link: string) {
  const { hostname } = new URL(link)
  return hostname === 'localhost' || hostname.endsWith('.localhost') || hostname === '[::1]' || /^127(?:\.\d{1,3}){3}$/.test(hostname)
}
