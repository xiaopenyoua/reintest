#!/usr/bin/env node
/**
 * Build the Reintest documentation site (packages/docs/dist) from packages/docs/web-portal markdown.
 *
 * Part of the @reintest/docs workspace package. The frontend Vite plugin serves packages/docs/dist at /docs/
 * in dev/preview and copies it into frontend/dist/docs on production build.
 *
 * Requirements: Node 22+, pandoc (markdown -> HTML).
 * Usage: pnpm docs:build  |  pnpm --filter @reintest/docs build  |  node docs/scripts/build-docs.mjs
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { execFileSync } from 'node:child_process'

const PKG_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const REPO_ROOT = path.resolve(PKG_ROOT, '..', '..')
const SRC_DIR = path.join(PKG_ROOT, 'web-portal')
const SITE_DIR = path.join(PKG_ROOT, 'site')
const OUT_DIR = path.join(PKG_ROOT, 'dist')
const DOC_DATE = '2026-12-30'

function fail(message) {
  console.error('\n[build-docs] ' + message)
  process.exit(1)
}

function escHtml(s) {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

function decodeEntities(s) {
  return String(s)
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&nbsp;/g, ' ')
}

function stripTags(html) {
  return decodeEntities(
    html
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<pre[\s\S]*?<\/pre>/gi, ' ')
      .replace(/<[^>]+>/g, ' '),
  )
    .replace(/\s+/g, ' ')
    .trim()
}

function relHref(fromOut, toOut) {
  let r = path.posix.relative(path.posix.dirname(fromOut), toOut)
  if (!r) r = './'
  if (!r.startsWith('.')) r = './' + r
  return r
}

function rootPrefix(outRel) {
  const dir = path.posix.dirname(outRel)
  if (dir === '.') return './'
  return '../'.repeat(dir.split('/').length)
}

function splitAnchor(href) {
  const i = href.indexOf('#')
  if (i < 0) return [href, '']
  return [href.slice(0, i), href.slice(i)]
}

/* ---------- pandoc ---------- */
try {
  execFileSync('pandoc', ['--version'], { stdio: 'ignore' })
} catch {
  fail('未找到 pandoc。请先安装 pandoc（macOS: brew install pandoc），它用于把 Markdown 转成静态 HTML。')
}

function renderPandoc(md) {
  return execFileSync('pandoc', ['-f', 'gfm', '-t', 'html5', '--wrap=none'], {
    input: md,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  })
}

/* ---------- GitHub remote (for links outside docs/) ---------- */
function detectRepo() {
  try {
    const remote = execFileSync('git', ['remote', 'get-url', 'origin'], { cwd: REPO_ROOT, encoding: 'utf8' }).trim()
    const branch =
      execFileSync('git', ['rev-parse', '--abbrev-ref', 'HEAD'], { cwd: REPO_ROOT, encoding: 'utf8' }).trim() || 'main'
    const m = remote.match(/github\.com[:/]([^/]+)\/(.+?)(?:\.git)?$/)
    if (!m) return null
    return { owner: m[1], repo: m[2], branch, web: `https://github.com/${m[1]}/${m[2]}` }
  } catch {
    return null
  }
}

const REPO = detectRepo()

/* ---------- parse README nav ---------- */
const readmePath = path.join(SRC_DIR, 'README.md')
if (!fs.existsSync(readmePath)) fail('缺少 packages/docs/web-portal/README.md')
const readmeMd = fs.readFileSync(readmePath, 'utf8')
const navSectionMatch = readmeMd.match(/## 文档分组导航表\r?\n([\s\S]*?)(?=\r?\n## |$)/)
if (!navSectionMatch) fail('README.md 中未找到「## 文档分组导航表」章节')
const navSection = navSectionMatch[1]

const groups = []
const pages = []
for (const rawBlock of navSection.split(/^### /m).slice(1)) {
  const lines = rawBlock.split(/\r?\n/)
  const groupTitle = lines[0].trim()
  if (!groupTitle) continue
  const group = { title: groupTitle, pages: [] }
  const rowRe = /^\|\s*\[([^\]]+)\]\(([^)]+?\.md)\)\s*\|\s*(.+?)\s*\|\s*$/gm
  let m
  while ((m = rowRe.exec(rawBlock))) {
    const title = m[1].trim()
    const mdPath = m[2].trim()
    const desc = m[3].trim().replace(/\s+/g, ' ')
    if (!fs.existsSync(path.join(SRC_DIR, mdPath))) fail(`README 导航链接目标不存在：${mdPath}`)
    const outRel = mdPath === 'README.md' ? 'index.html' : mdPath.replace(/\.md$/, '.html')
    const page = { mdPath, outRel, title, desc, section: groupTitle, isHome: false }
    group.pages.push(page)
    pages.push(page)
  }
  groups.push(group)
}

const homePage = {
  mdPath: 'README.md',
  outRel: 'index.html',
  title: '文档首页',
  desc: 'Reintest 用户文档首页',
  section: '文档首页',
  isHome: true,
}

// all markdown files should be reachable from the nav
const allMd = []
;(function walk(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'site' || entry.name === 'assets' || entry.name.startsWith('.')) continue
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) walk(full)
    else if (entry.name.endsWith('.md')) allMd.push(path.posix.relative(SRC_DIR, full))
  }
})(SRC_DIR)
const navMdSet = new Set(pages.map((p) => p.mdPath))
const unlisted = allMd.filter((p) => p !== 'README.md' && !navMdSet.has(p))
if (unlisted.length) console.warn('[build-docs] 以下 Markdown 未出现在 README 导航中：', unlisted.join(', '))

/* ---------- render each page ---------- */
const warnings = []
const rendered = new Map() // mdPath -> { html, headings, text }

function rewriteHref(href, mdPath, outRel) {
  if (!href) return href
  if (/^(https?:|mailto:|tel:|#|data:|javascript:)/i.test(href)) return href
  const [rawPath, anchor] = splitAnchor(href)
  if (!rawPath) return href
  if (!rawPath.endsWith('.md')) return href
  const resolved = path.resolve(SRC_DIR, path.posix.dirname(mdPath), rawPath)
  const relFromSrc = path.posix.relative(SRC_DIR, resolved)
  if (relFromSrc.startsWith('..')) {
    // link outside packages/docs/web-portal (e.g. repo README / AGENTS.md)
    const repoRel = path.posix.relative(REPO_ROOT, resolved)
    if (REPO && fs.existsSync(resolved)) {
      return `${REPO.web}/blob/${REPO.branch}/${repoRel}${anchor}`
    }
    warnings.push(`${mdPath}: 指向文档目录外的链接无法在文档站点解析：${href}`)
    return href
  }
  const targetMd = relFromSrc
  const targetOut = targetMd === 'README.md' ? 'index.html' : targetMd.replace(/\.md$/, '.html')
  return relHref(outRel, targetOut) + anchor
}

function processPage(page) {
  let md = fs.readFileSync(path.join(SRC_DIR, page.mdPath), 'utf8')
  if (page.isHome) {
    // replace README's own H1 + blockquote with the site hero
    md = md.replace(/^# .*\r?\n+/, '').replace(/^> .*\r?\n+/, '')
  }
  let html = renderPandoc(md)
  html = html.replace(/href="([^"]*)"/g, (m, href) => `href="${rewriteHref(href, page.mdPath, page.outRel)}"`)
  html = html.replace(/<img (?![^>]*\bloading=)/g, '<img loading="lazy" ')

  const headings = []
  html.replace(/<h([23])([^>]*)>([\s\S]*?)<\/h\1>/g, (m, level, attrs, inner) => {
    const idMatch = attrs.match(/\bid="([^"]+)"/)
    if (idMatch) headings.push({ level: Number(level), id: idMatch[1], text: stripTags(inner) })
    return m
  })

  // link anchors check against the target page's headings
  for (const m of html.matchAll(/href="([^"]+\.html#[^"]+)"/g)) {
    const href = m[1]
    const [targetRel, anchorRaw] = splitAnchor(href)
    const targetOut = path.posix.normalize(path.posix.join(path.posix.dirname(page.outRel), targetRel))
    const targetMd = targetOut === 'index.html' ? 'README.md' : targetOut.replace(/\.html$/, '.md')
    const targetRendered = rendered.get(targetMd)
    if (targetRendered) {
      let anchor = anchorRaw.slice(1)
      try {
        anchor = decodeURIComponent(anchor)
      } catch {}
      if (!targetRendered.headings.some((h) => h.id === anchor)) {
        warnings.push(`${page.mdPath}: 锚点不存在 ${href}`)
      }
    }
  }

  const text = stripTags(html)
  rendered.set(page.mdPath, { html, headings, text })
}

for (const page of pages) processPage(page)
processPage(homePage)

/* ---------- HTML template ---------- */
const totalPages = pages.length

function heroHtml() {
  return `<section class="home-hero">
  <span class="home-eyebrow"><span class="brand-mark" style="width:20px;height:20px;border-radius:6px;font-size:11px">R</span> Reintest 用户文档</span>
  <h1>用对话生成、运行并复盘 Web 端到端测试</h1>
  <p>从应用地址到可审阅的测试用例、真实浏览器执行与逐步回放——按界面一页一课，带你跑通完整闭环。</p>
  <div class="home-actions">
    <a href="getting-started/quickstart.html">快速开始 →</a>
    <a class="ghost" href="getting-started/overview.html">产品概览</a>
    <a class="ghost" href="concepts/key-terms.html">核心术语</a>
  </div>
</section>
<figure class="home-video">
  <video controls preload="metadata" poster="./assets/videos/product-tour-poster.webp" src="./assets/videos/product-tour.mp4"></video>
  <figcaption><strong>视频</strong>：Reintest 产品导览（约 59 秒，含配乐与字幕）</figcaption>
</figure>
`
}

function renderNav(currentOut, isHome) {
  const parts = []
  parts.push(
    `<a class="nav-home${isHome ? ' is-active' : ''}" href="${relHref(currentOut, 'index.html')}">文档首页</a>`,
  )
  for (const group of groups) {
    parts.push(`<div class="nav-group"><div class="nav-group-title">${escHtml(group.title)}</div><ul class="nav-list">`)
    for (const p of group.pages) {
      const active = !isHome && p.outRel === currentOut
      parts.push(
        `<li><a class="nav-link${active ? ' is-active' : ''}" href="${relHref(currentOut, p.outRel)}">${escHtml(p.title)}</a></li>`,
      )
    }
    parts.push('</ul></div>')
  }
  return parts.join('\n')
}

function renderToc(headings) {
  if (!headings.length) return ''
  const items = headings
    .map((h) => {
      const cls = h.level === 3 ? ' class="toc-h3"' : ''
      return `<li${cls}><a href="#${encodeURIComponent(h.id)}">${escHtml(h.text)}</a></li>`
    })
    .join('\n')
  return `<aside class="toc" aria-label="本页目录">
  <div class="toc-title">本页目录</div>
  <ul class="toc-list">
${items}
  </ul>
</aside>`
}

const flatOrder = [homePage, ...pages]

function renderPageNav(page) {
  const idx = flatOrder.findIndex((p) => p.outRel === page.outRel)
  const prev = idx > 0 ? flatOrder[idx - 1] : null
  const next = idx >= 0 && idx < flatOrder.length - 1 ? flatOrder[idx + 1] : null
  const cards = []
  if (prev) {
    cards.push(
      `<a class="page-nav-card prev" href="${relHref(page.outRel, prev.outRel)}"><span class="page-nav-label">← 上一篇 · ${escHtml(prev.section)}</span><span class="page-nav-title">${escHtml(prev.title)}</span></a>`,
    )
  }
  if (next) {
    cards.push(
      `<a class="page-nav-card next" href="${relHref(page.outRel, next.outRel)}"><span class="page-nav-label">下一篇 · ${escHtml(next.section)} →</span><span class="page-nav-title">${escHtml(next.title)}</span></a>`,
    )
  }
  if (!cards.length) return ''
  return `<nav class="page-nav" aria-label="上一篇与下一篇">\n${cards.join('\n')}\n</nav>`
}

function breadcrumb(page, root) {
  if (page.isHome) return '<span class="current">文档首页</span>'
  return `<a href="${relHref(page.outRel, 'index.html')}">文档</a><span class="sep">/</span><span>${escHtml(page.section)}</span><span class="sep">/</span><span class="current">${escHtml(page.title)}</span>`
}

function editUrl(page) {
  if (!REPO || page.isHome) return ''
  return `${REPO.web}/blob/${REPO.branch}/packages/docs/web-portal/${page.mdPath}`
}

function renderPage(page) {
  const r = rendered.get(page.mdPath)
  const root = rootPrefix(page.outRel)
  const isHome = page.isHome
  const titleText = isHome ? 'Reintest 文档' : `${page.title} · Reintest 文档`
  const bodyClass = isHome ? 'page-home' : ''
  const contentHtml = (isHome ? heroHtml() : '') + r.html
  const tocHtml = isHome ? '' : renderToc(r.headings)
  const edit = editUrl(page)
  const footer = `<footer class="page-footer">
  <span>Reintest 用户文档 · 更新于 ${DOC_DATE} · 共 ${totalPages} 篇</span>
  <span>${edit ? `<a href="${edit}" target="_blank" rel="noopener">在 GitHub 上编辑此页 ↗</a> · ` : ''}<a href="${relHref(page.outRel, 'index.html')}">文档首页</a></span>
</footer>`

  return `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${escHtml(titleText)}</title>
  <meta name="description" content="${escHtml(page.desc || '')}" />
  <link rel="icon" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'%3E%3Crect width='32' height='32' rx='8' fill='%23ae2a3f'/%3E%3Ctext x='16' y='23' font-size='20' font-family='Arial' font-weight='700' text-anchor='middle' fill='%23fff'%3ER%3C/text%3E%3C/svg%3E" />
  <link rel="stylesheet" href="${root}docs.css" />
</head>
<body class="${bodyClass}" data-root="${root}" data-page="${page.outRel}">
  <a class="skip-link" href="#content">跳到正文</a>
  <div class="docs-shell">
    <aside class="sidebar" id="sidebar" aria-label="文档导航">
      <div class="sidebar-inner">
        <div class="sidebar-brand">
          <a class="brand-link" href="${relHref(page.outRel, 'index.html')}">
            <span class="brand-mark">R</span>
            <span>Reintest 文档</span>
          </a>
          <a class="brand-back" href="/" target="_blank" rel="noopener">返回应用 ↗</a>
        </div>
        <div class="sidebar-search">
          <svg class="search-icon" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="11" cy="11" r="7"></circle><path d="m20 20-3.5-3.5"></path></svg>
          <input id="search-input" class="search-input" type="search" placeholder="搜索文档…（⌘K）" autocomplete="off" aria-label="搜索文档" />
          <div id="search-results" class="search-results" hidden></div>
        </div>
        <nav class="sidebar-nav" aria-label="文档页面">
${renderNav(page.outRel, isHome)}
        </nav>
        <div class="sidebar-foot">更新于 ${DOC_DATE} · 共 ${totalPages} 篇<br />演示界面来自 Reintest 本地实例</div>
      </div>
    </aside>
    <div class="sidebar-backdrop" id="sidebar-backdrop"></div>
    <div class="content-col">
      <header class="topbar">
        <button class="menu-btn" id="menu-toggle" type="button" aria-label="打开文档导航" aria-expanded="false">☰</button>
        <nav class="breadcrumb" aria-label="面包屑">${breadcrumb(page, root)}</nav>
        <span class="topbar-spacer"></span>
        <a class="topbar-link" href="/" target="_blank" rel="noopener">打开 Reintest ↗</a>
        <button id="theme-toggle" class="theme-toggle" type="button" aria-label="切换到深色">☾ 深色</button>
      </header>
      <main class="main">
        <div class="article-wrap">
          <article class="prose" id="content">
${contentHtml}
          </article>
${renderPageNav(page)}
${footer}
        </div>
${tocHtml}
      </main>
    </div>
  </div>
  <script src="${root}docs.js"></script>
</body>
</html>
`
}

/* ---------- build output ---------- */
fs.rmSync(OUT_DIR, { recursive: true, force: true })
fs.mkdirSync(OUT_DIR, { recursive: true })

// static site assets
for (const file of ['docs.css', 'docs.js']) {
  fs.copyFileSync(path.join(SITE_DIR, file), path.join(OUT_DIR, file))
}
fs.mkdirSync(path.join(OUT_DIR, 'vendor'), { recursive: true })
fs.copyFileSync(
  path.join(SITE_DIR, 'vendor', 'mermaid.min.js'),
  path.join(OUT_DIR, 'vendor', 'mermaid.min.js'),
)

// screenshots & videos
const assetSrc = path.join(SRC_DIR, 'assets')
if (fs.existsSync(assetSrc)) fs.cpSync(assetSrc, path.join(OUT_DIR, 'assets'), { recursive: true })

// search index
const searchIndex = flatOrder.map((p) => ({
  title: p.title,
  section: p.section,
  url: p.outRel,
  text: (rendered.get(p.mdPath)?.text || '').slice(0, 12000),
}))
fs.writeFileSync(path.join(OUT_DIR, 'search-index.json'), JSON.stringify(searchIndex))

// pages
for (const page of flatOrder) {
  const target = path.join(OUT_DIR, page.outRel)
  fs.mkdirSync(path.dirname(target), { recursive: true })
  fs.writeFileSync(target, renderPage(page))
}

/* ---------- final link check ---------- */
const broken = []
for (const page of flatOrder) {
  const html = fs.readFileSync(path.join(OUT_DIR, page.outRel), 'utf8')
  for (const m of html.matchAll(/href="([^"]+)"/g)) {
    const href = m[1]
    if (/^(https?:|mailto:|tel:|#|data:|javascript:)/i.test(href)) continue
    const [rawPath] = splitAnchor(href)
    if (!rawPath) continue
    const target = path.posix.normalize(path.posix.join(path.posix.dirname(page.outRel), rawPath))
    if (!fs.existsSync(path.join(OUT_DIR, target))) broken.push(`${page.outRel} -> ${href}`)
  }
  for (const m of html.matchAll(/src="([^"]+)"/g)) {
    const src = m[1]
    if (/^(https?:|data:)/i.test(src)) continue
    const target = path.posix.normalize(path.posix.join(path.posix.dirname(page.outRel), src))
    if (!fs.existsSync(path.join(OUT_DIR, target))) broken.push(`${page.outRel} -> ${src}`)
  }
}

if (warnings.length) {
  console.warn(`\n[build-docs] ${warnings.length} 条警告：`)
  for (const w of warnings) console.warn('  - ' + w)
}
if (broken.length) {
  console.error(`\n[build-docs] 发现 ${broken.length} 个失效链接：`)
  for (const b of broken) console.error('  - ' + b)
}

const counts = {
  pages: totalPages,
  groups: groups.length,
  screenshots: fs.existsSync(path.join(OUT_DIR, 'assets', 'screenshots'))
    ? fs.readdirSync(path.join(OUT_DIR, 'assets', 'screenshots')).length
    : 0,
  videos: fs.existsSync(path.join(OUT_DIR, 'assets', 'videos'))
    ? fs.readdirSync(path.join(OUT_DIR, 'assets', 'videos')).filter((f) => f.endsWith('.mp4')).length
    : 0,
}
console.log(
  `[build-docs] 完成：${counts.pages} 页 / ${counts.groups} 个分组 / ${counts.screenshots} 张截图 / ${counts.videos} 个视频 -> ${path.relative(REPO_ROOT, OUT_DIR)}`,
)
if (broken.length) process.exit(1)
