import { describe, expect, it } from 'vitest'
import {
  ANNOUNCEMENT_HERO_HEIGHT,
  ANNOUNCEMENT_HERO_WIDTH,
  heroFillZoom,
  heroRatioMatches,
  heroSizeProblem,
  placeHeroImage,
} from '../../shared/announcement-hero'

describe('login message hero size', () => {
  it('is 1640 × 640', () => {
    expect([ANNOUNCEMENT_HERO_WIDTH, ANNOUNCEMENT_HERO_HEIGHT]).toEqual([1640, 640])
  })

  it('accepts the exact size and the same shape at other scales', () => {
    expect(heroSizeProblem(1640, 640)).toBeNull()
    expect(heroSizeProblem(3280, 1280)).toBeNull()
    expect(heroSizeProblem(820, 320)).toBeNull()
    expect(heroSizeProblem(1640, 641)).toBeNull()
  })

  it('refuses another shape and says what size is needed', () => {
    for (const [width, height] of [[1200, 1200], [1920, 1080], [1600, 400], [640, 1640]] as const) {
      expect(heroRatioMatches(width, height)).toBe(false)
      expect(heroSizeProblem(width, height)).toContain('1640 × 640 px')
    }
  })

  it('refuses an image that is the right shape but too small', () => {
    expect(heroSizeProblem(410, 160)).toContain('at least 820 px wide')
  })

  it('refuses an image it cannot measure', () => {
    expect(heroSizeProblem(0, 0)).toBe('The hero image could not be read.')
    expect(heroSizeProblem(Number.NaN, 640)).toBe('The hero image could not be read.')
  })
})

describe('placeHeroImage', () => {
  it('shows the whole image at zoom 1', () => {
    const placed = placeHeroImage({ sourceWidth: 1200, sourceHeight: 1200, zoom: 1, panX: 300, panY: 300 })
    expect(placed.height).toBeCloseTo(640)
    expect(placed.width).toBeCloseTo(640)
    expect(placed.x).toBeCloseTo(500)
    expect(placed.y).toBeCloseTo(0)
    // Nothing to pan when the image does not reach past the frame.
    expect(placed.panX).toBe(0)
    expect(placed.panY).toBe(0)
  })

  it('covers the frame at the fill zoom and never pans past an edge', () => {
    const zoom = heroFillZoom(1200, 1200)
    const placed = placeHeroImage({ sourceWidth: 1200, sourceHeight: 1200, zoom, panX: 0, panY: 9999 })
    expect(placed.width).toBeCloseTo(1640)
    expect(placed.height).toBeCloseTo(1640)
    expect(placed.x).toBeCloseTo(0)
    expect(placed.y).toBeCloseTo(0)
    const other = placeHeroImage({ sourceWidth: 1200, sourceHeight: 1200, zoom, panX: 0, panY: -9999 })
    expect(other.y + other.height).toBeCloseTo(640)
  })

  it('needs no zoom for an image that is already the right shape', () => {
    expect(heroFillZoom(1640, 640)).toBeCloseTo(1)
    const placed = placeHeroImage({ sourceWidth: 3280, sourceHeight: 1280, zoom: 1, panX: 0, panY: 0 })
    expect([placed.x, placed.y, placed.width, placed.height].map(Math.round)).toEqual([0, 0, 1640, 640])
  })
})
