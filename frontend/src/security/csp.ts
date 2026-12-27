/**
 * Content-Security-Policy for the single-page app.
 *
 * Every allowance below was measured against the production bundle rather than
 * guessed, and each one is here because removing it breaks the whiteboard:
 *
 * - `worker-src blob: data:` - Excalidraw's image pipeline
 *   (`image-blob-reduce`) constructs workers from blob and data URLs.
 * - `script-src 'self' blob:` - the main bundle creates module workers from
 *   blob URLs, which older engines still validate against script-src.
 * - `script-src 'wasm-unsafe-eval'` - Excalidraw's image pipeline compiles a
 *   WebAssembly codec when decoding pasted images. This permits WASM only; it
 *   does **not** permit `eval()` or `new Function()`, which stay blocked.
 * - `style-src 'unsafe-inline'` - Excalidraw injects <style> elements at runtime
 *   (5 call sites in the built bundle). There is no nonce/hash path for it.
 * - `font-src data:` - MathLive embeds its woff2 faces as `data:font/woff2`
 *   URLs inside the JS chunk.
 * - `font-src https://esm.sh` - Excalidraw 0.18 resolves its handwriting/UI
 *   fonts to `https://esm.sh/@excalidraw/excalidraw@<ver>/dist/prod/fonts/...`
 *   and always appends that CDN as a fallback. Verified in a real browser: with
 *   the origin blocked, every font request fails and text renders in a fallback
 *   face. Self-hosting was attempted first; the library ignores
 *   `EXCALIDRAW_ASSET_PATH` for these font URLs, so the CDN must be allowed.
 * - `img-src blob: data:` - pasted images and canvas exports.
 * - `connect-src` - the API origin plus its WebSocket form.
 *
 * Deliberately absent: `unsafe-eval`. The bundle contains no `eval(` or
 * `new Function`, so scripts never need it.
 *
 * `frame-ancestors` cannot be delivered through a <meta> tag; it must come from
 * the HTTP response header at the edge (the API already sends it).
 */

export interface CspOptions {
  apiUrl: string
  localCompanion?: boolean
}

export function buildContentSecurityPolicy({ apiUrl, localCompanion = false }: CspOptions): string {
  let httpOrigin: string
  try {
    httpOrigin = new URL(apiUrl).origin
  } catch {
    httpOrigin = 'http://localhost:8000'
  }
  const wsOrigin = httpOrigin.replace(/^http/i, 'ws')

  return [
    "default-src 'self'",
    "script-src 'self' blob: 'wasm-unsafe-eval'",
    "worker-src 'self' blob: data:",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self' data: https://esm.sh",
    `connect-src 'self' ${httpOrigin} ${wsOrigin}${localCompanion ? " http://127.0.0.1:17643" : ""}`,
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'self'",
  ].join('; ')
}
