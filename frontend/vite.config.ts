import react from '@vitejs/plugin-react'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { defineConfig, type Plugin } from 'vite'
import { ROUTE_DEFINITIONS, ROUTE_PATHS } from './src/router/routePaths.ts'
import { PAGE_META, type PageMeta } from './src/router/pageMeta.ts'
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
        localCompanion: process.env.VITE_INKPLOT_ASSISTANCE_UI === '1' && process.env.VITE_INKPLOT_LOCAL_COMPANION === '1',
      })
      return html.replace(
        '</head>',
        `  <meta http-equiv="Content-Security-Policy" content="${policy}" />\n  </head>`,
      )
    },
  }
}

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
}

/**
 * Rewrites one built document so it names its own page: title, description and a
 * readable heading for readers without JavaScript. Everything after `<title>` is
 * the same app shell, so hydration still owns the live page.
 */
function routeDocument(shell: string, meta: PageMeta): string {
  const withHead = shell
    .replace(/<title>[\s\S]*?<\/title>/, `<title>${escapeHtml(meta.title)}</title>`)
    .replace(
      '</head>',
      `    <meta name="description" content="${escapeHtml(meta.description)}" />\n  </head>`,
    )
  return withHead.replace(
    '<div id="root"></div>',
    `<div id="root"></div>
    <noscript>
      <main>
        <h1>${escapeHtml(meta.heading)}</h1>
        <p>${escapeHtml(meta.blurb)}</p>
        <p><a href="${ROUTE_PATHS.login}">Sign in to InkPlot</a> to use the shared whiteboard.</p>
      </main>
    </noscript>`,
  )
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
 *
 * Each emitted page carries its own title, description and heading (`PAGE_META`),
 * so the pages are distinct documents rather than six copies of the landing page.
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
      const shell = await readFile(resolve(outDir, 'index.html'), 'utf8')
      const home = routeDocument(shell, PAGE_META.home)
      await writeFile(resolve(outDir, 'index.html'), home)
      const pages = ROUTE_DEFINITIONS.filter(
        (route) => route.path !== '/' && !route.path.includes(':'),
      )
      for (const route of pages) {
        const meta = PAGE_META[route.name as keyof typeof PAGE_META]
        const document = routeDocument(shell, meta)
        // Two names for the same page: `<route>/index.html` for servers that
        // resolve directories (`/login/`, `try_files $uri/`), and
        // `<route>.html` for resolvers that append the extension, so the exact
        // linked URL `/login` also serves this page's own document instead of
        // the single-page fallback.
        for (const target of [
          resolve(outDir, route.path.slice(1), 'index.html'),
          resolve(outDir, `${route.path.slice(1)}.html`),
        ]) {
          await mkdir(dirname(target), { recursive: true })
          await writeFile(target, document)
        }
      }
      await writeFile(resolve(outDir, '404.html'), home)
    },
  }
}

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), cspMetaPlugin(), staticRoutePagesPlugin()],
})
