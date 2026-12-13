/**
 * Wheel-to-zoom conversion shared by the 2D plot and the 3D scene.
 *
 * Both graphs are windows on a mathematical object, so a wheel gesture should
 * mean the same thing in either one: one mouse notch is one 12% step, and a
 * trackpad gesture — many small pixel deltas — accumulates to the same travel
 * however the browser splits it into events. `deltaMode` is honoured because
 * Firefox reports lines and some devices report pages rather than pixels.
 */

/** A standard mouse-wheel notch, in the pixels `WheelEvent.deltaY` reports. */
export const WHEEL_NOTCH_PX = 100

/**
 * Zoom factor for a single wheel event.
 *
 * A mouse notch is still one 12% step, the feel the earlier build had. A
 * trackpad reports a gesture as many small pixel deltas, and giving each of
 * them a full step is what makes the plot lurch; the factor is therefore
 * exponential in the normalised delta, so however a gesture is split into
 * events it accumulates to the same zoom. `deltaMode` 1 (lines, Firefox) and 2
 * (pages) are converted to pixels first, and one event's travel is capped so a
 * single flung page-scroll cannot jump the camera across its whole range.
 */
export function wheelZoomFactor(deltaY: number, deltaMode = 0, viewportHeight = 800): number {
  const units = deltaMode === 1 ? 16 : deltaMode === 2 ? Math.max(1, viewportHeight) : 1
  const delta = Math.max(-400, Math.min(400, deltaY * units))
  return Math.exp(delta * (Math.log(1.12) / WHEEL_NOTCH_PX))
}

/**
 * Orbit travel for a pointer drag, in radians per pixel.
 *
 * The rate is a fraction of the viewport, not a constant: dragging across the
 * whole card turns the camera by the same angle whether the card is 320 px wide
 * or filling a projector, and whether the board is zoomed to 50% or 200%. A
 * fixed radians-per-pixel made a small card feel sluggish and an expanded one
 * spin away, and reacted differently again at every board zoom. The floor keeps
 * a very narrow card from becoming hypersensitive.
 */
export function orbitRadiansPerPixel(axisPixels: number): number {
  return (Math.PI * 1.2) / Math.max(240, axisPixels)
}
