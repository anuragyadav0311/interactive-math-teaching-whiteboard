import { useTheme } from '../../store/useTheme.ts'
import GradientASCII from './GradientASCII.tsx'
import './PageBackdrop.css'

/**
 * The ASCII gradient field, used as the app's single page backdrop.
 *
 * It is mounted **once**, in `App`, behind every page — not per page. Two mounts
 * would mean two WebGL contexts, two shader compilations and two animation loops
 * competing for the same GPU, and the pages would drift apart the moment one of
 * them was tuned differently.
 *
 * It is decorative only: `aria-hidden`, `pointer-events: none`, and nothing on
 * the page depends on it rendering. The CSS behind it already paints the same
 * gradient, so the page looks finished before the first WebGL frame and still
 * looks right if WebGL is unavailable.
 */

const DARK_COLORS = ['#0b1120', '#1e1b4b', '#3730a3', '#818cf8']
// Light: the periwinkle ramp from the component's own light-mode example, which
// reads as a soft blue-lilac wash behind a white card.
const LIGHT_COLORS = ['#798efe', '#e8f0ff', '#b4b5ff', '#7c9bfb']

export function PageBackdrop({ soft = false }: { soft?: boolean }) {
  const { theme } = useTheme()
  const dark = theme === 'dark'
  // Working pages keep the same horizon field but at a lower intensity so the
  // board, rows and dialogs lead the eye.
  const glyphOpacity = dark ? (soft ? 0.32 : 0.48) : (soft ? 0.2 : 0.34)
  const ink = dark ? (soft ? 0.55 : 0.72) : (soft ? 0.34 : 0.46)
  const glow = dark ? (soft ? 0.14 : 0.24) : (soft ? 0.06 : 0.12)

  return (
    <div className={soft ? 'page-backdrop is-soft' : 'page-backdrop'} aria-hidden="true">
      <GradientASCII
        colors={dark ? DARK_COLORS : LIGHT_COLORS}
        // `lightMode` flips the glyph inking: dark ink on a pale page, light ink
        // on a dark one. Without it the light theme renders almost invisible.
        lightMode={!dark}
        shape="horizon"
        characters=" =+xX0S8#@"
        cellSize={20}
        density={dark ? 0.62 : 0.68}
        glyphOpacity={glyphOpacity}
        ink={ink}
        glow={glow}
        gradientOpacity={soft ? (dark ? 0.82 : 0.72) : 0.92}
        softness={0.55}
        // Enough fill to carry the gradient down the page, but not so much that
        // the horizon flattens into a plain wash: the arch is the shape that
        // makes this look like a horizon rather than a gradient.
        fill={0.42}
        speed={0.55}
        flicker={0.12}
        grain={0.05}
        variation={0.35}
        // No reveal animation: the field is at full strength on the first frame,
        // so nothing "appears" a second after load.
        intro={false}
        // A backdrop must not compete with the page for pointer events.
        mouseInteraction={false}
        clickEffect="none"
        // 30 fps at CSS resolution: invisible for a slow field, and it keeps the
        // full-screen composite pass a quarter of what DPR 2 would cost.
        maxFps={30}
        maxPixelRatio={1}
        quality="auto"
      />
    </div>
  )
}
