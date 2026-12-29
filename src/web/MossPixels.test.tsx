import { render } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import {
  MOSS_LOOP_SECONDS,
  MOSS_PALETTE,
  MossPixels,
  colorBucketForValue,
  computeHeroEnvelope,
  sampleMossField,
  sdRoundedBox,
  type HeroLayout,
} from './MossPixels.tsx'

function mockCanvasContext() {
  const ctx = {
    setTransform: vi.fn(),
    clearRect: vi.fn(),
    beginPath: vi.fn(),
    moveTo: vi.fn(),
    arc: vi.fn(),
    fill: vi.fn(),
    fillStyle: '',
  }
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(ctx as unknown as CanvasRenderingContext2D)
  return ctx
}

function mockContainerSize(width: number, height: number) {
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(width)
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(height)
}

describe('MossPixels math', () => {
  it('samples a bounded, seamlessly periodic contour field that moves over time', () => {
    const anchorX = 500
    const anchorY = 400
    let maxVal = 0
    let minVal = 1
    let diffSum = 0

    for (let y = 120; y <= 680; y += 28) {
      for (let x = 140; x <= 860; x += 28) {
        const atStart = sampleMossField(x, y, anchorX, anchorY, 0)
        const atQuarter = sampleMossField(x, y, anchorX, anchorY, Math.PI * 0.5)
        const atLoopEnd = sampleMossField(x, y, anchorX, anchorY, Math.PI * 2)

        expect(atStart).toBeGreaterThanOrEqual(0)
        expect(atStart).toBeLessThanOrEqual(1)
        expect(atLoopEnd).toBeCloseTo(atStart, 10)

        maxVal = Math.max(maxVal, atStart, atQuarter)
        minVal = Math.min(minVal, atStart, atQuarter)
        diffSum += Math.abs(atQuarter - atStart)
      }
    }

    // Spans open dark valleys up to gold hotspot crests and visibly moves across phases.
    expect(minVal).toBeLessThan(0.05)
    expect(maxVal).toBeGreaterThan(0.9)
    expect(diffSum).toBeGreaterThan(20)
    expect(MOSS_LOOP_SECONDS).toBeGreaterThan(0)
  })

  it('maps low values below the floor to -1 and crest peaks to warm gold buckets', () => {
    expect(colorBucketForValue(0)).toBe(-1)
    expect(colorBucketForValue(0.05)).toBe(-1)
    expect(colorBucketForValue(0.1)).toBe(0)
    expect(colorBucketForValue(0.82)).toBe(5)
    expect(MOSS_PALETTE[5]).toBe('#A3E35F')
    expect(colorBucketForValue(0.92)).toBe(6)
    expect(MOSS_PALETTE[6]).toBe('#F2D366')
    expect(colorBucketForValue(0.98)).toBe(MOSS_PALETTE.length - 1)
  })

  it('covers the entire space edge-to-edge while skipping dots inside the opaque composer', () => {
    const layout: HeroLayout = {
      welcome: { cx: 500, cy: 320, hw: 130, hh: 30 },
      composer: { cx: 500, cy: 460, hw: 340, hh: 56, radius: 22 },
      anchorX: 500,
      anchorY: 390,
    }

    // Opaque composer interior is skipped for rendering efficiency.
    expect(computeHeroEnvelope(500, 460, 1000, 780, layout)).toBe(0)
    expect(sdRoundedBox(500, 460, 500, 460, 340, 56, 22)).toBeLessThan(0)

    // Full canvas coverage: corners, edges, behind greeting, and bottom stay unclipped at 1.
    expect(computeHeroEnvelope(0, 0, 1000, 780, layout)).toBe(1)
    expect(computeHeroEnvelope(999, 779, 1000, 780, layout)).toBe(1)
    expect(computeHeroEnvelope(500, 320, 1000, 780, layout)).toBe(1)
    expect(computeHeroEnvelope(500, 185, 1000, 780, layout)).toBe(1)
    expect(computeHeroEnvelope(500, 580, 1000, 780, layout)).toBe(1)
    expect(computeHeroEnvelope(500, 735, 1000, 780, layout)).toBe(1)
  })
})

describe('MossPixels component', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('renders an aria-hidden canvas, animates when motion is allowed, and cancels on unmount', () => {
    const ctx = mockCanvasContext()
    mockContainerSize(1000, 740)

    const raf = vi.fn().mockReturnValue(42)
    const caf = vi.fn()
    vi.stubGlobal('requestAnimationFrame', raf)
    vi.stubGlobal('cancelAnimationFrame', caf)
    vi.stubGlobal(
      'matchMedia',
      vi.fn().mockReturnValue({
        matches: false,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      }),
    )

    const { container, unmount } = render(<MossPixels />)
    const wrapper = container.querySelector('.moss-pixels')
    expect(wrapper).toHaveAttribute('aria-hidden', 'true')
    expect(container.querySelector('canvas.moss-pixels-canvas')).not.toBeNull()
    expect(ctx.clearRect).toHaveBeenCalled()
    expect(ctx.fill).toHaveBeenCalled()
    expect(raf).toHaveBeenCalledTimes(1)

    unmount()
    expect(caf).toHaveBeenCalledWith(42)
  })

  it('renders a single static frame without scheduling animation loops under reduced motion', () => {
    const ctx = mockCanvasContext()
    mockContainerSize(1000, 740)

    const raf = vi.fn().mockReturnValue(99)
    vi.stubGlobal('requestAnimationFrame', raf)
    vi.stubGlobal(
      'matchMedia',
      vi.fn().mockReturnValue({
        matches: true,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      }),
    )

    render(<MossPixels />)
    expect(ctx.clearRect).toHaveBeenCalledTimes(1)
    expect(ctx.fill).toHaveBeenCalled()
    expect(raf).not.toHaveBeenCalled()
  })
})
