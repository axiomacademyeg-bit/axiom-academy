/* Site-wide backdrop: burgundy ruled paper with the teal margin line. */
export default function Background() {
  return (
    <div
      aria-hidden
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 0,
        pointerEvents: 'none',
        background: '#1C1C1C',
        backgroundImage:
          'repeating-linear-gradient(to bottom, transparent 0 31px, rgba(246,244,245,0.06) 31px 32px)',
      }}
    >
      <div style={{ position: 'absolute', inset: 0, overflow: 'hidden' }}>
        <div className="blob blob-a" />
        <div className="blob blob-b" />
        <div className="blob blob-c" />
      </div>
      <div
        style={{
          position: 'absolute',
          top: 0,
          bottom: 0,
          left: 'clamp(16px, 5vw, 72px)',
          width: 2,
          background: 'rgba(108,198,211,0.35)',
        }}
      />
      <div
        style={{
          position: 'absolute',
          inset: 0,
          background: 'radial-gradient(ellipse 100% 80% at 50% 40%, transparent 40%, rgba(26,6,12,0.55) 100%)',
        }}
      />
    </div>
  )
}
