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

function mockCanvasContext({ withAtlas = true }: { withAtlas?: boolean } = {}) {
  const ctx: Record<string, unknown> = {
    setTransform: vi.fn(),
    clearRect: vi.fn(),
    beginPath: vi.fn(),
    moveTo: vi.fn(),
    arc: vi.fn(),
    fill: vi.fn(),
    fillStyle: '',
    imageSmoothingEnabled: true,
  }
  if (withAtlas) {
    ctx.fillRect = vi.fn()
    ctx.drawImage = vi.fn()
  }
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(ctx as unknown as CanvasRenderingContext2D)
  return ctx as {
    setTransform: ReturnType<typeof vi.fn>
    clearRect: ReturnType<typeof vi.fn>
    fillRect?: ReturnType<typeof vi.fn>
    drawImage?: ReturnType<typeof vi.fn>
    beginPath: ReturnType<typeof vi.fn>
    moveTo: ReturnType<typeof vi.fn>
    arc: ReturnType<typeof vi.fn>
    fill: ReturnType<typeof vi.fn>
    fillStyle: string
    imageSmoothingEnabled: boolean
  }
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

  it('renders an aria-hidden canvas with sprite-atlas dirty-cell blits and cancels on unmount', () => {
    const ctx = mockCanvasContext()
    mockContainerSize(1000, 740)

    let nextFrame: FrameRequestCallback | null = null
    const raf = vi.fn((cb: FrameRequestCallback) => {
      nextFrame = cb
      return 42
    })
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
    expect(ctx.fillRect).toHaveBeenCalled()
    expect(ctx.drawImage).toHaveBeenCalled()
    expect(raf).toHaveBeenCalledTimes(1)

    const initialDraws = ctx.drawImage!.mock.calls.length
    // First rAF tick has dt = 0 (same elapsed time), so dirty-cell diffing should skip all redraws.
    ctx.drawImage!.mockClear()
    nextFrame!(100)
    expect(ctx.drawImage).not.toHaveBeenCalled()

    // Advancing 16.7 ms only blits the fraction of tiles that crossed a sprite threshold.
    nextFrame!(116.7)
    const deltaDraws = ctx.drawImage!.mock.calls.length
    expect(deltaDraws).toBeGreaterThan(0)
    expect(deltaDraws).toBeLessThan(initialDraws)

    unmount()
    expect(caf).toHaveBeenCalledWith(42)
  })

  it('falls back to vector arc drawing when drawImage is unavailable', () => {
    const ctx = mockCanvasContext({ withAtlas: false })
    mockContainerSize(1000, 740)

    const raf = vi.fn().mockReturnValue(7)
    vi.stubGlobal('requestAnimationFrame', raf)
    vi.stubGlobal('cancelAnimationFrame', vi.fn())
    vi.stubGlobal(
      'matchMedia',
      vi.fn().mockReturnValue({
        matches: false,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      }),
    )

    render(<MossPixels />)
    expect(ctx.clearRect).toHaveBeenCalled()
    expect(ctx.fill).toHaveBeenCalled()
  })

  it('does not schedule animation frames when container is collapsed to 0x0', () => {
    const ctx = mockCanvasContext()
    mockContainerSize(0, 0)

    const raf = vi.fn().mockReturnValue(11)
    vi.stubGlobal('requestAnimationFrame', raf)
    vi.stubGlobal('cancelAnimationFrame', vi.fn())
    vi.stubGlobal(
      'matchMedia',
      vi.fn().mockReturnValue({
        matches: false,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      }),
    )

    render(<MossPixels />)
    expect(raf).not.toHaveBeenCalled()
    expect(ctx.drawImage).not.toHaveBeenCalled()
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
    expect(ctx.fillRect).toHaveBeenCalled()
    expect(ctx.drawImage).toHaveBeenCalled()
    expect(raf).not.toHaveBeenCalled()
  })
})
