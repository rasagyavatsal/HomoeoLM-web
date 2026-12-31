import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const distDir = path.join(rootDir, 'dist')

function readDist(relPath) {
  const fullPath = path.join(distDir, relPath)
  assert.ok(fs.existsSync(fullPath), `Expected built file ${relPath} to exist`)
  return fs.readFileSync(fullPath, 'utf8')
}

test('route HTML files exist with matching HomoeoLM SEO metadata and noscript fallback', () => {
  const routes = [
    {
      file: 'index.html',
      title: 'HomoeoLM — AI for Homoeopathy',
      canonical: 'https://homoeolm.com',
    },
    {
      file: 'billing/index.html',
      title: 'Plans &amp; Billing · HomoeoLM',
      canonical: 'https://homoeolm.com/billing',
    },
    {
      file: 'privacy/index.html',
      title: 'Privacy Policy · HomoeoLM',
      canonical: 'https://homoeolm.com/privacy',
    },
    {
      file: 'terms/index.html',
      title: 'Terms of Use · HomoeoLM',
      canonical: 'https://homoeolm.com/terms',
    },
  ]

  for (const r of routes) {
    const html = readDist(r.file)
    assert.match(html, new RegExp(`<title>${r.title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}</title>`))
    assert.match(html, new RegExp(`<meta property="og:title" content="${r.title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}" />`))
    assert.match(html, new RegExp(`<meta property="og:url" content="${r.canonical}" />`))
    assert.match(html, new RegExp(`<link rel="canonical" href="${r.canonical}" />`))
    assert.match(html, /<noscript>[\s\S]*HomoeoLM[\s\S]*<\/noscript>/)
  }
})

test('branded 404.html is generated for Firebase Hosting', () => {
  const html = readDist('404.html')
  assert.match(html, /<title>Page not found · HomoeoLM<\/title>/)
  assert.match(html, /href="\/"/)
})

test('firebase.json rewrites point to generated HTML files in dist/', () => {
  const firebaseConfig = JSON.parse(fs.readFileSync(path.join(rootDir, 'firebase.json'), 'utf8'))
  for (const rewrite of firebaseConfig.hosting.rewrites) {
    const dest = rewrite.destination.replace(/^\//, '')
    assert.ok(fs.existsSync(path.join(distDir, dest)), `Rewrite destination ${dest} missing in dist/`)
  }
})

test('interactive controls retain explicit focus-visible outlines and forced-colors borders', () => {
  const headerSrc = fs.readFileSync(path.join(rootDir, 'src', 'components', 'SiteHeader.tsx'), 'utf8')
  const footerSrc = fs.readFileSync(path.join(rootDir, 'src', 'components', 'SiteFooter.tsx'), 'utf8')
  const indexCss = fs.readFileSync(path.join(rootDir, 'src', 'styles', 'index.css'), 'utf8')

  assert.match(headerSrc, /focus-visible:outline-2/)
  assert.match(footerSrc, /focus-visible:outline-2/)
  assert.match(headerSrc, /forced-colors:border-\[ButtonText\]/)
  assert.match(indexCss, /:focus-visible/)
  assert.match(indexCss, /forced-colors:\s*active/)
})

test('dark-only black palette meets WCAG AA 4.5:1 contrast, stays neutral, and print styles force light colors', () => {
  const css = fs.readFileSync(path.join(rootDir, 'src', 'styles', 'index.css'), 'utf8')
  const subtleMatch = css.match(/--moss-text-subtle:\s*#([0-9a-f]{6})/i)
  const canvasMatch = css.match(/--background:\s*#([0-9a-f]{6})/i)
  assert.ok(subtleMatch && canvasMatch, 'Expected --moss-text-subtle and --background hex tokens in :root')
  assert.equal(canvasMatch[1].toUpperCase(), '000000')
  assert.match(css, /--moss-bg:\s*#000000;/i)
  for (const name of [
    '--background',
    '--card',
    '--popover',
    '--secondary',
    '--muted',
    '--accent',
    '--border',
    '--input',
    '--sidebar',
    '--sidebar-accent',
    '--sidebar-border',
    '--moss-bg',
    '--moss-sunken',
    '--moss-surface',
    '--moss-raised',
    '--moss-hover',
    '--moss-selected',
    '--moss-border',
    '--moss-border-strong',
  ]) {
    const match = css.match(new RegExp(`${name}:\\s*#([0-9a-f]{6})`, 'i'))
    assert.ok(match, `Expected hex token ${name}`)
    const hex = match[1].toUpperCase()
    assert.equal(hex.slice(0, 2), hex.slice(2, 4), `${name} should be neutral without tint, got #${hex}`)
    assert.equal(hex.slice(2, 4), hex.slice(4, 6), `${name} should be neutral without tint, got #${hex}`)
  }
  const lum = (hex) => {
    const [r, g, b] = [0, 2, 4]
      .map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
      .map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
    return 0.2126 * r + 0.7152 * g + 0.0722 * b
  }
  const l1 = lum(canvasMatch[1])
  const l2 = lum(subtleMatch[1])
  const ratio = (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05)
  assert.ok(ratio >= 4.5, `Expected --moss-text-subtle contrast >= 4.5, got ${ratio.toFixed(2)}`)
  assert.match(css, /@media print/)
  assert.match(css, /@media print\s*\{[\s\S]*html,\s*body\s*\{[^}]*background:\s*#ffffff/i)
  assert.match(css, /@media print\s*\{[\s\S]*--moss-primary-soft:\s*#eef5ea/i)
  assert.match(css, /@media print\s*\{[\s\S]*\[data-sidebar-slot\][\s\S]*display:\s*none\s*!important/i)
  assert.match(css, /\.chat-prose\s+ul\.contains-task-list\s*\{[^}]*list-style:\s*none/i)
  assert.match(css, /@media\s*\(prefers-reduced-motion:\s*reduce\)\s*\{[\s\S]*\[data-slot="dialog-content"\]/)
  const sidebarSrc = fs.readFileSync(path.join(rootDir, 'src', 'web', 'Sidebar.tsx'), 'utf8')
  assert.match(sidebarSrc, /peer-data-\[size=default\]\/menu-button:top-1\/2/)
  assert.match(sidebarSrc, /group-has-data-\[sidebar=menu-action\]\/menu-item:pr-10/)
  assert.match(sidebarSrc, /\[&::-webkit-search-cancel-button\]:hidden/)
  assert.match(sidebarSrc, /\[&_svg:not\(\[class\*='size-'\]\)\]:h-\[1\.45rem\]/)
  const dialogSrc = fs.readFileSync(path.join(rootDir, 'src', 'web', 'Dialog.tsx'), 'utf8')
  assert.match(dialogSrc, /aria-modal="true"/)
  assert.match(dialogSrc, /flex min-w-0 flex-col gap-4/)
  const appSrc = fs.readFileSync(path.join(rootDir, 'src', 'web', 'App.tsx'), 'utf8')
  assert.match(appSrc, /enableShortcut=\{false\}/)
  assert.match(appSrc, /persistCookie=\{false\}/)
  assert.doesNotMatch(appSrc, /border-b border-transparent bg-gradient-to-b/)
  const feedbackSrc = fs.readFileSync(path.join(rootDir, 'src', 'web', 'AnswerFeedback.tsx'), 'utf8')
  assert.match(feedbackSrc, /new ResizeObserver\(keepVisible\)/)
  const mossSrc = fs.readFileSync(path.join(rootDir, 'src', 'web', 'MossPixels.tsx'), 'utf8')
  assert.match(mossSrc, /animationend/)
  const indexHtmlNoJs = readDist('index.html')
  assert.equal((indexHtmlNoJs.match(/<main\b/g) ?? []).length, 1, 'index.html should have a single <main> landmark for no-JS')
})

test('router collapses repeated slashes and syncs Open Graph meta tags on SPA navigation', () => {
  const src = fs.readFileSync(path.join(rootDir, 'src', 'lib', 'router.ts'), 'utf8')
  assert.match(src, /replace\(\/\\\/\+\/g,\s*'\/'\)/)
  assert.match(src, /meta\[property="og:title"\]/)
  assert.match(src, /meta\[property="og:description"\]/)
  assert.match(src, /meta\[property="og:url"\]/)
  assert.match(src, /behavior:\s*'instant'/)
})

test('404.html and index.html use pure black theme-color and favicon and firebase.json sets baseline security headers', () => {
  const html404 = readDist('404.html')
  const indexHtml = readDist('index.html')
  assert.match(html404, /<link rel="icon"/)
  assert.match(html404, /<meta name="theme-color" content="#000000"/)
  assert.match(indexHtml, /<meta name="theme-color" content="#000000"/)
  assert.match(indexHtml, /html,\s*body\s*\{[^}]*background:\s*#000000/i)
  assert.match(indexHtml, /html\.js\s+#root\s*>\s*\[data-static-fallback\]\s*\{\s*display:\s*none\s*!important;?\s*\}/)
  assert.match(indexHtml, /document\.documentElement\.classList\.add\('js'\)/)
  assert.match(indexHtml, /<main\s+data-static-fallback/)

  const firebaseConfig = JSON.parse(fs.readFileSync(path.join(rootDir, 'firebase.json'), 'utf8'))
  const rootRule = firebaseConfig.hosting.headers.find((h) => h.source === '**')
  const headerKeys = new Set((rootRule?.headers ?? []).map((h) => h.key.toLowerCase()))
  assert.ok(headerKeys.has('x-content-type-options'))
  assert.ok(headerKeys.has('referrer-policy'))
  assert.ok(headerKeys.has('x-frame-options'))
  assert.equal(
    rootRule?.headers.find((h) => h.key.toLowerCase() === 'cross-origin-opener-policy')?.value,
    'same-origin-allow-popups',
  )
})

test('all HTML entry points share Manrope even without JavaScript, avoid render-blocking CSS, and emit source maps', () => {
  const css = readDist('fonts/manrope.css')
  assert.match(css, /@font-face\s*{[^}]*font-family:\s*'Manrope'/)
  assert.match(css, /body\s*{[^}]*font-family:\s*'Manrope'/)
  const font = css.match(/url\('\/(fonts\/[^']+\.woff2)'\)/)?.[1]
  assert.ok(font && fs.existsSync(path.join(distDir, font)), 'Missing bundled Manrope font')
  for (const page of ['index.html', 'billing/index.html', 'privacy/index.html', 'terms/index.html', '404.html']) {
    const html = readDist(page)
    assert.match(html, /@font-face\s*\{[^}]*font-family:\s*'Manrope'/, page)
    assert.match(html, /<link rel="preload" href="\/fonts\/manrope-latin-wght-normal\.woff2" as="font" type="font\/woff2" crossorigin\s*\/>/, page)
    assert.doesNotMatch(html, /<link\s+rel="stylesheet"/, `${page} should not have render-blocking external stylesheets`)
    assert.doesNotMatch(html, /font-family:\s*system-ui/, page)
  }

  // Only API-backed routes should preconnect/preload `/api/config`.
  for (const page of ['index.html', 'billing/index.html']) {
    const html = readDist(page)
    assert.match(html, /<link rel="preconnect" href="https?:\/\//, page)
    assert.match(html, /<link rel="preload" href="https?:\/\/[^"]+\/api\/config" as="fetch" crossorigin="anonymous" \/>/, page)
  }
  for (const page of ['privacy/index.html', 'terms/index.html', '404.html']) {
    const html = readDist(page)
    assert.doesNotMatch(html, /\/api\/config/, page)
  }

  // Every built JS bundle should have a matching source map for Lighthouse valid-source-maps.
  const assetsDir = path.join(distDir, 'assets')
  const jsFiles = fs.readdirSync(assetsDir).filter((f) => f.endsWith('.js'))
  assert.ok(jsFiles.length > 0, 'Expected built JS assets')
  for (const jsFile of jsFiles) {
    assert.ok(fs.existsSync(path.join(assetsDir, `${jsFile}.map`)), `Missing source map for ${jsFile}`)
  }

  // Main entry bundle stays lightweight without statically pulling in Firebase Auth or react-markdown.
  const entryScript = readDist('index.html').match(/src="\/(assets\/index-[^"]+\.js)"/)?.[1]
  assert.ok(entryScript, 'Expected entry script in index.html')
  const entryCode = readDist(entryScript)
  assert.doesNotMatch(entryCode, /browserPopupRedirectResolver|signInWithPopup|react-markdown/)
})

test('chat app keeps HomoeoLM-1 parity: no legacy SourcesPanel, no Android Play links, uses vatsalrasagya1@gmail.com for reports', () => {
  assert.equal(fs.existsSync(path.join(rootDir, 'src', 'web', 'SourcesPanel.tsx')), false)
  const answerSrc = fs.readFileSync(path.join(rootDir, 'src', 'web', 'Answer.tsx'), 'utf8')
  assert.match(answerSrc, /vatsalrasagya1@gmail\.com/)
  const feedbackSrc = fs.readFileSync(path.join(rootDir, 'src', 'web', 'AnswerFeedback.tsx'), 'utf8')
  assert.doesNotMatch(feedbackSrc, /key:\s*'irrelevant_sources'/)
  const accountSrc = fs.readFileSync(path.join(rootDir, 'src', 'web', 'AccountControls.tsx'), 'utf8')
  assert.doesNotMatch(accountSrc, /play\.google\.com|Get the Android app/)
})

test('chat prose includes italic correction for synthetic Manrope oblique', () => {
  const indexCss = fs.readFileSync(path.join(rootDir, 'src', 'styles', 'index.css'), 'utf8')
  assert.match(indexCss, /\.chat-prose\s+em\s*\{[^}]*padding-right:/)
})

test('public copy and metadata stay positioned as an educational book reference tool', () => {
  const indexHtml = readDist('index.html')
  assert.match(indexHtml, /classical homoeopathic materia medica and repertories/)
  assert.doesNotMatch(indexHtml, /homeopathy doctors|practitioners|clinical/i)

  const termsSrc = fs.readFileSync(path.join(rootDir, 'src', 'pages', 'TermsPage.tsx'), 'utf8')
  const billingSrc = fs.readFileSync(path.join(rootDir, 'src', 'pages', 'BillingPage.tsx'), 'utf8')
  const noticeSrc = fs.readFileSync(path.join(rootDir, 'src', 'web', 'PractitionerNotice.tsx'), 'utf8')
  for (const src of [termsSrc, billingSrc, noticeSrc]) {
    assert.doesNotMatch(src, /qualified homeopathy|For homeopathy practitioners|real clinical questions/i)
  }
})
