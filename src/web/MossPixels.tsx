import { memo } from 'react'

interface Dot {
  x: number
  y: number
  r: number
  color: '#A3E35F' | '#F2D366'
  opacity: number
}

interface Star {
  x: number
  y: number
  r: number
  delay: number
}

const WIDTH = 1280
const HEIGHT = 800

function buildHalftoneWave(): Dot[] {
  const dots: Dot[] = []
  const step = 16
  for (let gx = 8; gx < WIDTH; gx += step) {
    const nx = (gx - WIDTH * 0.5) / (WIDTH * 0.5) // -1..1 symmetric around center
    // Symmetrical V-cradle wave inspired directly by the Moss palette artwork:
    // sweeps up along both left and right edges and dips gracefully beneath the centered composer.
    const vLift = Math.pow(Math.abs(nx), 1.55) * 235
    const ripple = Math.sin(nx * Math.PI * 1.6) * 18
    const waveCenter = HEIGHT * 0.77 - vLift + ripple

    for (let gy = 8; gy < HEIGHT; gy += step) {
      const dist = Math.abs(gy - waveCenter)
      const bandWidth = 132 + Math.abs(nx) * 34
      if (dist > bandWidth) continue

      const bandIntensity = 1 - dist / bandWidth
      // Keep a clean dark halo directly behind the centered greeting & composer box for crisp legibility.
      const dx = (gx - WIDTH * 0.5) / 385
      const dy = (gy - HEIGHT * 0.48) / 180
      const centerDist = Math.hypot(dx, dy)
      if (centerDist < 0.76) continue
      const haloFade = Math.min(1, (centerDist - 0.76) / 0.48)

      const strength = bandIntensity * haloFade
      if (strength < 0.1) continue

      // Inner warm gold ribbon surrounded by vibrant Moss lime halftone dots.
      const goldOffset = Math.abs(gy - (waveCenter + 12))
      const isGold = goldOffset < 26 && bandIntensity > 0.62
      const r = Number((1.1 + Math.pow(strength, 0.9) * 4.7).toFixed(2))
      const opacity = Number((0.16 + strength * (isGold ? 0.62 : 0.62)).toFixed(2))

      dots.push({
        x: gx,
        y: gy,
        r,
        color: isGold ? '#F2D366' : '#A3E35F',
        opacity,
      })
    }
  }
  return dots
}

const HALFTONE_DOTS = buildHalftoneWave()

// 4-point pixel stars placed cleanly in the dark sky above and below the V-wave (no overlap with wave dots).
const PIXEL_STARS: readonly Star[] = [
  { x: 165, y: 120, r: 4.4, delay: 0 },
  { x: 385, y: 175, r: 3.4, delay: 1.1 },
  { x: 640, y: 84, r: 3.8, delay: 2.0 },
  { x: 910, y: 158, r: 4.2, delay: 0.6 },
  { x: 1120, y: 125, r: 4.0, delay: 1.7 },
  { x: 135, y: 715, r: 4.0, delay: 0.9 },
  { x: 1145, y: 715, r: 4.0, delay: 1.4 },
]

// Ambient single gold pixel dots matching the constellation above and below the Moss wave.
const GOLD_DOTS: readonly { x: number; y: number; r: number; opacity: number }[] = [
  { x: 270, y: 108, r: 3.4, opacity: 0.75 },
  { x: 485, y: 116, r: 2.6, opacity: 0.6 },
  { x: 545, y: 185, r: 2.2, opacity: 0.45 },
  { x: 765, y: 112, r: 3.4, opacity: 0.72 },
  { x: 830, y: 205, r: 2.4, opacity: 0.5 },
  { x: 1030, y: 104, r: 3.0, opacity: 0.65 },
  { x: 95, y: 245, r: 3.0, opacity: 0.62 },
  { x: 245, y: 275, r: 2.4, opacity: 0.48 },
  { x: 1185, y: 245, r: 3.0, opacity: 0.62 },
  { x: 1035, y: 275, r: 2.4, opacity: 0.48 },
  { x: 285, y: 745, r: 2.8, opacity: 0.58 },
  { x: 995, y: 745, r: 2.8, opacity: 0.58 },
]

/** Procedural Moss halftone dot V-wave and 4-point gold pixel stars framing the empty-chat greeting & composer. */
export const MossPixels = memo(function MossPixels() {
  return (
    <div className="moss-pixels" aria-hidden="true">
      <svg className="moss-pixels-svg" viewBox={`0 0 ${WIDTH} ${HEIGHT}`} preserveAspectRatio="xMidYMid slice">
        <g>
          {HALFTONE_DOTS.map((dot, index) => (
            <circle key={index} cx={dot.x} cy={dot.y} r={dot.r} fill={dot.color} fillOpacity={dot.opacity} />
          ))}
        </g>

        <g>
          {GOLD_DOTS.map((dot, index) => (
            <circle key={index} cx={dot.x} cy={dot.y} r={dot.r} fill="#F2D366" fillOpacity={dot.opacity} />
          ))}
        </g>

        <g>
          {PIXEL_STARS.map((star, index) => {
            const arm = star.r * 2.55
            const tip = star.r * 0.46
            return (
              <g
                key={index}
                className="moss-pixel-star"
                style={{ animationDelay: `${star.delay}s` }}
                fill="#F2D366"
              >
                <circle cx={star.x} cy={star.y} r={star.r} />
                <circle cx={star.x - arm} cy={star.y} r={tip} />
                <circle cx={star.x + arm} cy={star.y} r={tip} />
                <circle cx={star.x} cy={star.y - arm} r={tip} />
                <circle cx={star.x} cy={star.y + arm} r={tip} />
              </g>
            )
          })}
        </g>
      </svg>
    </div>
  )
})
