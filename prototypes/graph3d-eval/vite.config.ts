import { defineConfig } from 'vite'

export default defineConfig({
  server: {
    fs: {
      // The prototype imports the real parser from frontend/src/graph.
      allow: ['..', '../..'],
    },
  },
  build: {
    target: 'es2022',
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('node_modules/three')) return 'three'
          if (
            id.includes('node_modules/mathbox') ||
            id.includes('node_modules/threestrap') ||
            id.includes('node_modules/shadergraph')
          ) {
            return 'mathbox'
          }
          if (id.includes('node_modules')) return 'vendor'
          return undefined
        },
      },
    },
  },
})
