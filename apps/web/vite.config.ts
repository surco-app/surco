import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig, type Plugin } from 'vite'
import type {} from 'vite-react-ssg'

type Locale = {
  nav: { languageOffer: unknown }
  useCases: { cases: { id: string; slug: string }[] }
}

const DIGESTS: Record<string, (data: unknown) => unknown> = {
  latest: (releases) => (releases as unknown[])[0],
  slugs: (locale) => (locale as Locale).useCases.cases.map(({ id, slug }) => ({ id, slug })),
  languageOffer: (locale) => (locale as Locale).nav.languageOffer,
}

export function jsonDigests(): Plugin {
  return {
    name: 'surco-json-digests',
    enforce: 'pre',
    async load(id) {
      const [file, query] = id.split('?')
      const digest = query && DIGESTS[query]
      if (!file.endsWith('.json') || !digest) return null
      this.addWatchFile(file)
      return JSON.stringify(digest(JSON.parse(await readFile(file, 'utf8'))))
    },
  }
}

// vite-react-ssg preloads every font the bundle names, alphabets the site never uses included.
export const keepLatinFonts = (html: string) =>
  html.replace(/<link rel="preload" as="font"[^>]*>/g, (link) =>
    /geist(-mono)?-latin-wght/.test(link) ? link : '',
  )

export default defineConfig({
  ssgOptions: { onPageRendered: (_, html) => keepLatinFonts(html) },
  plugins: [jsonDigests(), react(), tailwindcss()],
  // The site draws shared cue flows with the desktop's own code. The website never has the
  // private grid engine, so it gets the basic one.
  resolve: {
    alias: {
      '@surco/grid-engine-impl': resolve(__dirname, '../desktop/src/shared/gridEngine/basic.ts'),
      '@surco/shared': resolve(__dirname, '../desktop/src/shared'),
    },
  },
})
