import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vitest/config'
import type { Plugin } from 'vite'

const rootDir = path.dirname(fileURLToPath(import.meta.url))

interface RouteMeta {
  route: string
  title: string
  description: string
  canonical: string
}

const EXTRA_ROUTES: RouteMeta[] = [
  {
    route: 'billing',
    title: 'Plans & Billing · HomoeoLM',
    description: 'Manage your HomoeoLM Free or Pro subscription.',
    canonical: 'https://homoeolm.com/billing',
  },
  {
    route: 'privacy',
    title: 'Privacy Policy · HomoeoLM',
    description: 'Privacy Policy for HomoeoLM.',
    canonical: 'https://homoeolm.com/privacy',
  },
  {
    route: 'terms',
    title: 'Terms of Use · HomoeoLM',
    description: 'Terms of Use for HomoeoLM.',
    canonical: 'https://homoeolm.com/terms',
  },
]

function buildNotFoundHtml(): string {
  return `<!doctype html>
<html lang="en" class="dark">
  <head>
    <meta charset="UTF-8" />
    <link rel="stylesheet" href="/fonts/manrope.css" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <meta name="theme-color" content="#000000" />
    <meta name="color-scheme" content="dark" />
    <link rel="icon" type="image/svg+xml" href="/favicon.svg" />
    <link rel="apple-touch-icon" href="/apple-touch-icon.png" />
    <title>Page not found · HomoeoLM</title>
    <style>
      :root { color-scheme: dark; --bg: #000000; --fg: #F2F2F2; --muted: #A8A8A8; --accent: #A3E35F; }
      body { margin: 0; min-height: 100dvh; display: grid; place-items: center; background: var(--bg); color: var(--fg); padding: 2rem; box-sizing: border-box; }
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
  return {
    name: 'HomoeoLM-route-html',
    closeBundle() {
      const distDir = path.resolve(rootDir, 'dist')
      const indexPath = path.join(distDir, 'index.html')
      if (!fs.existsSync(indexPath)) return
      const template = fs.readFileSync(indexPath, 'utf8')

      for (const meta of EXTRA_ROUTES) {
        const title = escapeHtml(meta.title)
        const description = escapeHtml(meta.description)
        const heading = escapeHtml(meta.title.split(' · ')[0] ?? meta.title)
        const html = template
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
