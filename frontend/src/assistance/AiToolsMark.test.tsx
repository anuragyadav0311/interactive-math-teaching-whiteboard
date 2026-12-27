import { describe,it,expect } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { AiToolsMark } from './AiToolsMark.tsx'
import { readFileSync } from 'node:fs'
import { InspectorFrame } from '../components/Inspector/InspectorFrame.tsx'
import { Icon } from '../components/ui/Icon.tsx'
const yPaths=['M1.0 20.25h5M3.25 20.25 7.75 5.25H10.5L14.9 20.25M10.8 20.25h4.9M7.75 5.25l4.5 15M5.15 14.25h5.3','M17.25 5.25c1.6.28 3.5.28 5.25 0M18.75 5.5v14.5M21.75 5.5v14.5M17.25 20.25c1.6-.28 3.5-.28 5.25 0']
const noop=()=>{}
describe('owner-selected exact vector Y AI mark',()=>{
  it('keeps the approved serif vector paths, optical weight, native 16px grid and decorative accessibility',()=>{
    const mark=renderToStaticMarkup(<AiToolsMark/>);
    for(const d of yPaths)expect(mark).toContain(`d="${d}"`)
    for(const value of ['width="16"','height="16"','viewBox="0 0 24 24"','stroke="currentColor"','stroke-width="1.5"','aria-hidden="true"','focusable="false"','fill="none"'])expect(mark).toContain(value)
    expect(mark.match(/<path /g)).toHaveLength(2);expect(mark).not.toContain('<text')
  })
  it('pins the private inspector mask to identical Y paths at 17px, while leaving normal inspector glyphs unchanged',()=>{
    const props={title:'AI tools',tabs:[{id:'tools',label:'Tools'}],active:'tools',onTab:noop,onClose:noop,children:<p>Private panel</p>}
    const css=readFileSync(new URL('./workspace.css',import.meta.url),'utf8');
    const rule=css.match(/\.workspace-inspector-frame:has\(\.assist-workspace\) \.workspace-inspector-glyph::before\{[^\n]+/g)?.[0]??'';
    expect(rule).toContain('width:17px;height:17px;background:currentColor');const mask=decodeURIComponent(rule.split('data:image/svg+xml,')[1]?.split('")')[0]??'');
    expect(mask).toContain("stroke-width='1.5'");expect(mask).toContain("viewBox='0 0 24 24'");for(const d of yPaths)expect(mask).toContain(`d='${d}'`);expect(mask.match(/<path /g)).toHaveLength(2);
    expect(css).toContain('.workspace-inspector-frame:has(.assist-workspace) .workspace-inspector-glyph svg{display:none}');
    const ordinary=renderToStaticMarkup(<InspectorFrame {...props} title="Equation" kind="Equation"/>);expect(ordinary).toContain('M16 4.8h-2.6');expect(ordinary).not.toContain('data-ai-tools-mark');expect(ordinary).not.toContain(yPaths[0])
  })
  it('keeps the separately approved D study-book and A insight-nib vectors intact',()=>{
    const book=renderToStaticMarkup(<Icon name="practiceStudy" size={16}/>),nib=renderToStaticMarkup(<Icon name="inkSmoothing" size={16}/>);
    expect(book).toContain('d="M12 19.5c-2-1.6-4.8-2.3-9.1-2.1V5.6c4.3-.2 7.1.6 9.1 2.3v11.6Zm0 0c2-1.6 4.8-2.3 9.1-2.1v-6.2"');
    expect(nib).toContain('d="M3.5 20.4 6 11.6l5.4-4.1 5.1 5.1-4.2 5.5-8.8 2.3Zm.2-.3 5.5-5.5"');
    expect(book).toContain('stroke-width="1.75"');expect(nib).toContain('stroke-width="1.75"');expect(book).not.toContain('data-ai-tools-mark');expect(nib).not.toContain('data-ai-tools-mark');
  })
})
