/**
 * Vite plugin: mount the docs workspace build output (docs/dist) at /docs/.
 *  - dev / preview: serves docs/dist directly via middleware; rebuilds docs on source changes
 *  - build: builds docs (if needed) and copies docs/dist into <outDir>/docs
 *
 * No Vite type imports are required here so the frontend can import this from a plain .mjs.
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { execFileSync } from 'node:child_process'
import { createDocsMiddleware } from './static-server.mjs'

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url))
const DOCS_ROOT = path.resolve(SCRIPT_DIR, '..')
const DIST_DIR = path.join(DOCS_ROOT, 'dist')
const BUILD_SCRIPT = path.join(SCRIPT_DIR, 'build-docs.mjs')
const WATCH_DIRS = [path.join(DOCS_ROOT, 'web-portal'), path.join(DOCS_ROOT, 'site')]

function buildDocs() {
  execFileSync(process.execPath, [BUILD_SCRIPT], { cwd: DOCS_ROOT, stdio: 'inherit' })
}

function ensureDocsBuilt() {
  if (!fs.existsSync(path.join(DIST_DIR, 'index.html'))) {
    console.log('[docs] docs/dist not found, building docs workspace…')
    buildDocs()
  }
}

export function docsSitePlugin() {
  let resolvedOutDir = null
  let timer = null

  return {
    name: 'reintest-docs-site',
    configResolved(config) {
      resolvedOutDir = path.resolve(config.root, config.build.outDir)
    },
    configureServer(server) {
      ensureDocsBuilt()
      server.middlewares.use(createDocsMiddleware(DIST_DIR, { prefix: '/docs', next: true }))

      const scheduleRebuild = (changed) => {
        clearTimeout(timer)
        timer = setTimeout(() => {
          try {
            console.log(`\n[docs] change detected${changed ? ` (${path.relative(DOCS_ROOT, changed)})` : ''}, rebuilding…`)
            buildDocs()
            server.ws.send({ type: 'full-reload' })
          } catch (err) {
            console.error('[docs] rebuild failed:', err?.message || err)
          }
        }, 220)
      }
      for (const dir of WATCH_DIRS) {
        if (!fs.existsSync(dir)) continue
        try {
          server.watcher.add(dir)
        } catch {}
      }
      server.watcher.on('all', (_event, file) => {
        const abs = path.resolve(String(file))
        if (WATCH_DIRS.some((dir) => abs === dir || abs.startsWith(dir + path.sep))) {
          scheduleRebuild(abs)
        }
      })
    },
    configurePreviewServer(server) {
      ensureDocsBuilt()
      server.middlewares.use(createDocsMiddleware(DIST_DIR, { prefix: '/docs', next: true }))
    },
    closeBundle() {
      buildDocs()
      if (!resolvedOutDir) return
      const target = path.join(resolvedOutDir, 'docs')
      fs.rmSync(target, { recursive: true, force: true })
      fs.cpSync(DIST_DIR, target, { recursive: true })
      console.log(`[docs] copied docs site -> ${path.relative(process.cwd(), target)}`)
    },
  }
}
