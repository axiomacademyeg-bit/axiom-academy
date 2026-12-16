import { useEffect, useRef } from 'react'

interface Particle {
  x: number
  y: number
  vx: number
  vy: number
  radius: number
  hue: number      // 0=lime, 1=cyan
  alpha: number
  pulseOffset: number
  pulseSpeed: number
}

const LIME  = { r: 198, g: 255, b: 61  }
const CYAN  = { r: 0,   g: 240, b: 255 }

function lerpColor(t: number) {
  const r = Math.round(LIME.r + (CYAN.r - LIME.r) * t)
  const g = Math.round(LIME.g + (CYAN.g - LIME.g) * t)
  const b = Math.round(LIME.b + (CYAN.b - LIME.b) * t)
  return { r, g, b }
}

function makeParticle(w: number, h: number): Particle {
  return {
    x: Math.random() * w,
    y: Math.random() * h,
    vx: (Math.random() - 0.5) * 0.35,
    vy: (Math.random() - 0.5) * 0.35,
    radius: Math.random() * 1.8 + 0.5,
    hue: Math.random(),
    alpha: Math.random() * 0.5 + 0.3,
    pulseOffset: Math.random() * Math.PI * 2,
    pulseSpeed: Math.random() * 0.012 + 0.006,
  }
}

export default function ParticleCanvas() {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const animRef   = useRef<number>(0)
  const timeRef   = useRef(0)

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')!

    let w = window.innerWidth
    let h = window.innerHeight
    const COUNT = Math.min(Math.floor((w * h) / 14000), 90)
    let particles: Particle[] = Array.from({ length: COUNT }, () => makeParticle(w, h))

    const resize = () => {
      w = window.innerWidth
      h = window.innerHeight
      canvas.width  = w
      canvas.height = h
      // respawn off-canvas particles
      particles = particles.map(p => ({
        ...p,
        x: Math.min(p.x, w),
        y: Math.min(p.y, h),
      }))
    }

    canvas.width  = w
    canvas.height = h
    window.addEventListener('resize', resize)

    const CONNECT_DIST = 140

    const draw = () => {
      timeRef.current += 1
      const t = timeRef.current

      ctx.clearRect(0, 0, w, h)

      // --- scanline sweep ---
      const scanY = (t * 0.4) % (h + 60) - 30
      const scanGrad = ctx.createLinearGradient(0, scanY - 40, 0, scanY + 40)
      scanGrad.addColorStop(0,   'rgba(108,198,211,0)')
      scanGrad.addColorStop(0.5, 'rgba(108,198,211,0.025)')
      scanGrad.addColorStop(1,   'rgba(108,198,211,0)')
      ctx.fillStyle = scanGrad
      ctx.fillRect(0, scanY - 40, w, 80)

      // --- horizontal grid pulse ---
      const gridAlpha = 0.018 + 0.006 * Math.sin(t * 0.03)
      ctx.strokeStyle = `rgba(108,198,211,${gridAlpha})`
      ctx.lineWidth = 0.5
      const gridSize = 60
      for (let gx = 0; gx < w; gx += gridSize) {
        ctx.beginPath()
        ctx.moveTo(gx, 0)
        ctx.lineTo(gx, h)
        ctx.stroke()
      }
      for (let gy = 0; gy < h; gy += gridSize) {
        ctx.beginPath()
        ctx.moveTo(0, gy)
        ctx.lineTo(w, gy)
        ctx.stroke()
      }

      // --- move & draw particles ---
      for (const p of particles) {
        p.x += p.vx
        p.y += p.vy

        // wrap edges
        if (p.x < -10) p.x = w + 10
        if (p.x > w + 10) p.x = -10
        if (p.y < -10) p.y = h + 10
        if (p.y > h + 10) p.y = -10

        const pulse = 0.6 + 0.4 * Math.sin(t * p.pulseSpeed + p.pulseOffset)
        const { r, g, b } = lerpColor(p.hue)
        const alpha = p.alpha * pulse

        ctx.beginPath()
        ctx.arc(p.x, p.y, p.radius * pulse, 0, Math.PI * 2)
        ctx.fillStyle = `rgba(${r},${g},${b},${alpha})`
        ctx.fill()

        // glow
        const grd = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, p.radius * 6)
        grd.addColorStop(0, `rgba(${r},${g},${b},${alpha * 0.3})`)
        grd.addColorStop(1, `rgba(${r},${g},${b},0)`)
        ctx.beginPath()
        ctx.arc(p.x, p.y, p.radius * 6, 0, Math.PI * 2)
        ctx.fillStyle = grd
        ctx.fill()
      }

      // --- connection lines ---
      for (let i = 0; i < particles.length; i++) {
        for (let j = i + 1; j < particles.length; j++) {
          const a = particles[i]
          const b = particles[j]
          const dx = a.x - b.x
          const dy = a.y - b.y
          const dist = Math.sqrt(dx * dx + dy * dy)
          if (dist < CONNECT_DIST) {
            const lineAlpha = (1 - dist / CONNECT_DIST) * 0.18
            const mixT = (a.hue + b.hue) / 2
            const { r, g, bv } = (() => {
              const c = lerpColor(mixT)
              return { r: c.r, g: c.g, bv: c.b }
            })()
            const grad = ctx.createLinearGradient(a.x, a.y, b.x, b.y)
            grad.addColorStop(0, `rgba(${r},${g},${bv},${lineAlpha})`)
            grad.addColorStop(1, `rgba(${r},${g},${bv},0)`)
            ctx.beginPath()
            ctx.moveTo(a.x, a.y)
            ctx.lineTo(b.x, b.y)
            ctx.strokeStyle = grad
            ctx.lineWidth = 0.8
            ctx.stroke()
          }
        }
      }

      // --- radial vignette to focus center ---
      const vignette = ctx.createRadialGradient(w / 2, h / 2, h * 0.2, w / 2, h / 2, h * 0.85)
      vignette.addColorStop(0, 'rgba(42,10,20,0)')
      vignette.addColorStop(1, 'rgba(42,10,20,0.65)')
      ctx.fillStyle = vignette
      ctx.fillRect(0, 0, w, h)

      animRef.current = requestAnimationFrame(draw)
    }

    animRef.current = requestAnimationFrame(draw)

    return () => {
      cancelAnimationFrame(animRef.current)
      window.removeEventListener('resize', resize)
    }
  }, [])

  return (
    <canvas
      ref={canvasRef}
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 0,
        pointerEvents: 'none',
        display: 'block',
      }}
    />
  )
}
