#!/usr/bin/env node
/**
 * Standalone docs workspace preview server.
 * Usage:
 *   pnpm --filter @reintest/docs dev       # build + watch + serve on :36014
 *   pnpm --filter @reintest/docs preview   # build + serve on :36014
 * Env: DOCS_PORT (default 36014), DOCS_HOST (default 0.0.0.0)
 */
import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { execFileSync } from 'node:child_process'
import { createDocsMiddleware } from './static-server.mjs'

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url))
const DOCS_ROOT = path.resolve(SCRIPT_DIR, '..')
const DIST_DIR = path.join(DOCS_ROOT, 'dist')
const BUILD_SCRIPT = path.join(SCRIPT_DIR, 'build-docs.mjs')
const WATCH_DIRS = [path.join(DOCS_ROOT, 'web-portal'), path.join(DOCS_ROOT, 'site')]

const args = process.argv.slice(2)
const watch = args.includes('--watch') || process.env.DOCS_WATCH === '1'

function build() {
  execFileSync(process.execPath, [BUILD_SCRIPT], { cwd: DOCS_ROOT, stdio: 'inherit' })
}

build()

const handler = createDocsMiddleware(DIST_DIR, { prefix: '', next: false })
const server = http.createServer((req, res) => handler(req, res))
const port = Number(process.env.DOCS_PORT || 36014)
const host = process.env.DOCS_HOST || '0.0.0.0'
server.listen(port, host, () => {
  console.log(`[docs] preview server: http://localhost:${port}/`)
})

if (watch) {
  let timer = null
  const scheduleBuild = (changed) => {
    clearTimeout(timer)
    timer = setTimeout(() => {
      try {
        console.log(`\n[docs] change detected${changed ? ` (${path.relative(DOCS_ROOT, changed)})` : ''}, rebuilding…`)
        build()
      } catch (err) {
        console.error('[docs] rebuild failed:', err?.message || err)
      }
    }, 220)
  }
  for (const dir of WATCH_DIRS) {
    if (!fs.existsSync(dir)) continue
    try {
      fs.watch(dir, { recursive: true }, (_event, filename) => {
        if (filename && String(filename).startsWith('dist')) return
        scheduleBuild(filename ? path.join(dir, String(filename)) : null)
      })
    } catch (err) {
      console.warn(`[docs] watch unavailable for ${dir}: ${err?.message || err}`)
    }
  }
  console.log('[docs] watching web-portal/ and site/ for changes…')
}
