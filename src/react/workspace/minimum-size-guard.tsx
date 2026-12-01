import { useEffect, useState, type ReactNode } from 'react'

const MIN_WIDTH = 900
const MIN_HEIGHT = 600

interface MinimumSizeGuardProps {
  children: ReactNode
}

export function MinimumSizeGuard({ children }: MinimumSizeGuardProps): ReactNode {
  const [tooSmall, setTooSmall] = useState(() =>
    typeof window === 'undefined'
      ? false
      : window.innerWidth < MIN_WIDTH || window.innerHeight < MIN_HEIGHT,
  )

  useEffect(() => {
    function onResize(): void {
      setTooSmall(
        window.innerWidth < MIN_WIDTH || window.innerHeight < MIN_HEIGHT,
      )
    }
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [])

  if (tooSmall) {
    return (
      <div
        className="canvasforge-minimum-size-guard"
        data-canvasforge-region="minimum-size-guard"
        role="status"
      >
        <p>
          This workspace requires a viewport of at least {MIN_WIDTH} x{' '}
          {MIN_HEIGHT} pixels.
        </p>
      </div>
    )
  }

  return children
}
