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
const BUCKET_SPRITE_COUNTS = [6, 8, 8, 8, 7, 6, 4, 3] as const
const MAX_DPR = 2
// Keeps full 2x Retina up through 1440x900 and phones while bounding 4K/5K software-composited buffers.
const MAX_CANVAS_PIXELS = 4_500_000
const POINTER_RADIUS = 132
const POINTER_BOOST = 0.14
const CANVAS_BG = '#000000'
const ATLAS_COLS = 9
const LUT_SIZE = 1024
const LUT_MAX = LUT_SIZE - 1

export interface HeroLayout {
  welcome: { cx: number; cy: number; hw: number; hh: number } | null
  composer: { cx: number; cy: number; hw: number; hh: number; radius: number } | null
  anchorX: number
  anchorY: number
}

function clamp01(value: number): number {
  return value <= 0 ? 0 : value >= 1 ? 1 : value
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
 * Computes the spatial intensity envelope [0, 1] across the full empty-chat canvas:
 * - fills the entire space edge-to-edge without outer vignette, edge, or footer cutoffs
 * - skips dots tucked strictly inside the opaque composer surface for rendering efficiency.
 */
export function computeHeroEnvelope(
  x: number,
  y: number,
  _width: number,
  _height: number,
  layout: HeroLayout,
): number {
  if (layout.composer) {
    const c = layout.composer
    const dComposer = sdRoundedBox(x, y, c.cx, c.cy, c.hw, c.hh, c.radius)
    // Composer has an opaque surface on z-index 1; skip dots tucked inside it.
    if (dComposer < -2) return 0
  }

  return 1
}

interface SpriteSpec {
  color: string
  radiusFactor: number
}

// Sprite index 0 is reserved for an empty #000000 tile; 1..N are pre-rendered anti-aliased dots
// partitioned cleanly by exact bucket thresholds so colors never drift across boundaries.
const SPRITE_SPECS: SpriteSpec[] = []
const BUCKET_SPRITE_OFFSETS: number[] = []
{
  const minThreshold = BUCKET_THRESHOLDS[0]
  const thresholdSpan = 1 - minThreshold
  let nextOffset = 1
  for (let b = 0; b < MOSS_PALETTE.length; b++) {
    BUCKET_SPRITE_OFFSETS.push(nextOffset)
    const count = BUCKET_SPRITE_COUNTS[b]!
    const lo = BUCKET_THRESHOLDS[b]!
    const hi = b + 1 < BUCKET_THRESHOLDS.length ? BUCKET_THRESHOLDS[b + 1]! : 1
    for (let s = 0; s < count; s++) {
      const midIntensity = lo + ((s + 0.5) / count) * (hi - lo)
      const t = (midIntensity - minThreshold) / thresholdSpan
      SPRITE_SPECS.push({
        color: MOSS_PALETTE[b]!,
        radiusFactor: Math.pow(clamp01(t), 0.9),
      })
    }
    nextOffset += count
  }
}

const TOTAL_TILES = SPRITE_SPECS.length + 1
const ATLAS_ROWS = Math.ceil(TOTAL_TILES / ATLAS_COLS)

const FIELD_TO_SPRITE = new Uint8Array(LUT_SIZE)
const RAW_TO_FIELD = new Float32Array(LUT_SIZE)
const RAW_TO_SPRITE = new Uint8Array(LUT_SIZE)
{
  for (let i = 0; i < LUT_SIZE; i++) {
    const field = i / LUT_MAX
    const bucket = colorBucketForValue(field)
    if (bucket < 0) {
      FIELD_TO_SPRITE[i] = 0
    } else {
      const lo = BUCKET_THRESHOLDS[bucket]!
      const hi = bucket + 1 < BUCKET_THRESHOLDS.length ? BUCKET_THRESHOLDS[bucket + 1]! : 1
      const count = BUCKET_SPRITE_COUNTS[bucket]!
      const sub = Math.min(count - 1, Math.floor(((field - lo) / (hi - lo)) * count))
      FIELD_TO_SPRITE[i] = BUCKET_SPRITE_OFFSETS[bucket]! + Math.max(0, sub)
    }
  }
  for (let i = 0; i < LUT_SIZE; i++) {
    const raw = i / LUT_MAX
    const lifted = clamp01((raw - 0.16) / 0.84)
    const field = Math.pow(lifted, 1.18)
    RAW_TO_FIELD[i] = field
    const fieldIdx = field <= 0 ? 0 : field >= 1 ? LUT_MAX : (field * LUT_MAX + 0.5) | 0
    RAW_TO_SPRITE[i] = FIELD_TO_SPRITE[fieldIdx]!
  }
}

interface SpriteAtlas {
  canvas: HTMLCanvasElement
  source: CanvasImageSource
  bitmap: ImageBitmap | null
  tilePx: number
  step: number
  dpr: number
  sx: Int16Array
  sy: Int16Array
  dispose: () => void
}

function buildSpriteAtlas(step: number, dpr: number): SpriteAtlas | null {
  if (typeof document === 'undefined') return null
  // Every dot has diameter <= 0.83 * step + 2px AA <= Math.floor(step * dpr),
  // so adjacent tiles of size tilePx never overlap even at fractional DPR.
  const tilePx = Math.max(2, Math.floor(step * dpr))
  const atlasCanvas = document.createElement('canvas')
  atlasCanvas.width = ATLAS_COLS * tilePx
  atlasCanvas.height = ATLAS_ROWS * tilePx

  let atlasCtx: CanvasRenderingContext2D | null = null
  try {
    atlasCtx = atlasCanvas.getContext('2d', { alpha: false }) ?? atlasCanvas.getContext('2d')
  } catch {
    return null
  }
  if (!atlasCtx || typeof atlasCtx.fillRect !== 'function' || typeof atlasCtx.arc !== 'function') {
    return null
  }

  atlasCtx.fillStyle = CANVAS_BG
  atlasCtx.fillRect(0, 0, atlasCanvas.width, atlasCanvas.height)

  const minRadiusPx = step * 0.085 * dpr
  const radiusRangePx = step * (0.415 - 0.085) * dpr
  const halfTile = tilePx * 0.5

  const sx = new Int16Array(TOTAL_TILES)
  const sy = new Int16Array(TOTAL_TILES)
  for (let idx = 0; idx < TOTAL_TILES; idx++) {
    const col = idx % ATLAS_COLS
    const row = Math.floor(idx / ATLAS_COLS)
    sx[idx] = col * tilePx
    sy[idx] = row * tilePx
  }

  for (let i = 0; i < SPRITE_SPECS.length; i++) {
    const spec = SPRITE_SPECS[i]!
    const tileIdx = i + 1
    const cx = sx[tileIdx]! + halfTile
    const cy = sy[tileIdx]! + halfTile
    const radiusPx = minRadiusPx + spec.radiusFactor * radiusRangePx
    atlasCtx.fillStyle = spec.color
    atlasCtx.beginPath()
    atlasCtx.arc(cx, cy, radiusPx, 0, TAU)
    atlasCtx.fill()
  }

  let disposed = false
  const atlas: SpriteAtlas = {
    canvas: atlasCanvas,
    source: atlasCanvas,
    bitmap: null,
    tilePx,
    step,
    dpr,
    sx,
    sy,
    dispose: () => {
      disposed = true
      if (atlas.bitmap) {
        atlas.bitmap.close?.()
        atlas.bitmap = null
        atlas.source = atlasCanvas
      }
    },
  }

  // Upgrade to an immutable ImageBitmap so per-tile drawImage calls skip canvas snapshot overhead.
  if (typeof createImageBitmap === 'function') {
    void createImageBitmap(atlasCanvas)
      .then((bitmap) => {
        if (disposed) {
          bitmap.close?.()
          return
        }
        atlas.bitmap = bitmap
        atlas.source = bitmap
      })
      .catch(() => {})
  }

  return atlas
}

function measureHeroLayout(container: HTMLElement, width: number, height: number): HeroLayout {
  const baseRect = container.getBoundingClientRect()
  const parent = container.parentElement
  const welcomeEl = parent?.querySelector<HTMLElement>('.welcome') ?? null
  const composerEl = parent?.querySelector<HTMLElement>('.empty-composer .composer') ?? null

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
  const composerOpaque =
    composerEl !== null && Number.parseFloat(window.getComputedStyle(composerEl).opacity || '1') >= 0.98
  const composer = composerBox && composerOpaque ? { ...composerBox, radius: 22 } : null

  let anchorX = width * 0.5
  let anchorY = height * 0.5
  if (welcome && composerBox) {
    anchorX = composerBox.cx
    anchorY = (welcome.cy + composerBox.cy) * 0.5
  } else if (composerBox) {
    anchorX = composerBox.cx
    anchorY = composerBox.cy
  } else if (welcome) {
    anchorX = welcome.cx
    anchorY = welcome.cy
  }

  return { welcome, composer, anchorX, anchorY }
}

function sameComposer(a: HeroLayout['composer'], b: HeroLayout['composer']): boolean {
  if (a === b) return true
  if (!a || !b) return false
  return (
    Math.abs(a.cx - b.cx) < 0.5 &&
    Math.abs(a.cy - b.cy) < 0.5 &&
    Math.abs(a.hw - b.hw) < 0.5 &&
    Math.abs(a.hh - b.hh) < 0.5 &&
    a.radius === b.radius
  )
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
      ctx = canvas.getContext('2d', { alpha: false }) ?? canvas.getContext('2d')
    } catch {
      return
    }
    if (!ctx) return
    const context = ctx

    let width = 0
    let height = 0
    let dpr = 1
    let step = 14
    let layout: HeroLayout = {
      welcome: null,
      composer: null,
      anchorX: 0,
      anchorY: 0,
    }

    const canDrawAtlas = typeof context.drawImage === 'function' && typeof context.fillRect === 'function'
    let atlas: SpriteAtlas | null = null

    // Precomputed grid geometry arrays updated only on resize/scroll.
    let cols = 0
    let rows = 0
    let colX = new Float64Array(0)
    let colU = new Float64Array(0)
    let colDx = new Int16Array(0)
    let colCosU74 = new Float64Array(0)
    let colSinU74 = new Float64Array(0)
    let colSinU86 = new Float64Array(0)
    let colCosU86 = new Float64Array(0)
    let colWarpV = new Float64Array(0)

    let rowY = new Float64Array(0)
    let rowV = new Float64Array(0)
    let rowDy = new Int16Array(0)
    let rowWarpU = new Float64Array(0)
    let rowCosB = new Float64Array(0)
    let rowSinB = new Float64Array(0)
    let rowCosD = new Float64Array(0)
    let rowSinD = new Float64Array(0)

    let skipMask = new Uint8Array(0)
    let prevStates = new Uint8Array(0)

    // Vector fallback buffers (used only when drawImage/offscreen atlas is unavailable).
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

    const rebuildGrid = () => {
      const nextStep = width < 640 ? 12 : 14
      step = nextStep

      if (canDrawAtlas && (!atlas || atlas.step !== step || atlas.dpr !== dpr)) {
        atlas?.dispose()
        atlas = buildSpriteAtlas(step, dpr)
      }

      const canvasW = canvas.width
      const canvasH = canvas.height
      const tilePx = atlas ? atlas.tilePx : Math.max(2, Math.floor(step * dpr))
      const halfTile = tilePx * 0.5
      const scale = 1 / 118

      const startX = ((layout.anchorX % step) + step) % step - step
      const startY = ((layout.anchorY % step) + step) % step - step

      const xList: number[] = []
      const dxList: number[] = []
      for (let x = startX; x <= width + step; x += step) {
        const dx = Math.round(x * dpr - halfTile)
        if (dx + tilePx <= 0 || dx >= canvasW) continue
        xList.push(x)
        dxList.push(dx)
      }

      const yList: number[] = []
      const dyList: number[] = []
      for (let y = startY; y <= height + step; y += step) {
        const dy = Math.round(y * dpr - halfTile)
        if (dy + tilePx <= 0 || dy >= canvasH) continue
        yList.push(y)
        dyList.push(dy)
      }

      cols = xList.length
      rows = yList.length

      colX = new Float64Array(cols)
      colU = new Float64Array(cols)
      colDx = new Int16Array(cols)
      colCosU74 = new Float64Array(cols)
      colSinU74 = new Float64Array(cols)
      colSinU86 = new Float64Array(cols)
      colCosU86 = new Float64Array(cols)
      colWarpV = new Float64Array(cols)

      for (let c = 0; c < cols; c++) {
        const x = xList[c]!
        const u = (x - layout.anchorX) * scale
        colX[c] = x
        colU[c] = u
        colDx[c] = dxList[c]!
        colCosU74[c] = Math.cos(u * 0.74)
        colSinU74[c] = Math.sin(u * 0.74)
        colSinU86[c] = Math.sin(u * 0.86)
        colCosU86[c] = Math.cos(u * 0.86)
      }

      rowY = new Float64Array(rows)
      rowV = new Float64Array(rows)
      rowDy = new Int16Array(rows)
      rowWarpU = new Float64Array(rows)
      rowCosB = new Float64Array(rows)
      rowSinB = new Float64Array(rows)
      rowCosD = new Float64Array(rows)
      rowSinD = new Float64Array(rows)

      for (let r = 0; r < rows; r++) {
        const y = yList[r]!
        rowY[r] = y
        rowV[r] = (y - layout.anchorY) * scale
        rowDy[r] = dyList[r]!
      }

      const totalCells = cols * rows
      skipMask = new Uint8Array(totalCells)
      prevStates = new Uint8Array(totalCells)

      let cellIdx = 0
      for (let r = 0; r < rows; r++) {
        const y = rowY[r]!
        for (let c = 0; c < cols; c++, cellIdx++) {
          skipMask[cellIdx] = computeHeroEnvelope(colX[c]!, y, width, height, layout) <= 0.01 ? 1 : 0
        }
      }

      if (atlas) {
        context.setTransform(1, 0, 0, 1, 0, 0)
        if ('imageSmoothingEnabled' in context) {
          context.imageSmoothingEnabled = false
        }
        context.fillStyle = CANVAS_BG
        context.fillRect(0, 0, canvasW, canvasH)
      } else {
        context.setTransform(dpr, 0, 0, dpr, 0, 0)
      }
    }

    const syncGeometry = () => {
      const nextWidth = Math.max(0, Math.round(container.clientWidth))
      const nextHeight = Math.max(0, Math.round(container.clientHeight))
      if (nextWidth === 0 || nextHeight === 0) {
        width = 0
        height = 0
        return false
      }
      const rawDpr = Math.min(window.devicePixelRatio || 1, MAX_DPR)
      const pixelArea = nextWidth * nextHeight
      const cappedDpr =
        pixelArea * rawDpr * rawDpr > MAX_CANVAS_PIXELS
          ? Math.max(1, Math.floor(Math.sqrt(MAX_CANVAS_PIXELS / pixelArea) * 20) / 20)
          : rawDpr
      const nextDpr = Math.min(rawDpr, cappedDpr)

      const nextLayout = measureHeroLayout(container, nextWidth, nextHeight)
      const sizeChanged = nextWidth !== width || nextHeight !== height || nextDpr !== dpr
      const layoutChanged =
        sizeChanged ||
        Math.abs(nextLayout.anchorX - layout.anchorX) >= 0.5 ||
        Math.abs(nextLayout.anchorY - layout.anchorY) >= 0.5 ||
        !sameComposer(nextLayout.composer, layout.composer)

      if (sizeChanged) {
        width = nextWidth
        height = nextHeight
        dpr = nextDpr
        canvas.width = Math.round(width * dpr)
        canvas.height = Math.round(height * dpr)
      }

      layout = nextLayout
      if (layoutChanged || cols === 0 || rows === 0) {
        rebuildGrid()
      }
      return true
    }

    const drawFrameVectorFallback = (theta: number) => {
      const minRadius = step * 0.085
      const maxRadius = step * 0.415
      ensureBucketCapacity(cols * rows)
      bucketLengths.fill(0)

      const usePointer = pointer.strength > 0.004
      const ptrRadiusSq = POINTER_RADIUS * POINTER_RADIUS

      let cellIdx = 0
      for (let r = 0; r < rows; r++) {
        const y = rowY[r]!
        for (let c = 0; c < cols; c++, cellIdx++) {
          if (skipMask[cellIdx]) continue
          const x = colX[c]!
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
          const bucketIndex = colorBucketForValue(field)
          if (bucketIndex < 0) continue

          const t = (field - BUCKET_THRESHOLDS[0]) / (1 - BUCKET_THRESHOLDS[0])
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

    const drawFrame = (elapsedSeconds: number) => {
      if (width <= 0 || height <= 0 || cols === 0 || rows === 0) return

      const theta =
        (((elapsedSeconds % MOSS_LOOP_SECONDS) + MOSS_LOOP_SECONDS) % MOSS_LOOP_SECONDS) * (TAU / MOSS_LOOP_SECONDS)

      if (!atlas) {
        drawFrameVectorFallback(theta)
        return
      }

      const twoTheta = 2 * theta
      for (let c = 0; c < cols; c++) {
        colWarpV[c] = 0.56 * Math.cos(colU[c]! * 1.08 - theta)
      }
      for (let r = 0; r < rows; r++) {
        const v = rowV[r]!
        rowWarpU[r] = 0.56 * Math.sin(v * 1.12 + theta)
        const angleB = v * 0.9 + theta
        rowCosB[r] = 0.28 * Math.cos(angleB)
        rowSinB[r] = 0.28 * Math.sin(angleB)
        const angleD = v * 0.72 + theta
        rowCosD[r] = 0.28 * Math.cos(angleD)
        rowSinD[r] = 0.28 * Math.sin(angleD)
      }

      const usePointer = pointer.strength > 0.004
      const ptrX = pointer.x
      const ptrY = pointer.y
      const ptrBoostScaled = POINTER_BOOST * pointer.strength
      const ptrRadiusSq = POINTER_RADIUS * POINTER_RADIUS
      const invPtrRadius = 1 / POINTER_RADIUS

      const atlasSource = atlas.source
      const tilePx = atlas.tilePx
      const spriteSx = atlas.sx
      const spriteSy = atlas.sy

      let cellIdx = 0
      for (let r = 0; r < rows; r++) {
        const v = rowV[r]!
        const dy = rowDy[r]!
        const rWarpU = rowWarpU[r]!
        const rCosB = rowCosB[r]!
        const rSinB = rowSinB[r]!
        const rCosD = rowCosD[r]!
        const rSinD = rowSinD[r]!

        const dyPtr = usePointer ? rowY[r]! - ptrY : 0
        const dyPtrSq = dyPtr * dyPtr
        const rowNearPtr = usePointer && dyPtrSq < ptrRadiusSq

        for (let c = 0; c < cols; c++, cellIdx++) {
          if (skipMask[cellIdx]) continue

          const u = colU[c]!
          const wu = u + rWarpU + colCosU74[c]! * rCosB + colSinU74[c]! * rSinB
          const wv = v + colWarpV[c]! + colSinU86[c]! * rCosD + colCosU86[c]! * rSinD

          const w1 = Math.sin(wu * 1.32 + wv * 0.44 + theta)
          const w2 = Math.cos(wu * 0.46 - wv * 1.28 - theta)
          const w3 = Math.sin(wu * 0.88 + wv * 0.96 - twoTheta + 0.62 * Math.cos(wu - wv + theta))

          const raw = (w1 * 0.42 + w2 * 0.36 + w3 * 0.22 + 1) * 0.5
          const rawIdx = raw <= 0 ? 0 : raw >= 1 ? LUT_MAX : (raw * LUT_MAX + 0.5) | 0

          let state: number
          if (rowNearPtr) {
            const dxPtr = colX[c]! - ptrX
            const distSq = dxPtr * dxPtr + dyPtrSq
            if (distSq < ptrRadiusSq) {
              const falloff = 1 - Math.sqrt(distSq) * invPtrRadius
              const boosted = Math.min(1, RAW_TO_FIELD[rawIdx]! + falloff * falloff * ptrBoostScaled)
              const fieldIdx = boosted <= 0 ? 0 : boosted >= 1 ? LUT_MAX : (boosted * LUT_MAX + 0.5) | 0
              state = FIELD_TO_SPRITE[fieldIdx]!
            } else {
              state = RAW_TO_SPRITE[rawIdx]!
            }
          } else {
            state = RAW_TO_SPRITE[rawIdx]!
          }

          if (state !== prevStates[cellIdx]) {
            prevStates[cellIdx] = state
            context.drawImage(atlasSource, spriteSx[state]!, spriteSy[state]!, tilePx, tilePx, colDx[c]!, dy, tilePx, tilePx)
          }
        }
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
        if (!syncGeometry()) {
          lastTimestamp = 0
          return
        }
      } else if (width <= 0 || height <= 0) {
        lastTimestamp = 0
        return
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
    const scrollerEl = parent?.querySelector<HTMLElement>('.scroller-empty') ?? parent

    const observer = new ResizeObserver(() => {
      layoutDirty = true
      if (reducedMotion) {
        if (syncGeometry()) drawFrame(elapsed)
      } else if (!rafId && document.visibilityState !== 'hidden') {
        startLoop()
      }
    })
    observer.observe(container)
    if (heroEl) observer.observe(heroEl)

    const onScroll = () => {
      layoutDirty = true
      if (reducedMotion && syncGeometry()) drawFrame(elapsed)
    }
    scrollerEl?.addEventListener('scroll', onScroll, { passive: true })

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
        layoutDirty = true
        startLoop()
      }
    }

    const composerAnimEl = parent?.querySelector<HTMLElement>('.empty-composer .composer') ?? null
    const onComposerAnimationEnd = () => {
      layoutDirty = true
      if (reducedMotion && syncGeometry()) drawFrame(elapsed)
    }
    composerAnimEl?.addEventListener('animationend', onComposerAnimationEnd)

    window.addEventListener('pointermove', onPointerMove, { passive: true })
    window.addEventListener('blur', onPointerLeave)
    document.addEventListener('pointerleave', onPointerLeave)
    document.addEventListener('visibilitychange', onVisibilityChange)
    reducedMotionQuery?.addEventListener?.('change', onReducedMotionChange)

    renderStaticOrResume()

    return () => {
      stopLoop()
      atlas?.dispose()
      atlas = null
      observer.disconnect()
      scrollerEl?.removeEventListener('scroll', onScroll)
      composerAnimEl?.removeEventListener('animationend', onComposerAnimationEnd)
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
