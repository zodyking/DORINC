import { createCanvas } from '@napi-rs/canvas'

class NodeCanvasFactory {
  create(width: number, height: number) {
    const canvas = createCanvas(Math.max(1, Math.ceil(width)), Math.max(1, Math.ceil(height)))
    const context = canvas.getContext('2d')
    return { canvas, context }
  }

  reset(canvasAndContext: { canvas: ReturnType<typeof createCanvas> }, width: number, height: number) {
    canvasAndContext.canvas.width = Math.max(1, Math.ceil(width))
    canvasAndContext.canvas.height = Math.max(1, Math.ceil(height))
  }

  destroy(canvasAndContext: { canvas: ReturnType<typeof createCanvas> | null, context: unknown }) {
    if (canvasAndContext.canvas) {
      canvasAndContext.canvas.width = 0
      canvasAndContext.canvas.height = 0
    }
    canvasAndContext.canvas = null
    canvasAndContext.context = null
  }
}

/** First pages of a check PDF as PNG data URLs. Images pass through unchanged. */
export async function checkImageDataUrls(mimeType: string, bytes: Buffer, pages = 2): Promise<string[]> {
  const mime = mimeType.toLowerCase()
  if (mime.startsWith('image/')) {
    return [`data:${mime};base64,${bytes.toString('base64')}`]
  }
  if (mime !== 'application/pdf') return []

  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs')
  const canvasFactory = new NodeCanvasFactory()
  const doc = await pdfjs.getDocument({
    data: new Uint8Array(bytes),
    disableWorker: true,
    isEvalSupported: false,
    canvasFactory,
  } as Parameters<typeof pdfjs.getDocument>[0]).promise

  const urls: string[] = []
  const count = Math.min(doc.numPages, pages)
  for (let pageNumber = 1; pageNumber <= count; pageNumber++) {
    const page = await doc.getPage(pageNumber)
    const viewport = page.getViewport({ scale: 1.5 })
    const canvasAndContext = canvasFactory.create(viewport.width, viewport.height)
    await page.render({
      canvasContext: canvasAndContext.context,
      viewport,
      canvasFactory,
    } as Parameters<typeof page.render>[0]).promise
    const png = canvasAndContext.canvas.toBuffer('image/png')
    urls.push(`data:image/png;base64,${png.toString('base64')}`)
    page.cleanup()
  }
  await doc.destroy()
  return urls
}
