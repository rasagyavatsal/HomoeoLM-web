import { memo, useEffect, useRef } from 'react'

const TAU = Math.PI * 2
/** Duration of one seamless organic contour loop in seconds. */
export const MOSS_LOOP_SECONDS = 14

/**
 * Stepped dark-mode Moss halftone palette on pure #000000 black:
 * deep shadow moss -> botanical forest -> lush emerald -> HomoeoLM lime (#A3E35F)
 * -> tight warm Moss gold hotspot cores (#F2D366 / #F5B841) at crest peaks.
 */
export const MOSS_PALETTE = [
  '#131E12',
  '#1D3819',
  '#2D5E23',
  '#4B9132',
  '#7AC449',
  '#A3E35F',
  '#F2D366',
  '#F5B841',
] as const

const BUCKET_THRESHOLDS = [0.08, 0.21, 0.36, 0.52, 0.67, 0.79, 0.9, 0.955] as const
const MAX_DPR = 2
const POINTER_RADIUS = 132
const POINTER_BOOST = 0.14

export interface HeroLayout {
  welcome: { cx: number; cy: number; hw: number; hh: number } | null
  composer: { cx: number; cy: number; hw: number; hh: number; radius: number } | null
  anchorX: number
  anchorY: number
  footerTop: number | null
}

function clamp01(value: number): number {
  return value <= 0 ? 0 : value >= 1 ? 1 : value
}

export function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp01((x - edge0) / (edge1 - edge0))
  return t * t * (3 - 2 * t)
}

/** Smooth minimum for joining the greeting and composer silhouettes into one organic framing halo. */
function smin(a: number, b: number, k: number): number {
  const h = Math.max(k - Math.abs(a - b), 0) / k
  return Math.min(a, b) - h * h * k * 0.25
}

/** Exact signed distance to an axis-aligned rounded rectangle (negative inside, positive outside). */
export function sdRoundedBox(
  px: number,
  py: number,
  cx: number,
  cy: number,
  hw: number,
  hh: number,
  r: number,
): number {
  const radius = Math.min(r, hw, hh)
  const qx = Math.abs(px - cx) - (hw - radius)
  const qy = Math.abs(py - cy) - (hh - radius)
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - radius
}

/**
 * Evaluates a seamlessly looping, domain-warped organic contour field in [0, 1].
 * Preserves sharp unclipped crest peaks so only tight 2-8 dot cores ignite into gold,
 * while ~40% of the field stays open dark valleys that let the pure black canvas breathe.
 */
export function sampleMossField(x: number, y: number, anchorX: number, anchorY: number, theta: number): number {
  const scale = 1 / 118
  const u = (x - anchorX) * scale
  const v = (y - anchorY) * scale

  const wu = u + 0.56 * Math.sin(v * 1.12 + theta) + 0.28 * Math.cos(u * 0.74 - v * 0.9 - theta)
  const wv = v + 0.56 * Math.cos(u * 1.08 - theta) + 0.28 * Math.sin(u * 0.86 + v * 0.72 + theta)

  const w1 = Math.sin(wu * 1.32 + wv * 0.44 + theta)
  const w2 = Math.cos(wu * 0.46 - wv * 1.28 - theta)
  const w3 = Math.sin(wu * 0.88 + wv * 0.96 - 2 * theta + 0.62 * Math.cos(wu - wv + theta))

  // Weighted harmonic interference in [-1, 1] -> [0, 1] without flat-topping the peaks.
  const raw = (w1 * 0.42 + w2 * 0.36 + w3 * 0.22 + 1) * 0.5
  const lifted = clamp01((raw - 0.16) / 0.84)
  return Math.pow(lifted, 1.18)
}

/** Maps a field intensity in [0, 1] to a discrete Moss color bucket, or -1 when below the dark floor. */
export function colorBucketForValue(value: number): number {
  if (value < BUCKET_THRESHOLDS[0]) return -1
  for (let i = BUCKET_THRESHOLDS.length - 1; i >= 0; i--) {
    if (value >= BUCKET_THRESHOLDS[i]!) return i
  }
  return 0
}

/**
 * Computes the spatial framing envelope [0, 1] around the greeting and chat bar:
 * - smoothly clears an organic elliptical sanctuary behind the greeting emblem and headline
 * - wraps closely around the rounded composer with a soft perimeter feather
 * - frames the hero in a generous living aura that dissolves cleanly into #000000 toward edges & footer.
 */
export function computeHeroEnvelope(
  x: number,
  y: number,
  width: number,
  height: number,
  layout: HeroLayout,
): number {
  let dWelcome = Number.POSITIVE_INFINITY
  let dComposer = Number.POSITIVE_INFINITY

  if (layout.welcome) {
    const w = layout.welcome
    // Generous corner radius turns the greeting clearance into a soft organic pill instead of a sharp box.
    dWelcome = sdRoundedBox(x, y, w.cx, w.cy, w.hw + 14, w.hh + 10, Math.min(w.hw + 14, w.hh + 10, 64))
  }

  if (layout.composer) {
    const c = layout.composer
    dComposer = sdRoundedBox(x, y, c.cx, c.cy, c.hw, c.hh, c.radius)
    // Composer has an opaque surface on z-index 1; skip dots tucked inside it.
    if (dComposer < -4) return 0
  }

  // Fallback silhouette when DOM measurements are unavailable.
  if (!layout.welcome && !layout.composer) {
    const fallbackHw = Math.min(width * 0.34, 340)
    const fallbackHh = Math.min(height * 0.16, 110)
    dWelcome = sdRoundedBox(x, y, layout.anchorX, layout.anchorY, fallbackHw, fallbackHh, 64)
  }

  const welcomeClear = layout.welcome ? smoothstep(-2, 62, dWelcome) : smoothstep(-4, 58, dWelcome)
  const composerClear = layout.composer ? smoothstep(-2, 34, dComposer) : 1
  const innerClear = welcomeClear * composerClear
  if (innerClear <= 0.005) return 0

  const dHero =
    layout.welcome && layout.composer ? smin(dWelcome, dComposer, 44) : Math.min(dWelcome, dComposer)

  // Living halftone halo concentrated around the greeting & chat bar, dissolving gracefully toward far corners.
  const outerStart = width < 640 ? 96 : 132
  const outerReach = width < 640 ? Math.max(240, height * 0.42) : Math.max(300, Math.min(width, height) * 0.48)
  const haloWeight = 1 - smoothstep(outerStart, outerReach, dHero) * 0.86

  // Wide organic edge feather so waves dissolve naturally into pure black before hitting topbar/sidebar/viewport borders.
  const edgePadX = width < 640 ? 44 : 88
  const edgePadY = width < 640 ? 72 : 96
  const edgeX = smoothstep(8, edgePadX, Math.min(x, width - x))
  const edgeY = smoothstep(8, edgePadY, Math.min(y, height - y))
  const edgeFade = edgeX * edgeY

  const footerFade =
    layout.footerTop !== null ? smoothstep(layout.footerTop - 4, layout.footerTop - 96, y) : 1

  return innerClear * haloWeight * edgeFade * footerFade
}

function measureHeroLayout(container: HTMLElement, width: number, height: number): HeroLayout {
  const baseRect = container.getBoundingClientRect()
  const parent = container.parentElement
  const welcomeEl = parent?.querySelector<HTMLElement>('.welcome') ?? null
  const composerEl = parent?.querySelector<HTMLElement>('.empty-composer .composer') ?? null
  const footerEl = parent?.querySelector<HTMLElement>('.home-footer') ?? null

  const toLocalBox = (el: HTMLElement | null) => {
    if (!el) return null
    const rect = el.getBoundingClientRect()
    if (rect.width <= 0 || rect.height <= 0) return null
    return {
      cx: rect.left - baseRect.left + rect.width * 0.5,
      cy: rect.top - baseRect.top + rect.height * 0.5,
      hw: rect.width * 0.5,
      hh: rect.height * 0.5,
    }
  }

  const welcome = toLocalBox(welcomeEl)
  const composerBox = toLocalBox(composerEl)
  const composer = composerBox ? { ...composerBox, radius: 22 } : null

  let footerTop: number | null = null
  if (footerEl) {
    const fRect = footerEl.getBoundingClientRect()
    if (fRect.height > 0) footerTop = fRect.top - baseRect.top
  }

  let anchorX = width * 0.5
  let anchorY = height * 0.5
  if (welcome && composer) {
    anchorX = composer.cx
    anchorY = (welcome.cy + composer.cy) * 0.5
  } else if (composer) {
    anchorX = composer.cx
    anchorY = composer.cy
  } else if (welcome) {
    anchorX = welcome.cx
    anchorY = welcome.cy
  }

  return { welcome, composer, anchorX, anchorY, footerTop }
}

/**
 * Animated circular halftone pixel-gradient framing the empty-chat greeting and composer.
 * Crisp grid-locked circles smoothly swell, morph, and reveal warm Moss gold cores over pure black.
 */
export const MossPixels = memo(function MossPixels() {
  const containerRef = useRef<HTMLDivElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    const container = containerRef.current
    const canvas = canvasRef.current
    if (!container || !canvas) return

    let ctx: CanvasRenderingContext2D | null = null
    try {
      ctx = canvas.getContext('2d')
    } catch {
      return
    }
    if (!ctx) return
    const context = ctx

    let width = 0
    let height = 0
    let dpr = 1
    let layout: HeroLayout = {
      welcome: null,
      composer: null,
      anchorX: 0,
      anchorY: 0,
      footerTop: null,
    }

    // Pre-allocated bucket buffers (x, y, r triplets) to keep rendering allocation-free.
    const bucketCount = MOSS_PALETTE.length
    let bucketCapacity = 1024
    let buckets = Array.from({ length: bucketCount }, () => new Float32Array(bucketCapacity * 3))
    const bucketLengths = new Int32Array(bucketCount)

    const ensureBucketCapacity = (requiredDots: number) => {
      if (requiredDots <= bucketCapacity) return
      bucketCapacity = Math.max(requiredDots, bucketCapacity * 2)
      buckets = Array.from({ length: bucketCount }, () => new Float32Array(bucketCapacity * 3))
    }

    const pointer = {
      x: 0,
      y: 0,
      targetX: 0,
      targetY: 0,
      strength: 0,
      active: false,
    }

    const syncGeometry = () => {
      const nextWidth = Math.max(0, Math.round(container.clientWidth))
      const nextHeight = Math.max(0, Math.round(container.clientHeight))
      const nextDpr = Math.min(window.devicePixelRatio || 1, MAX_DPR)
      if (nextWidth === 0 || nextHeight === 0) return false

      if (nextWidth !== width || nextHeight !== height || nextDpr !== dpr) {
        width = nextWidth
        height = nextHeight
        dpr = nextDpr
        canvas.width = Math.round(width * dpr)
        canvas.height = Math.round(height * dpr)
        context.setTransform(dpr, 0, 0, dpr, 0, 0)
      }

      layout = measureHeroLayout(container, width, height)
      return true
    }

    const drawFrame = (elapsedSeconds: number) => {
      if (width <= 0 || height <= 0) return

      const step = width < 640 ? 12 : 14
      const minRadius = step * 0.085
      const maxRadius = step * 0.415

      const cols = Math.ceil(width / step) + 2
      const rows = Math.ceil(height / step) + 2
      ensureBucketCapacity(cols * rows)
      bucketLengths.fill(0)

      const startX = ((layout.anchorX % step) + step) % step
      const startY = ((layout.anchorY % step) + step) % step
      const theta =
        (((elapsedSeconds % MOSS_LOOP_SECONDS) + MOSS_LOOP_SECONDS) % MOSS_LOOP_SECONDS) * (TAU / MOSS_LOOP_SECONDS)

      const usePointer = pointer.strength > 0.004
      const ptrRadiusSq = POINTER_RADIUS * POINTER_RADIUS

      for (let y = startY; y < height; y += step) {
        for (let x = startX; x < width; x += step) {
          const envelope = computeHeroEnvelope(x, y, width, height, layout)
          if (envelope <= 0.01) continue

          let field = sampleMossField(x, y, layout.anchorX, layout.anchorY, theta)
          if (usePointer) {
            const dx = x - pointer.x
            const dy = y - pointer.y
            const distSq = dx * dx + dy * dy
            if (distSq < ptrRadiusSq) {
              const falloff = 1 - Math.sqrt(distSq) / POINTER_RADIUS
              field = Math.min(1, field + falloff * falloff * POINTER_BOOST * pointer.strength)
            }
          }

          const intensity = field * envelope
          const bucketIndex = colorBucketForValue(intensity)
          if (bucketIndex < 0) continue

          const t = (intensity - BUCKET_THRESHOLDS[0]) / (1 - BUCKET_THRESHOLDS[0])
          const radius = minRadius + Math.pow(clamp01(t), 0.9) * (maxRadius - minRadius)
          const idx = bucketLengths[bucketIndex]!
          const buffer = buckets[bucketIndex]!
          const offset = idx * 3
          buffer[offset] = x
          buffer[offset + 1] = y
          buffer[offset + 2] = radius
          bucketLengths[bucketIndex] = idx + 1
        }
      }

      context.clearRect(0, 0, width, height)

      for (let b = 0; b < bucketCount; b++) {
        const count = bucketLengths[b]!
        if (count === 0) continue
        const buffer = buckets[b]!
        context.fillStyle = MOSS_PALETTE[b]!
        context.beginPath()
        for (let i = 0; i < count; i++) {
          const offset = i * 3
          const cx = buffer[offset]!
          const cy = buffer[offset + 1]!
          const r = buffer[offset + 2]!
          context.moveTo(cx + r, cy)
          context.arc(cx, cy, r, 0, TAU)
        }
        context.fill()
      }
    }

    const reducedMotionQuery = window.matchMedia?.('(prefers-reduced-motion: reduce)')
    let reducedMotion = reducedMotionQuery?.matches ?? false
    let rafId = 0
    let lastTimestamp = 0
    let elapsed = 2.1 // Start on an expressive, balanced contour frame.
    let layoutDirty = true

    const stopLoop = () => {
      if (rafId) {
        cancelAnimationFrame(rafId)
        rafId = 0
      }
      lastTimestamp = 0
    }

    const tick = (timestamp: number) => {
      rafId = 0
      if (document.visibilityState === 'hidden') {
        lastTimestamp = 0
        return
      }

      if (layoutDirty) {
        layoutDirty = false
        syncGeometry()
      }

      const dt = lastTimestamp > 0 ? Math.min(0.05, (timestamp - lastTimestamp) / 1000) : 0
      lastTimestamp = timestamp
      elapsed += dt

      const targetStrength = pointer.active ? 1 : 0
      const lerpFactor = 1 - Math.exp(-dt * 8)
      pointer.strength += (targetStrength - pointer.strength) * lerpFactor
      pointer.x += (pointer.targetX - pointer.x) * (1 - Math.exp(-dt * 14))
      pointer.y += (pointer.targetY - pointer.y) * (1 - Math.exp(-dt * 14))

      drawFrame(elapsed)
      if (!reducedMotion) rafId = requestAnimationFrame(tick)
    }

    const startLoop = () => {
      if (reducedMotion || document.visibilityState === 'hidden' || rafId) return
      lastTimestamp = 0
      rafId = requestAnimationFrame(tick)
    }

    const renderStaticOrResume = () => {
      if (!syncGeometry()) return
      if (reducedMotion) {
        stopLoop()
        drawFrame(elapsed)
      } else {
        drawFrame(elapsed)
        startLoop()
      }
    }

    const parent = container.parentElement
    const heroEl = parent?.querySelector<HTMLElement>('.empty-hero') ?? null

    const observer = new ResizeObserver(() => {
      layoutDirty = true
      if (reducedMotion) {
        if (syncGeometry()) drawFrame(elapsed)
      }
    })
    observer.observe(container)
    if (heroEl) observer.observe(heroEl)

    const onScroll = () => {
      layoutDirty = true
      if (reducedMotion && syncGeometry()) drawFrame(elapsed)
    }
    parent?.addEventListener('scroll', onScroll, { passive: true })

    const onPointerMove = (event: PointerEvent) => {
      if (reducedMotion || event.pointerType !== 'mouse') return
      const rect = container.getBoundingClientRect()
      const x = event.clientX - rect.left
      const y = event.clientY - rect.top
      const inside = x >= 0 && x <= rect.width && y >= 0 && y <= rect.height
      if (!inside) {
        pointer.active = false
        return
      }
      if (!pointer.active) {
        pointer.x = x
        pointer.y = y
      }
      pointer.targetX = x
      pointer.targetY = y
      pointer.active = true
    }

    const onPointerLeave = () => {
      pointer.active = false
    }

    const onVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        stopLoop()
      } else {
        layoutDirty = true
        startLoop()
      }
    }

    const onReducedMotionChange = (event: MediaQueryListEvent) => {
      reducedMotion = event.matches
      if (reducedMotion) {
        pointer.active = false
        pointer.strength = 0
        stopLoop()
        if (syncGeometry()) drawFrame(elapsed)
      } else {
        startLoop()
      }
    }

    window.addEventListener('pointermove', onPointerMove, { passive: true })
    window.addEventListener('blur', onPointerLeave)
    document.addEventListener('pointerleave', onPointerLeave)
    document.addEventListener('visibilitychange', onVisibilityChange)
    reducedMotionQuery?.addEventListener?.('change', onReducedMotionChange)

    renderStaticOrResume()

    return () => {
      stopLoop()
      observer.disconnect()
      parent?.removeEventListener('scroll', onScroll)
      window.removeEventListener('pointermove', onPointerMove)
      window.removeEventListener('blur', onPointerLeave)
      document.removeEventListener('pointerleave', onPointerLeave)
      document.removeEventListener('visibilitychange', onVisibilityChange)
      reducedMotionQuery?.removeEventListener?.('change', onReducedMotionChange)
    }
  }, [])

  return (
    <div ref={containerRef} className="moss-pixels" aria-hidden="true">
      <canvas ref={canvasRef} className="moss-pixels-canvas" />
    </div>
  )
})
