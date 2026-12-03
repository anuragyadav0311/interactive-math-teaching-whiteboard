/**
 * Keyboard bypass for the repeated navigation and header controls.
 *
 * Visually hidden until focused, then pinned to the top-left so a sighted
 * keyboard user can see it. The target (`#main-content`) carries
 * `tabIndex={-1}` on each page's `<main>` so the browser moves focus, not just
 * the scroll position — otherwise the next Tab would jump back to the nav.
 */
export function SkipLink() {
  return (
    <a className="skip-link" href="#main-content">
      Skip to main content
    </a>
  )
}
