// Six visible board views plus two slots reserved for an editor or full-screen
// view. Sequential PDF export uses a separate short-lived renderer.
export const BOARD_CONTEXT_LIMIT = 6
export const LIVE_CONTEXT_LIMIT = 8
type Entry = { priority: boolean; grant: () => void; active: boolean }

/** A cancellation-safe admission queue is independent of WebGL and testable. */
export class ContextSlots {
  private entries = new Set<Entry>()

  private fill() {
    let active = [...this.entries].filter(entry => entry.active).length
    const pending = [...this.entries].filter(entry => !entry.active)
    pending.sort((a, b) => Number(b.priority) - Number(a.priority))
    for (const entry of pending) {
      if (active >= (entry.priority ? LIVE_CONTEXT_LIMIT : BOARD_CONTEXT_LIMIT)) continue
      entry.active = true
      active += 1
      entry.grant()
    }
  }

  request(priority: boolean, grant: () => void): () => void {
    const entry = { priority, grant, active: false }
    this.entries.add(entry)
    this.fill()
    return () => {
      this.entries.delete(entry)
      this.fill()
    }
  }
}
export const sceneContextSlots = new ContextSlots()
