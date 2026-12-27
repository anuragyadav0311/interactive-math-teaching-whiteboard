import type { ReactNode } from 'react'

/**
 * The application's one icon family.
 *
 * Every glyph in the chrome resolves through this component so stroke weight,
 * optical size and alignment stay identical across the toolbar, the graph cards
 * and the editors. The shapes are drawn on the same 24px grid with a 1.75
 * stroke, which reads correctly at the 14, 16 and 20px sizes used here.
 *
 * Text glyphs (`✕`, `⠿`, `⚠`) used to stand in for icons; they inherit the
 * font's weight and baseline, so they never lined up with the SVG buttons
 * beside them. Nothing in the chrome uses a character as an icon any more.
 */
export type IconName =
  | 'menu'
  | 'grip'
  | 'close'
  | 'warning'
  | 'info'
  | 'check'
  | 'chevronDown'
  | 'more'
  | 'eye'
  | 'eyeOff'
  | 'copy'
  | 'arrowUp'
  | 'arrowDown'
  | 'trash'
  | 'plus'
  | 'minus'
  | 'expand'
  | 'collapse'
  | 'reset'
  | 'undo'
  | 'redo'
  | 'fit'
  | 'zoomIn'
  | 'zoomOut'
  | 'viewTop'
  | 'viewFront'
  | 'viewSide'
  | 'viewIso'
  | 'projection'
  | 'share'
  | 'follow'
  | 'pen'
  | 'eraser'
  | 'function'
  | 'sigma'
  | 'laser'
  | 'graph'
  | 'highlighter'
  | 'pencil'
  | 'palette'
  | 'people'
  | 'hand'
  | 'cursor'
  | 'save'
  | 'practiceStudy'
  | 'inkSmoothing'

const ICONS: Record<IconName, ReactNode> = {
  menu: <path d="M5 6h14M5 12h14M5 18h14" />,
  cursor: <path d="M5 3l13 10-6 1-3 6z" />,
  grip: (
    <>
      <circle cx="9" cy="6" r="1.1" fill="currentColor" stroke="none" />
      <circle cx="15" cy="6" r="1.1" fill="currentColor" stroke="none" />
      <circle cx="9" cy="12" r="1.1" fill="currentColor" stroke="none" />
      <circle cx="15" cy="12" r="1.1" fill="currentColor" stroke="none" />
      <circle cx="9" cy="18" r="1.1" fill="currentColor" stroke="none" />
      <circle cx="15" cy="18" r="1.1" fill="currentColor" stroke="none" />
    </>
  ),
  close: <path d="M6 6l12 12M18 6L6 18" />,
  warning: (
    <>
      <path d="M12 4.5 21 19.5H3z" />
      <path d="M12 10v4.2M12 17.1v.1" />
    </>
  ),
  info: (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M12 11v5.2M12 8v.1" />
    </>
  ),
  check: <path d="m5 12.5 4.5 4.5L19 7.5" />,
  chevronDown: <path d="m6 9.5 6 6 6-6" />,
  more: (
    <>
      <circle cx="5.5" cy="12" r="1.3" fill="currentColor" stroke="none" />
      <circle cx="12" cy="12" r="1.3" fill="currentColor" stroke="none" />
      <circle cx="18.5" cy="12" r="1.3" fill="currentColor" stroke="none" />
    </>
  ),
  eye: (
    <>
      <path d="M2.5 12S6 5.8 12 5.8 21.5 12 21.5 12 18 18.2 12 18.2 2.5 12 2.5 12Z" />
      <circle cx="12" cy="12" r="2.7" />
    </>
  ),
  eyeOff: (
    <>
      <path d="M4 4.5l16 15" />
      <path d="M9.6 6.3A9.7 9.7 0 0 1 12 6c6 0 9.5 6 9.5 6a17 17 0 0 1-3.2 3.8M6.4 8.1A17 17 0 0 0 2.5 12S6 18 12 18a9.8 9.8 0 0 0 3.4-.6" />
      <path d="M10 10.2a2.7 2.7 0 0 0 3.7 3.8" />
    </>
  ),
  copy: (
    <>
      <rect x="9" y="9" width="11" height="11" rx="2" />
      <path d="M15 9V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v7a2 2 0 0 0 2 2h3" />
    </>
  ),
  arrowUp: <path d="M12 19V5m0 0-6 6m6-6 6 6" />,
  arrowDown: <path d="M12 5v14m0 0 6-6m-6 6-6-6" />,
  trash: (
    <>
      <path d="M4 7h16M9.5 4.5h5M6.5 7l.8 12.1A1.9 1.9 0 0 0 9.2 21h5.6a1.9 1.9 0 0 0 1.9-1.9L17.5 7" />
      <path d="M10.5 11v6M13.5 11v6" />
    </>
  ),
  plus: <path d="M12 5v14M5 12h14" />,
  minus: <path d="M5 12h14" />,
  expand: <path d="M9 4H4v5M15 4h5v5M15 20h5v-5M9 20H4v-5" />,
  collapse: <path d="M4 9h5V4M20 9h-5V4M20 15h-5v5M4 15h5v5" />,
  reset: (
    <>
      <path d="M4.5 12a7.5 7.5 0 1 0 2.4-5.5" />
      <path d="M4.5 5v4.2h4.2" />
    </>
  ),
  undo: (
    <>
      <path d="M4.5 9.5h9.2a5.4 5.4 0 0 1 0 10.8h-3.4" />
      <path d="m8.7 5.3-4.2 4.2 4.2 4.2" />
    </>
  ),
  redo: (
    <>
      <path d="M19.5 9.5h-9.2a5.4 5.4 0 0 0 0 10.8h3.4" />
      <path d="m15.3 5.3 4.2 4.2-4.2 4.2" />
    </>
  ),
  fit: (
    <>
      <path d="M4 8V4h4M20 8V4h-4M4 16v4h4M20 16v4h-4" />
      <rect x="8.5" y="8.5" width="7" height="7" rx="1" />
    </>
  ),
  zoomIn: (
    <>
      <circle cx="10.8" cy="10.8" r="6.3" />
      <path d="m15.4 15.4 4.1 4.1M10.8 8.3v5M8.3 10.8h5" />
    </>
  ),
  zoomOut: (
    <>
      <circle cx="10.8" cy="10.8" r="6.3" />
      <path d="m15.4 15.4 4.1 4.1M8.3 10.8h5" />
    </>
  ),
  // Accentuate the face the camera is aligned with; the lighter sides give
  // orientation without making all three orthographic glyphs look identical.
  viewTop: (
    <>
      <path d="M3 8v8l9 5 9-5V8M12 13v8" opacity=".45" />
      <path d="M12 3 21 8l-9 5-9-5z" fill="currentColor" fillOpacity=".23" />
    </>
  ),
  viewFront: (
    <>
      <path d="M3 8l9-5 9 5v8l-9 5M12 13l9-5" opacity=".45" />
      <path d="M3 8l9 5v8l-9-5z" fill="currentColor" fillOpacity=".23" />
    </>
  ),
  viewSide: (
    <>
      <path d="M21 8l-9-5-9 5v8l9 5M3 8l9 5" opacity=".45" />
      <path d="M21 8l-9 5v8l9-5z" fill="currentColor" fillOpacity=".23" />
    </>
  ),
  viewIso: (
    <>
      <path d="M12 3 21 8v8l-9 5-9-5V8z" />
      <path d="M3 8l9 5 9-5M12 13v8" />
    </>
  ),
  projection: (
    <>
      <path d="M3 17.5 9 6l6 11.5z" />
      <path d="M15 6h6v11.5h-6z" strokeDasharray="2.4 2.2" />
    </>
  ),
  share: (
    <>
      <circle cx="17.5" cy="6" r="2.6" />
      <circle cx="6.5" cy="12" r="2.6" />
      <circle cx="17.5" cy="18" r="2.6" />
      <path d="m8.9 10.7 6.2-3.4M8.9 13.3l6.2 3.4" />
    </>
  ),
  follow: (
    <>
      <circle cx="12" cy="12" r="3" />
      <path d="M12 3.5v3M12 17.5v3M3.5 12h3M17.5 12h3" />
    </>
  ),
  pen: (
    <>
      <path d="M4 20.5 5 16l10.2-10.2a2.1 2.1 0 0 1 3 3L8 19z" />
      <path d="m13.6 7.4 3 3" />
    </>
  ),
  eraser: (
    <>
      <path d="m7 20.5-3.9-3.9a2.2 2.2 0 0 1 0-3.1l9.1-9.1a2.2 2.2 0 0 1 3.1 0l5.2 5.2a2.2 2.2 0 0 1 0 3.1L13 20.5" />
      <path d="M20.5 20.5H7" />
      <path d="m5.2 11.2 8.4 8.4" />
    </>
  ),
  function: <path d="M16 4.8h-2.6a2 2 0 0 0-2 2V19M8.6 11.4h6.2" />,
  sigma: <path d="M18 5.4H7.4l5.8 6.6-5.8 6.6H18" />,
  laser: (
    <>
      <path d="m5 20 11-11 3 3L8 23zM14 11l3 3M18 2v4M16 4h4M8 4v4M6 6h4M20 17v4M18 19h4" />
    </>
  ),
  graph: (
    <>
      <path d="M4 4v16h16" />
      <path d="M7 16c2.6-6.4 6.2-7.8 13-6.4" />
    </>
  ),
  highlighter: (
    <>
      <path d="m14.6 3.4 5.4 5.4-9.6 9.6-5.9 1.5 1.5-5.9z" />
      <path d="M4 21.4h8.2" />
    </>
  ),
  pencil: (
    <>
      <path d="M4 20.5h4.2L20 8.7a2 2 0 0 0 0-2.8l-1.9-1.9a2 2 0 0 0-2.8 0L3.5 15.8z" />
      <path d="M14.5 5.6 18.4 9.5" />
    </>
  ),
  palette: (
    <>
      <path d="M12 3.5a8.5 8.5 0 1 0 0 17c1.5 0 2.2-.9 2.2-2 0-1-.7-1.6-.7-2.5 0-1 .8-1.7 1.9-1.7h1.4a3.7 3.7 0 0 0 3.7-3.7c0-3.9-3.8-7.1-8.5-7.1Z" />
      <circle cx="8" cy="10" r="1.1" fill="currentColor" stroke="none" />
      <circle cx="11.5" cy="7.4" r="1.1" fill="currentColor" stroke="none" />
      <circle cx="15.3" cy="9.4" r="1.1" fill="currentColor" stroke="none" />
    </>
  ),
  people: (
    <>
      <circle cx="9.5" cy="8.5" r="3.2" />
      <path d="M3.5 19.5c0-3.1 2.7-5.3 6-5.3s6 2.2 6 5.3" />
      <path d="M16 5.6a3 3 0 0 1 0 5.8M17.4 14.6c2 .5 3.4 2.2 3.4 4.4" />
    </>
  ),
  hand: (
    <>
      <path d="M8.5 11V5.8a1.6 1.6 0 0 1 3.2 0V11m0-1.2a1.6 1.6 0 0 1 3.2 0v1.6m0-.6a1.6 1.6 0 0 1 3.1 0v4.6a5.6 5.6 0 0 1-5.6 5.6h-.9a5 5 0 0 1-3.6-1.5L5.3 16a1.7 1.7 0 0 1 2.4-2.4l.8.8" />
    </>
  ),
  practiceStudy: (
    <>
      <path d="M12 19.5c-2-1.6-4.8-2.3-9.1-2.1V5.6c4.3-.2 7.1.6 9.1 2.3v11.6Zm0 0c2-1.6 4.8-2.3 9.1-2.1v-6.2" />
      <path d="M17.4 3.1q.594 2.706 3.3 3.3-2.706.594-3.3 3.3-.594-2.706-3.3-3.3 2.706-.594 3.3-3.3Z" />
    </>
  ),
  inkSmoothing: (
    <>
      <path d="M3.5 20.4 6 11.6l5.4-4.1 5.1 5.1-4.2 5.5-8.8 2.3Zm.2-.3 5.5-5.5" />
      <path d="M18.2 2.4q.594 2.706 3.3 3.3-2.706.594-3.3 3.3-.594-2.706-3.3-3.3 2.706-.594 3.3-3.3Z" />
    </>
  ),
  save: (
    <>
      <path d="M5 3.5h11L20.5 8v12.5h-15z" />
      <path d="M8.5 3.5v5h6v-5M8 20.5v-5.8h8v5.8" />
    </>
  ),
}

interface IconProps {
  name: IconName
  size?: number
  className?: string
  /** When given, the icon is exposed as an image with this accessible name. */
  title?: string
}

export function Icon({ name, size = 16, className, title }: IconProps) {
  return (
    <svg
      className={className ? `icon ${className}` : 'icon'}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.75}
      strokeLinecap="round"
      strokeLinejoin="round"
      role={title ? 'img' : undefined}
      aria-hidden={title ? undefined : true}
      focusable="false"
    >
      {title ? <title>{title}</title> : null}
      {ICONS[name]}
    </svg>
  )
}
