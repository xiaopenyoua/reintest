/**
 * Tiny static file middleware for the generated docs site (packages/docs/dist).
 * Supports HEAD, Range requests (needed for HTML5 video seeking) and correct content types.
 *
 * Used by:
 *  - docs/scripts/serve.mjs (standalone preview server for the docs workspace)
 *  - docs/scripts/vite-plugin.mjs (mounts /docs/ in frontend dev/preview servers)
 */
import fs from 'node:fs'
import path from 'node:path'

const CONTENT_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
}

function contentTypeFor(filePath) {
  return CONTENT_TYPES[path.extname(filePath).toLowerCase()] || 'application/octet-stream'
}

function sendText(res, status, text) {
  res.statusCode = status
  res.setHeader('Content-Type', 'text/plain; charset=utf-8')
  res.setHeader('Cache-Control', 'no-store')
  res.end(text)
}

/**
 * @param {string} rootDir absolute path to the built docs directory (docs/dist)
 * @param {{ prefix?: string, next?: boolean }} [options]
 *   prefix: URL prefix to mount on ('/docs' for Vite; '' for a standalone root server)
 *   next: when true, pass non-matching requests to the next middleware (Vite)
 * @returns {(req: import('node:http').IncomingMessage, res: import('node:http').ServerResponse, next?: () => void) => void}
 */
export function createDocsMiddleware(rootDir, options = {}) {
  const prefix = options.prefix ?? ''
  const allowNext = options.next ?? Boolean(prefix)
  const root = path.resolve(rootDir)
  const rootWithSep = root + path.sep

  return function docsMiddleware(req, res, next) {
    const rawUrl = req.url || '/'
    const queryIndex = rawUrl.indexOf('?')
    const rawPath = queryIndex >= 0 ? rawUrl.slice(0, queryIndex) : rawUrl
    let urlPath
    try {
      urlPath = decodeURIComponent(rawPath)
    } catch {
      sendText(res, 400, 'Bad Request')
      return
    }

    let relPath
    if (prefix) {
      if (urlPath === prefix) {
        res.statusCode = 302
        res.setHeader('Location', `${prefix}/index.html`)
        res.end()
        return
      }
      if (!urlPath.startsWith(prefix + '/')) {
        if (allowNext && next) next()
        else sendText(res, 404, 'Not Found')
        return
      }
      relPath = urlPath.slice(prefix.length)
    } else {
      relPath = urlPath
    }

    if (relPath === '' || relPath.endsWith('/')) relPath += 'index.html'
    if (relPath.includes('\0')) {
      sendText(res, 400, 'Bad Request')
      return
    }

    let filePath
    try {
      filePath = path.resolve(root, '.' + path.posix.normalize('/' + relPath))
    } catch {
      sendText(res, 400, 'Bad Request')
      return
    }
    if (filePath !== root && !filePath.startsWith(rootWithSep)) {
      sendText(res, 403, 'Forbidden')
      return
    }

    let stat
    try {
      stat = fs.statSync(filePath)
    } catch {
      sendText(res, 404, 'Not Found')
      return
    }
    if (stat.isDirectory()) {
      filePath = path.join(filePath, 'index.html')
      try {
        stat = fs.statSync(filePath)
      } catch {
        sendText(res, 404, 'Not Found')
        return
      }
    }

    const method = req.method || 'GET'
    if (method !== 'GET' && method !== 'HEAD') {
      res.statusCode = 405
      res.setHeader('Allow', 'GET, HEAD')
      res.end()
      return
    }

    const ext = path.extname(filePath).toLowerCase()
    const type = contentTypeFor(filePath)
    const size = stat.size
    res.setHeader('Content-Type', type)
    res.setHeader('Accept-Ranges', 'bytes')
    res.setHeader('Cache-Control', ext === '.html' || ext === '.json' ? 'no-cache' : 'public, max-age=3600')

    const rangeHeader = req.headers.range
    if (rangeHeader) {
      const match = /^bytes=(\d*)-(\d*)$/.exec(rangeHeader.trim())
      if (match) {
        let start = match[1] === '' ? NaN : Number(match[1])
        let end = match[2] === '' ? NaN : Number(match[2])
        if (Number.isNaN(start) && Number.isNaN(end)) {
          sendText(res, 416, 'Range Not Satisfiable')
          return
        }
        if (Number.isNaN(start)) {
          // suffix range: last N bytes
          start = Math.max(0, size - end)
          end = size - 1
        } else if (Number.isNaN(end)) {
          end = size - 1
        }
        if (start > end || start >= size) {
          res.statusCode = 416
          res.setHeader('Content-Range', `bytes */${size}`)
          res.end()
          return
        }
        end = Math.min(end, size - 1)
        res.statusCode = 206
        res.setHeader('Content-Range', `bytes ${start}-${end}/${size}`)
        res.setHeader('Content-Length', String(end - start + 1))
        if (method === 'HEAD') {
          res.end()
          return
        }
        fs.createReadStream(filePath, { start, end }).pipe(res)
        return
      }
    }

    res.statusCode = 200
    res.setHeader('Content-Length', String(size))
    if (method === 'HEAD') {
      res.end()
      return
    }
    fs.createReadStream(filePath).pipe(res)
  }
}
