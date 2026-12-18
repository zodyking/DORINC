import {
  ANNOUNCEMENT_HERO_HEIGHT,
  ANNOUNCEMENT_HERO_WIDTH,
  heroFillZoom,
  placeHeroImage,
} from '#shared/announcement-hero'

export interface HeroSource {
  image: HTMLImageElement
  width: number
  height: number
  /** Object URL to release when the source is no longer shown. */
  url: string
}

export interface HeroView {
  zoom: number
  panX: number
  panY: number
}

/** Decode an image file in the browser. Rejects for types the browser cannot read (HEIC in most). */
export function loadHeroSource(file: Blob): Promise<HeroSource> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file)
    const image = new Image()
    image.onload = () => {
      if (!image.naturalWidth || !image.naturalHeight) {
        URL.revokeObjectURL(url)
        reject(new Error('unreadable'))
        return
      }
      resolve({ image, width: image.naturalWidth, height: image.naturalHeight, url })
    }
    image.onerror = () => {
      URL.revokeObjectURL(url)
      reject(new Error('unreadable'))
    }
    image.src = url
  })
}

/**
 * Paint the hero frame. The preview canvas and the exported file both come
 * from this, so what the author lines up is exactly what staff see.
 * When the image does not cover the frame, the rest is a soft blur of the image.
 */
export function drawHeroFrame(
  canvas: HTMLCanvasElement,
  source: HeroSource,
  view: HeroView,
): void {
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  const k = canvas.width / ANNOUNCEMENT_HERO_WIDTH
  const placed = placeHeroImage({
    sourceWidth: source.width,
    sourceHeight: source.height,
    zoom: view.zoom,
    panX: view.panX,
    panY: view.panY,
  })

  ctx.fillStyle = '#e2e8f0'
  ctx.fillRect(0, 0, canvas.width, canvas.height)

  const covers = view.zoom >= heroFillZoom(source.width, source.height) - 0.0005
  if (!covers) {
    // A tiny cover-cropped copy stretched back up is a cheap, even blur that
    // works where canvas filters do not.
    const tiny = document.createElement('canvas')
    tiny.width = 24
    tiny.height = Math.round(24 * (ANNOUNCEMENT_HERO_HEIGHT / ANNOUNCEMENT_HERO_WIDTH))
    const tinyCtx = tiny.getContext('2d')
    if (tinyCtx) {
      const cover = Math.max(tiny.width / source.width, tiny.height / source.height)
      const w = source.width * cover
      const h = source.height * cover
      tinyCtx.drawImage(source.image, (tiny.width - w) / 2, (tiny.height - h) / 2, w, h)
      ctx.imageSmoothingEnabled = true
      ctx.imageSmoothingQuality = 'high'
      ctx.drawImage(tiny, 0, 0, canvas.width, canvas.height)
      ctx.fillStyle = 'rgba(255, 255, 255, 0.22)'
      ctx.fillRect(0, 0, canvas.width, canvas.height)
    }
  }

  ctx.imageSmoothingEnabled = true
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(source.image, placed.x * k, placed.y * k, placed.width * k, placed.height * k)
}

/** Render the hero at its required size and return it as an uploadable file. */
export async function exportHeroFile(source: HeroSource, view: HeroView): Promise<File> {
  const canvas = document.createElement('canvas')
  canvas.width = ANNOUNCEMENT_HERO_WIDTH
  canvas.height = ANNOUNCEMENT_HERO_HEIGHT
  drawHeroFrame(canvas, source, view)

  const toBlob = (type: string, quality: number) => new Promise<Blob | null>((resolve) => {
    canvas.toBlob(resolve, type, quality)
  })
  // Browsers that cannot encode WebP hand back a PNG; use JPEG there instead.
  let blob = await toBlob('image/webp', 0.9)
  if (!blob || blob.type !== 'image/webp') blob = await toBlob('image/jpeg', 0.9)
  if (!blob) throw new Error('The image could not be prepared.')
  const ext = blob.type === 'image/webp' ? 'webp' : 'jpg'
  return new File([blob], `hero-${ANNOUNCEMENT_HERO_WIDTH}x${ANNOUNCEMENT_HERO_HEIGHT}.${ext}`, { type: blob.type })
}
