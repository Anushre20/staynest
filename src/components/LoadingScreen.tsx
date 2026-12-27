export default function LoadingScreen({ label = 'Loading…', full = false }: { label?: string; full?: boolean }) {
  return (
    <div className={`loading-screen${full ? ' full' : ''}`} role="status" aria-live="polite">
      <span className="spinner dark spinner-lg" aria-hidden="true" />
      <p>{label}</p>
    </div>
  )
}
