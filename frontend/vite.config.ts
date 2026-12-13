import react from '@vitejs/plugin-react'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { defineConfig, type Plugin } from 'vite'
import { ROUTE_DEFINITIONS } from './src/router/routePaths.ts'
import { buildContentSecurityPolicy } from './src/security/csp.ts'

/**
 * Injects the SPA Content-Security-Policy into the production HTML.
 *
 * Opt-in via `VITE_CSP=1` so it can be enabled after a browser smoke test rather
 * than silently breaking the whiteboard on a deploy. The dev server is untouched
 * (HMR needs its own websocket and inline injections).
 */
function cspMetaPlugin(): Plugin {
  return {
    name: 'inject-csp-meta',
    apply: 'build',
    transformIndexHtml(html: string) {
      if (process.env.VITE_CSP !== '1') return html
      const policy = buildContentSecurityPolicy({
        apiUrl: process.env.VITE_API_URL ?? 'http://localhost:8000',
      })
      return html.replace(
        '</head>',
        `  <meta http-equiv="Content-Security-Policy" content="${policy}" />\n  </head>`,
      )
    },
  }
}

/**
 * Writes one real page per static route into the build output.
 *
 * The app is a single-page application, so every internal link (`/login`,
 * `/join`, …) used to exist only after the client router resolved it. On a host
 * that serves the build as plain files a deep link was a 404. Emitting
 * `<route>/index.html` from the built index makes each linked page exist in the
 * build itself, and `404.html` covers dynamic room and invitation links on hosts
 * that use it as the fallback. Paths come from `ROUTE_DEFINITIONS`, so a route
 * cannot be linked without existing here.
 */
function staticRoutePagesPlugin(): Plugin {
  let outDir = 'dist'
  return {
    name: 'emit-static-route-pages',
    apply: 'build',
    configResolved(config) {
      outDir = config.build.outDir
    },
    async writeBundle() {
      const entry = await readFile(resolve(outDir, 'index.html'), 'utf8')
      const pages = ROUTE_DEFINITIONS.map((route) => route.path).filter(
        (path) => path !== '/' && !path.includes(':'),
      )
      for (const page of pages) {
        const target = resolve(outDir, page.slice(1), 'index.html')
        await mkdir(dirname(target), { recursive: true })
        await writeFile(target, entry)
      }
      await writeFile(resolve(outDir, '404.html'), entry)
    },
  }
}

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), cspMetaPlugin(), staticRoutePagesPlugin()],
})
