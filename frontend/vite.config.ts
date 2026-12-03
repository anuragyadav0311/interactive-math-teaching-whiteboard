import react from '@vitejs/plugin-react'
import { defineConfig, type Plugin } from 'vite'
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

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), cspMetaPlugin()],
})
