import { useEffect, useState, type RefObject } from 'react'

export interface MathRailPlacement {
  /** Offset from the wrapper's origin, in pixels. */
  left: number
  top: number
  /** True when the rail had to sit under the island instead of beside it. */
  compact: boolean
  /** False until the native island has been measured. */
  placed: boolean
}

/**
 * Docks the mathematics rail immediately beside Excalidraw's own floating
 * toolbar (M8.P2).
 *
 * The rail is our own element in our own tree: nothing is reparented, no vendor
 * API is used and no mutation observer watches the vendor DOM. It only reads the
 * island's box and returns an offset, so when Excalidraw moves or restyles its
 * toolbar the two still read as one shared top rail.
 *
 * When there is no room beside the island (narrow boards, split screens) the
 * rail drops directly under it and reports `compact`, so secondary actions move
 * into the rail's overflow menu instead of growing a second toolbar.
 */
export function useMathRail(railRef: RefObject<HTMLElement | null>): MathRailPlacement {
  const [placement, setPlacement] = useState<MathRailPlacement>({
    left: 0,
    top: 0,
    compact: false,
    placed: false,
  })

  useEffect(() => {
    let frame = 0
    let tries = 0
    let island: HTMLElement | null = null
    let islandObserver: ResizeObserver | null = null
    let hostObserver: ResizeObserver | null = null
    let settleTimers: number[] = []

    const place = () => {
      const rail = railRef.current
      if (!rail) return
      // The rail sits inside a zero-size, absolutely positioned wrapper; the
      // board column is that wrapper's own offset parent.
      const wrapper = rail.offsetParent as HTMLElement | null
      const column = (wrapper?.offsetParent as HTMLElement | null) ?? wrapper
      const origin = column?.getBoundingClientRect()
      if (!origin) return
      if (column && !hostObserver) {
        hostObserver = new ResizeObserver(() => schedule())
        hostObserver.observe(column)
      }
      if (!island?.isConnected) {
        // `.App-toolbar-container` is the full-width grid cell; the floating
        // island itself is `.App-toolbar`, so that is what we dock beside.
        island =
          Array.from(
            document.querySelectorAll<HTMLElement>('.App-toolbar-container .App-toolbar'),
          )
            .filter((node) => {
              const box = node.getBoundingClientRect()
              // The floating island is a centred pill, not a full-width bar.
              return box.width > 120 && box.width < 900 && box.top < 240 && box.height > 0
            })
            .sort((a, b) => b.getBoundingClientRect().width - a.getBoundingClientRect().width)[0] ??
          null
        if (island && !islandObserver) {
          islandObserver = new ResizeObserver(() => schedule())
          islandObserver.observe(island)
        }
      }
      if (!island) {
        // Pointer mode hides every vendor control, so there is no island to sit
        // beside. Readers must still reach the mathematics actions, so the rail
        // docks to the board's own top-left; writers wait a few seconds in case
        // the island mounts late, then fall back the same way rather than stay
        // invisible forever.
        const pointerMode = Boolean(column?.closest('.is-pointer-mode'))
        if (pointerMode || tries > 40) {
          const railWidth = rail.getBoundingClientRect().width
          setPlacement({
            left: 12,
            top: 16,
            compact: railWidth > origin.width - 24,
            placed: railWidth > 0,
          })
        }
        rail.dataset.railDebug = pointerMode ? 'pointer-mode' : 'no-island'
        return
      }
      const box = island.getBoundingClientRect()
      const railWidth = rail.getBoundingClientRect().width
      const gap = 12
      const beside = box.right + gap + railWidth <= origin.right - gap
      const top = beside ? box.top : box.bottom + 8
      const left = beside
        ? box.right + gap
        : Math.min(
            Math.max(origin.left + gap, box.left),
            Math.max(origin.left + gap, origin.right - railWidth - gap),
          )
      setPlacement({
        left: Math.round(left - origin.left),
        top: Math.round(top - origin.top),
        compact: !beside,
        placed: true,
      })
    }

    function schedule() {
      cancelAnimationFrame(frame)
      for (const id of settleTimers) window.clearTimeout(id)
      // Excalidraw re-centres its island a frame or two after the column
      // resizes, so one measurement can catch it mid-move (measured: a 22 px
      // error after the roster toggled). Measure across a short settle window.
      settleTimers = [0, 120, 300].map((delay) => window.setTimeout(place, delay))
    }

    // Excalidraw mounts its island well after the wrapper's first paint on a
    // cold load, so poll at a steady, cheap interval until it has been seen.
    const poll = window.setInterval(() => {
      tries += 1
      place()
      if (tries > 300 || island) {
        window.clearInterval(poll)
      }
    }, 120)
    place()

    window.addEventListener('resize', schedule)

    return () => {
      cancelAnimationFrame(frame)
      window.clearInterval(poll)
      for (const id of settleTimers) window.clearTimeout(id)
      window.removeEventListener('resize', schedule)
      islandObserver?.disconnect()
      hostObserver?.disconnect()
    }
  }, [railRef])

  return placement
}
