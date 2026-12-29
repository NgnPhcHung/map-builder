import { spawn } from 'node:child_process'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { fileURLToPath } from 'node:url'
import type { Plugin } from 'vite'

const MAX_BYTES = 20 * 1024 * 1024
const TYPES = ['image/png', 'image/jpeg', 'image/webp']
const LOCAL_HOST = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/

function reply(res: ServerResponse, status: number, body: string) {
  res.writeHead(status, { 'content-type': 'application/json' }).end(body)
}

function refuse(res: ServerResponse, status: number, error: string) {
  reply(res, status, JSON.stringify({ error }))
}

export function createHandler(command: readonly string[], timeout = 120_000) {
  const [file, ...args] = command
  let stopRunning: (() => void) | undefined

  function search(picture: Buffer, res: ServerResponse) {
    stopRunning?.()
    // Its own process group: uv starts Python as a child, and both must stop.
    const child = spawn(file, args, { shell: false, detached: true })
    let out = ''
    let err = ''
    let done = false

    const finish = () => {
      if (done) return false
      done = true
      clearTimeout(timer)
      if (stopRunning === stop) stopRunning = undefined
      return true
    }
    const kill = () => {
      if (child.pid === undefined) return
      try {
        process.kill(-child.pid, 'SIGKILL')
      } catch {
        // The group is already gone.
      }
    }
    const abort = (status: number, error: string) => {
      if (!finish()) return
      kill()
      if (!res.destroyed) refuse(res, status, error)
    }
    const stop = () => abort(409, 'a newer picture replaced this one')
    const timer = setTimeout(() => abort(504, 'the road search took too long'), timeout)
    stopRunning = stop
    res.on('close', () => {
      if (finish()) kill()
    })

    child.stdout.setEncoding('utf8').on('data', (text) => (out += text))
    child.stderr.setEncoding('utf8').on('data', (text) => (err = (err + text).slice(-2000)))
    // A script that ends before it read the picture is reported by its exit code.
    child.stdin.on('error', () => {})
    child.stdin.end(picture)

    child.on('error', (error: NodeJS.ErrnoException) =>
      abort(500, error.code === 'ENOENT' ? 'uv is not installed' : 'the road search did not start'),
    )
    child.on('close', (code) => {
      if (!finish()) return
      if (code !== 0) return refuse(res, 500, err.trim().split('\n').at(-1) || 'the road search failed')
      try {
        JSON.parse(out)
      } catch {
        return refuse(res, 500, 'the road search gave no answer')
      }
      reply(res, 200, out)
    })
  }

  return (req: IncomingMessage, res: ServerResponse) => {
    const { host = '', origin } = req.headers
    const length = Number(req.headers['content-length'] ?? 0)
    const deny = (status: number, error: string) => {
      req.resume()
      refuse(res, status, error)
    }
    if (req.method !== 'POST') return deny(405, 'only POST is allowed')
    // The Host check stops a foreign name that points at this computer (DNS rebinding).
    if (!LOCAL_HOST.test(host) || origin !== `http://${host}`) return deny(403, 'only the local app may ask')
    if (!TYPES.includes(req.headers['content-type'] ?? '')) return deny(415, 'the picture must be PNG, JPEG or WebP')
    if (length > MAX_BYTES) return deny(413, 'the picture is larger than 20 MB')

    const chunks: Buffer[] = []
    let size = 0
    req.on('data', (chunk: Buffer) => {
      size += chunk.length
      if (size <= MAX_BYTES) chunks.push(chunk)
      // The rest is read and dropped, so that the browser still gets the answer.
      else if (!res.writableEnded) {
        chunks.length = 0
        refuse(res, 413, 'the picture is larger than 20 MB')
      }
    })
    req.on('end', () => {
      if (size <= MAX_BYTES && !res.destroyed) search(Buffer.concat(chunks), res)
    })
    req.on('error', () => {})
  }
}

export function findRoads(): Plugin {
  const script = fileURLToPath(new URL('./find_roads.py', import.meta.url))
  return {
    name: 'find-roads',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use('/find-roads', createHandler(['uv', 'run', '--script', script]))
    },
  }
}
