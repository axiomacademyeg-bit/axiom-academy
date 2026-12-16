export default function AuroraBackground() {
  return (
    <div
      aria-hidden
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 0,
        overflow: 'hidden',
        background: '#1C1C1C',
        pointerEvents: 'none',
      }}
    >
      {/* ── Blob 1 — large lime, upper-left ── */}
      <div style={{
        position: 'absolute',
        top: '-15%', left: '-10%',
        width: '65vw', height: '65vw',
        borderRadius: '50%',
        background: 'radial-gradient(circle at 40% 40%, rgba(108,198,211,0.22) 0%, rgba(108,198,211,0.06) 45%, transparent 70%)',
        filter: 'blur(90px)',
        animation: 'aurora1 28s ease-in-out infinite',
        willChange: 'transform',
      }} />

      {/* ── Blob 2 — large cyan, upper-right ── */}
      <div style={{
        position: 'absolute',
        top: '-20%', right: '-15%',
        width: '60vw', height: '60vw',
        borderRadius: '50%',
        background: 'radial-gradient(circle at 60% 35%, rgba(246,244,245,0.18) 0%, rgba(246,244,245,0.05) 45%, transparent 70%)',
        filter: 'blur(100px)',
        animation: 'aurora2 34s ease-in-out infinite',
        willChange: 'transform',
      }} />

      {/* ── Blob 3 — deep purple, center-left ── */}
      <div style={{
        position: 'absolute',
        top: '30%', left: '15%',
        width: '50vw', height: '50vw',
        borderRadius: '50%',
        background: 'radial-gradient(circle at 50% 50%, rgba(147, 181, 30,0.13) 0%, rgba(147, 181, 30,0.04) 50%, transparent 72%)',
        filter: 'blur(110px)',
        animation: 'aurora3 22s ease-in-out infinite',
        willChange: 'transform',
      }} />

      {/* ── Blob 4 — lime, bottom-right ── */}
      <div style={{
        position: 'absolute',
        bottom: '-10%', right: '-5%',
        width: '55vw', height: '55vw',
        borderRadius: '50%',
        background: 'radial-gradient(circle at 55% 60%, rgba(108,198,211,0.16) 0%, rgba(108,198,211,0.04) 50%, transparent 72%)',
        filter: 'blur(95px)',
        animation: 'aurora4 38s ease-in-out infinite',
        willChange: 'transform',
      }} />

      {/* ── Blob 5 — cyan, bottom-left ── */}
      <div style={{
        position: 'absolute',
        bottom: '5%', left: '-8%',
        width: '45vw', height: '45vw',
        borderRadius: '50%',
        background: 'radial-gradient(circle at 45% 55%, rgba(246,244,245,0.13) 0%, rgba(246,244,245,0.03) 50%, transparent 70%)',
        filter: 'blur(105px)',
        animation: 'aurora5 26s ease-in-out infinite',
        willChange: 'transform',
      }} />

      {/* ── Grid overlay ── */}
      <div className="grid-pattern" style={{ position: 'absolute', inset: 0 }} />

      {/* ── Radial vignette — keeps content readable ── */}
      <div style={{
        position: 'absolute',
        inset: 0,
        background: 'radial-gradient(ellipse 90% 80% at 50% 50%, transparent 30%, rgba(42,10,20,0.55) 100%)',
      }} />
    </div>
  )
}
