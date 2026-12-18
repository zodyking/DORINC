/**
 * The login message hero has one size. The card frame uses the same ratio, so an
 * image that meets this spec fills the frame edge to edge with nothing cut off.
 */
export const ANNOUNCEMENT_HERO_WIDTH = 1640
export const ANNOUNCEMENT_HERO_HEIGHT = 640
export const ANNOUNCEMENT_HERO_RATIO = ANNOUNCEMENT_HERO_WIDTH / ANNOUNCEMENT_HERO_HEIGHT

/** Half the full size: still sharp at the 820px desktop card on a 1x screen. */
export const ANNOUNCEMENT_HERO_MIN_WIDTH = 820

/** Rounding slack so 1640x641 or a 2x export still counts as the right shape. */
export const ANNOUNCEMENT_HERO_RATIO_TOLERANCE = 0.01

export const ANNOUNCEMENT_HERO_SIZE_LABEL = `${ANNOUNCEMENT_HERO_WIDTH} × ${ANNOUNCEMENT_HERO_HEIGHT} px`

export function heroRatioMatches(width: number, height: number): boolean {
  if (!(width > 0) || !(height > 0)) return false
  const ratio = width / height
  return Math.abs(ratio - ANNOUNCEMENT_HERO_RATIO) / ANNOUNCEMENT_HERO_RATIO <= ANNOUNCEMENT_HERO_RATIO_TOLERANCE
}

/** Null when the image can be used as the hero as is. */
export function heroSizeProblem(width: number, height: number): string | null {
  if (!(width > 0) || !(height > 0)) return 'The hero image could not be read.'
  if (!heroRatioMatches(width, height)) {
    return `The hero image is ${Math.round(width)} × ${Math.round(height)} px. It has to be ${ANNOUNCEMENT_HERO_SIZE_LABEL}, or the same shape.`
  }
  if (width < ANNOUNCEMENT_HERO_MIN_WIDTH) {
    return `The hero image is ${Math.round(width)} px wide. It has to be at least ${ANNOUNCEMENT_HERO_MIN_WIDTH} px wide; ${ANNOUNCEMENT_HERO_SIZE_LABEL} is best.`
  }
  return null
}

export interface HeroPlacement {
  /** Drawn image size in frame pixels. */
  width: number
  height: number
  /** Top-left corner in frame pixels. */
  x: number
  y: number
  /** Pan after clamping, in frame pixels from center. */
  panX: number
  panY: number
}

/**
 * Where a source image lands in the hero frame.
 * zoom 1 shows the whole image (background fills the rest); `heroFillZoom` covers the frame.
 */
export function placeHeroImage(input: {
  sourceWidth: number
  sourceHeight: number
  zoom: number
  panX: number
  panY: number
}): HeroPlacement {
  const fit = Math.min(
    ANNOUNCEMENT_HERO_WIDTH / input.sourceWidth,
    ANNOUNCEMENT_HERO_HEIGHT / input.sourceHeight,
  )
  const scale = fit * Math.max(1, input.zoom)
  const width = input.sourceWidth * scale
  const height = input.sourceHeight * scale
  const maxPanX = Math.max(0, (width - ANNOUNCEMENT_HERO_WIDTH) / 2)
  const maxPanY = Math.max(0, (height - ANNOUNCEMENT_HERO_HEIGHT) / 2)
  const panX = Math.min(maxPanX, Math.max(-maxPanX, input.panX))
  const panY = Math.min(maxPanY, Math.max(-maxPanY, input.panY))
  return {
    width,
    height,
    x: (ANNOUNCEMENT_HERO_WIDTH - width) / 2 + panX,
    y: (ANNOUNCEMENT_HERO_HEIGHT - height) / 2 + panY,
    panX,
    panY,
  }
}

/** The zoom at which the image just covers the whole frame. */
export function heroFillZoom(sourceWidth: number, sourceHeight: number): number {
  const fit = Math.min(ANNOUNCEMENT_HERO_WIDTH / sourceWidth, ANNOUNCEMENT_HERO_HEIGHT / sourceHeight)
  const fill = Math.max(ANNOUNCEMENT_HERO_WIDTH / sourceWidth, ANNOUNCEMENT_HERO_HEIGHT / sourceHeight)
  return fill / fit
}
