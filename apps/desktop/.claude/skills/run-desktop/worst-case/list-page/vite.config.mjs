import { createRequire } from 'node:module'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const desk = resolve(here, '../../../../..')
const require = createRequire(resolve(desk, 'package.json'))
const { default: tailwindcss } = await import(require.resolve('@tailwindcss/vite'))
const { default: react } = await import(require.resolve('@vitejs/plugin-react'))

// The page is served from the renderer's own root, so Tailwind reads the same classes and the
// same index.css as the app. It is an entry of this server only: the app's build never sees it.
const page = {
  name: 'worst-list-page',
  configureServer(server) {
    server.middlewares.use(async (req, res, next) => {
      if (new URL(req.url, 'http://x').pathname !== '/') return next()
      const html = `<!doctype html><html lang="es" data-theme="dark"><head><meta charset="utf-8"><title>Filas, peor caso</title></head><body><div id="root"></div><script type="module" src="/@fs${here}/main.tsx"></script></body></html>`
      res.setHeader('content-type', 'text/html')
      res.end(await server.transformIndexHtml(req.url, html))
    })
  },
}

export default {
  root: resolve(desk, 'src/renderer'),
  cacheDir: resolve(process.env.TMPDIR ?? '/tmp', 'surco-worst-list-vite'),
  plugins: [page, react(), tailwindcss()],
  resolve: {
    alias: {
      '@': resolve(desk, 'src/renderer/src'),
      '@surco/auto-cue-impl': resolve(desk, 'src/shared/autoCue/basic.ts'),
      '@surco/grid-engine-impl': resolve(desk, 'src/shared/gridEngine/basic.ts'),
    },
  },
  server: { port: 5199, strictPort: true, fs: { strict: false } },
}
