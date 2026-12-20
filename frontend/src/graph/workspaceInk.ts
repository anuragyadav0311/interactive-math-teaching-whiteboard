/**
 * The native palette's neutral swatch is stored as #1e1e1e in both themes.
 * Excalidraw paints it light in dark mode, but the graph SVGs are outside its
 * filtered canvas. Match the swatch for live ink without changing stored
 * colours, literal palette choices, or the light-paper export.
 */
export function workspaceInk(color: string): string {
  return color.toLowerCase() === '#1e1e1e' ? 'var(--workspace-neutral-ink, #1e1e1e)' : color
}
