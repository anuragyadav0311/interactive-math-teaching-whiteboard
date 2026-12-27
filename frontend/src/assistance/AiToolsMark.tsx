/** Owner-selected Y (Chalkboard roman). Optically adjusted vector outlines, not
 * a font-dependent text label. At the 16px toolbar size, 1.5 viewBox units
 * form a 1px stroke and the doubled diagonal has more breathing room. */
export function AiToolsMark({size=16}:{size?:number}){
  return <svg className="icon" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false" data-ai-tools-mark>
    <path d="M1.0 20.25h5M3.25 20.25 7.75 5.25H10.5L14.9 20.25M10.8 20.25h4.9M7.75 5.25l4.5 15M5.15 14.25h5.3"/>
    <path d="M17.25 5.25c1.6.28 3.5.28 5.25 0M18.75 5.5v14.5M21.75 5.5v14.5M17.25 20.25c1.6-.28 3.5-.28 5.25 0"/>
  </svg>
}
