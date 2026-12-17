/**
 * Theme palettes for the 3D plot furniture.
 *
 * WebGL cannot read CSS variables (B-16), so the canvas resolves the active app
 * theme to these values and pushes them into the renderer. Stored curve and
 * surface colours are never touched: only axes, grid, labels and background.
 *
 * Kept free of Three.js imports so the 3D viewport can read it without pulling
 * the lazy-loaded renderer chunk into the main bundle.
 */
export interface Scene3DPalette {
  background: number
  axis: number
  grid: number
  label: string
  origin: number
}

export const SCENE3D_LIGHT_PALETTE: Scene3DPalette = {
  background: 0xf8f9fb,
  axis: 0x606775,
  grid: 0xdfe2e9,
  label: '#606775',
  origin: 0x20232d,
}

export const SCENE3D_DARK_PALETTE: Scene3DPalette = {
  background: 0x17191e,
  axis: 0xa0a5b2,
  grid: 0x353842,
  label: '#a0a5b2',
  origin: 0xeceef4,
}

export function scene3dPaletteFor(theme: 'light' | 'dark'): Scene3DPalette {
  return theme === 'dark' ? SCENE3D_DARK_PALETTE : SCENE3D_LIGHT_PALETTE
}
