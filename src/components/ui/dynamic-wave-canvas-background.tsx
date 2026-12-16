import { useEffect, useRef } from 'react'

interface HeroWaveProps {
  className?: string
  opacity?: number
}

export default function HeroWave({ className = '', opacity = 1 }: HeroWaveProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return

    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return

    const ctx = canvas.getContext('2d')
    if (!ctx) return

    let width = 0
    let height = 0
    let offscreen = document.createElement('canvas')
    let offCtx = offscreen.getContext('2d')
    let imageData: ImageData | null = null
    let data: Uint8ClampedArray | null = null
    let animationFrameId = 0
    let isVisible = true

    const getScale = () => (window.innerWidth < 768 ? 3 : 2)

    const resizeCanvas = () => {
      canvas.width = window.innerWidth
      canvas.height = window.innerHeight
      const scale = getScale()
      width = Math.floor(canvas.width / scale)
      height = Math.floor(canvas.height / scale)

      offscreen = document.createElement('canvas')
      offscreen.width = width
      offscreen.height = height
      offCtx = offscreen.getContext('2d')
      if (!offCtx) return
      imageData = offCtx.createImageData(width, height)
      data = imageData.data
    }

    window.addEventListener('resize', resizeCanvas)
    resizeCanvas()

    const startTime = Date.now()

    const SIN_TABLE = new Float32Array(1024)
    const COS_TABLE = new Float32Array(1024)
    for (let i = 0; i < 1024; i++) {
      const angle = (i / 1024) * Math.PI * 2
      SIN_TABLE[i] = Math.sin(angle)
      COS_TABLE[i] = Math.cos(angle)
    }

    const TWO_PI = Math.PI * 2
    const TABLE_SIZE = 1024

    const fastSin = (x: number) => {
      const index = Math.floor(((x % TWO_PI) / TWO_PI) * TABLE_SIZE) & (TABLE_SIZE - 1)
      return SIN_TABLE[index]
    }

    const fastCos = (x: number) => {
      const index = Math.floor(((x % TWO_PI) / TWO_PI) * TABLE_SIZE) & (TABLE_SIZE - 1)
      return COS_TABLE[index]
    }

    const render = () => {
      animationFrameId = requestAnimationFrame(render)

      if (!isVisible || !offCtx || !imageData || !data) return

      const time = (Date.now() - startTime) * 0.001

      for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
          const u_x = (2 * x - width) / height
          const u_y = (2 * y - height) / height

          let a = 0
          let d = 0

          for (let i = 0; i < 4; i++) {
            a += fastCos(i - d + time * 0.4 - a * u_x)
            d += fastSin(i * u_y + a)
          }

          const wave = (fastSin(a) + fastCos(d)) * 0.5
          const intensity = 0.25 + 0.35 * wave
          const baseVal = 0.04 + 0.08 * fastCos(u_x + u_y + time * 0.25)

          const limeAccent = 0.35 * fastSin(a * 1.5 + time * 0.2)
          const cyanAccent = 0.25 * fastCos(d * 2 + time * 0.15)

          const r = Math.max(0, Math.min(1, baseVal + limeAccent * 0.77)) * intensity
          const g = Math.max(0, Math.min(1, baseVal + limeAccent * 1.0 + cyanAccent * 0.94)) * intensity
          const b = Math.max(0, Math.min(1, baseVal + limeAccent * 0.24 + cyanAccent * 1.0)) * intensity

          const idx = (y * width + x) * 4
          data[idx]     = r * 255
          data[idx + 1] = g * 255
          data[idx + 2] = b * 255
          data[idx + 3] = 255
        }
      }

      offCtx.putImageData(imageData, 0, 0)
      ctx.imageSmoothingEnabled = false
      ctx.drawImage(offscreen, 0, 0, width, height, 0, 0, canvas.width, canvas.height)
    }

    const observer = new IntersectionObserver(
      (entries) => { isVisible = entries[0]?.isIntersecting ?? true },
      { threshold: 0 }
    )
    observer.observe(canvas)

    render()

    return () => {
      window.removeEventListener('resize', resizeCanvas)
      cancelAnimationFrame(animationFrameId)
      observer.disconnect()
    }
  }, [])

  return (
    <canvas
      ref={canvasRef}
      className={`absolute inset-0 w-full h-full ${className}`}
      style={{ opacity }}
      aria-hidden="true"
    />
  )
}
