import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vitest/config'
import type { Plugin } from 'vite'

const rootDir = path.dirname(fileURLToPath(import.meta.url))
const DEFAULT_PROD_API_ORIGIN = 'https://homoeolm-619837289655.asia-south1.run.app'

interface RouteMeta {
  route: string
  title: string
  description: string
  canonical: string
  needsApi: boolean
  preloadEntries: string[]
}

const HOME_PRELOAD_ENTRIES = ['src/web/App.tsx', 'src/web/firebase-auth-core.ts']

const EXTRA_ROUTES: RouteMeta[] = [
  {
    route: 'billing',
    title: 'Plans & Billing · HomoeoLM',
    description: 'Manage your HomoeoLM Free or Pro subscription.',
    canonical: 'https://homoeolm.com/billing',
    needsApi: true,
    preloadEntries: ['src/components/SiteChrome.tsx', 'src/pages/BillingPage.tsx', 'src/web/firebase-auth-core.ts'],
  },
  {
    route: 'privacy',
    title: 'Privacy Policy · HomoeoLM',
    description: 'Privacy Policy for HomoeoLM.',
    canonical: 'https://homoeolm.com/privacy',
    needsApi: false,
    preloadEntries: ['src/components/SiteChrome.tsx', 'src/pages/PrivacyPage.tsx'],
  },
  {
    route: 'terms',
    title: 'Terms of Use · HomoeoLM',
    description: 'Terms of Use for HomoeoLM.',
    canonical: 'https://homoeolm.com/terms',
    needsApi: false,
    preloadEntries: ['src/components/SiteChrome.tsx', 'src/pages/TermsPage.tsx'],
  },
]

function resolvedApiOrigin(): string {
  const raw =
    process.env.VITE_API_ORIGIN !== undefined
      ? process.env.VITE_API_ORIGIN
      : process.env.VITE_API_BASE_URL !== undefined
        ? process.env.VITE_API_BASE_URL
        : DEFAULT_PROD_API_ORIGIN
  return raw.trim().replace(/\/+$/, '')
}

function apiHintTags(origin: string): string {
  if (!/^https?:\/\//i.test(origin)) return ''
  const escaped = escapeHtml(origin)
  return (
    `\n    <link rel="preconnect" href="${escaped}" crossorigin />` +
    `\n    <link rel="preload" href="${escaped}/api/config" as="fetch" crossorigin="anonymous" />`
  )
}

function buildNotFoundHtml(): string {
  return `<!doctype html>
<html lang="en" class="dark">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <meta name="theme-color" content="#000000" />
    <meta name="color-scheme" content="dark" />
    <link rel="preload" href="/fonts/manrope-latin-wght-normal.woff2" as="font" type="font/woff2" crossorigin />
    <link rel="icon" type="image/svg+xml" href="/favicon.svg" />
    <link rel="apple-touch-icon" href="/apple-touch-icon.png" />
    <title>Page not found · HomoeoLM</title>
    <style>
      @font-face { font-family: 'Manrope'; font-style: normal; font-weight: 400 700; font-display: swap; src: url('/fonts/manrope-latin-wght-normal.woff2') format('woff2'); }
      :root { color-scheme: dark; --bg: #000000; --fg: #F2F2F2; --muted: #A8A8A8; --accent: #A3E35F; }
      body { margin: 0; min-height: 100dvh; display: grid; place-items: center; background: var(--bg); color: var(--fg); font-family: 'Manrope', system-ui, sans-serif; padding: 2rem; box-sizing: border-box; }
      main { max-width: 28rem; text-align: center; }
      h1 { font-size: 2rem; font-weight: 500; margin: 0 0 0.75rem; }
      p { color: var(--muted); line-height: 1.6; margin: 0 0 1.5rem; }
      a { color: var(--accent); font-weight: 500; text-underline-offset: 3px; }
      a:focus-visible { outline: 2px solid var(--accent); outline-offset: 3px; border-radius: 4px; }
      @media print { :root { color-scheme: light; --bg: #ffffff; --fg: #000000; --muted: #404040; --accent: #2c5e1a; } }
    </style>
  </head>
  <body>
    <main>
      <h1>Page not found</h1>
      <p>The page you requested does not exist on HomoeoLM.</p>
      <a href="/">Return to HomoeoLM</a>
    </main>
  </body>
</html>
`
}

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
}

function routeHtmlPlugin(): Plugin {
  const chunkByModule = new Map<string, string>()
  const chunkImports = new Map<string, string[]>()
  const cssAssets = new Map<string, string>()

  function collectPreloads(entries: string[]): string[] {
    const result = new Set<string>()
    const visit = (fileName: string) => {
      if (result.has(fileName)) return
      result.add(fileName)
      for (const dep of chunkImports.get(fileName) ?? []) visit(dep)
    }
    for (const entry of entries) {
      const normalized = path.resolve(rootDir, entry)
      const fileName = chunkByModule.get(normalized)
      if (fileName) visit(fileName)
    }
    return [...result]
  }

  function injectHeadTags(html: string, tags: string): string {
    if (!tags) return html
    return html.replace('</head>', `${tags}\n  </head>`)
  }

  function modulepreloadTags(files: string[], html: string): string {
    return files
      .filter((file) => !html.includes(`/${file}"`))
      .map((file) => `    <link rel="modulepreload" crossorigin href="/${file}" />`)
      .join('\n')
  }

  function inlineBuiltStylesheets(html: string): string {
    return html.replace(
      /<link\s+rel="stylesheet"[^>]*href="\/([^"]+\.css)"[^>]*\/?>/g,
      (fullMatch, href: string) => {
        const css = cssAssets.get(href)
        if (!css) return fullMatch
        return `<style>${css.replaceAll('</style', '<\\/style')}</style>`
      },
    )
  }

  return {
    name: 'HomoeoLM-route-html',
    generateBundle(_, bundle) {
      chunkByModule.clear()
      chunkImports.clear()
      cssAssets.clear()
      for (const item of Object.values(bundle)) {
        if (item.type === 'chunk') {
          chunkImports.set(item.fileName, item.imports)
          if (item.facadeModuleId) {
            chunkByModule.set(path.resolve(item.facadeModuleId), item.fileName)
          }
          for (const id of Object.keys(item.modules)) {
            const resolved = path.resolve(id)
            if (!chunkByModule.has(resolved)) chunkByModule.set(resolved, item.fileName)
          }
        } else if (item.type === 'asset' && item.fileName.endsWith('.css') && typeof item.source === 'string') {
          cssAssets.set(item.fileName, item.source)
        }
      }
    },
    closeBundle() {
      const distDir = path.resolve(rootDir, 'dist')
      const indexPath = path.join(distDir, 'index.html')
      if (!fs.existsSync(indexPath)) return
      const rawTemplate = fs.readFileSync(indexPath, 'utf8')
      const baseTemplate = inlineBuiltStylesheets(rawTemplate)
      const apiOrigin = resolvedApiOrigin()
      const apiHints = apiHintTags(apiOrigin)

      const homePreloads = modulepreloadTags(collectPreloads(HOME_PRELOAD_ENTRIES), baseTemplate)
      const homeTags = [apiHints.trimStart(), homePreloads].filter(Boolean).join('\n')
      fs.writeFileSync(indexPath, injectHeadTags(baseTemplate, homeTags ? `    ${homeTags.trimStart()}` : ''), 'utf8')

      for (const meta of EXTRA_ROUTES) {
        const title = escapeHtml(meta.title)
        const description = escapeHtml(meta.description)
        const heading = escapeHtml(meta.title.split(' · ')[0] ?? meta.title)
        const routePreloads = modulepreloadTags(collectPreloads(meta.preloadEntries), baseTemplate)
        const routeTags = [meta.needsApi ? apiHints.trimStart() : '', routePreloads].filter(Boolean).join('\n')
        const html = injectHeadTags(
          baseTemplate
            .replace(/<title>[^<]*<\/title>/, `<title>${title}</title>`)
            .replace(
              /<meta\s+name="description"\s+content="[^"]*"\s*\/?>/,
              `<meta name="description" content="${description}" />`,
            )
            .replace(
              /<meta\s+property="og:title"\s+content="[^"]*"\s*\/?>/,
              `<meta property="og:title" content="${title}" />`,
            )
            .replace(
              /<meta\s+property="og:description"\s+content="[^"]*"\s*\/?>/,
              `<meta property="og:description" content="${description}" />`,
            )
            .replace(
              /<meta\s+property="og:url"\s+content="[^"]*"\s*\/?>/,
              `<meta property="og:url" content="${meta.canonical}" />`,
            )
            .replace(
              /<link\s+rel="canonical"\s+href="[^"]*"\s*\/?>/,
              `<link rel="canonical" href="${meta.canonical}" />`,
            )
            .replace(/<div id="root">[\s\S]*?<\/div>/, '<div id="root"></div>')
            .replace(
              /<noscript>[\s\S]*?<\/noscript>/,
              `<noscript><main style="max-width:42rem;margin:4rem auto;padding:0 1.5rem;line-height:1.6;"><h1>${title}</h1><p>${description}</p><p>Enable JavaScript to read the full ${heading} or <a href="/">return to HomoeoLM</a> · <a href="mailto:rasagyavatsal16@gmail.com">Contact</a>.</p></main></noscript>`,
            ),
          routeTags ? `    ${routeTags.trimStart()}` : '',
        )

        const outDir = path.join(distDir, meta.route)
        fs.mkdirSync(outDir, { recursive: true })
        fs.writeFileSync(path.join(outDir, 'index.html'), html, 'utf8')
      }

      fs.writeFileSync(path.join(distDir, '404.html'), buildNotFoundHtml(), 'utf8')
    },
  }
}

export default defineConfig({
  plugins: [react(), tailwindcss(), routeHtmlPlugin()],
  build: {
    sourcemap: true,
  },
  // `npm run dev` in the sibling server repo serves the API here.
  server: { proxy: { '/api': 'http://127.0.0.1:8000' } },
  resolve: {
    alias: {
      '@': path.resolve(rootDir, 'src'),
    },
  },
  test: {
    restoreMocks: true,
    include: ['src/**/*.test.{ts,tsx}'],
    environment: 'jsdom',
    setupFiles: ['./src/web/test/setup.ts'],
  },
})
