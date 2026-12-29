import assert from 'node:assert/strict'
import { once } from 'node:events'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { createServer, request } from 'node:http'
import type { IncomingMessage, OutgoingHttpHeaders, RequestOptions } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import type { TestContext } from 'node:test'
import { setTimeout as sleep } from 'node:timers/promises'
import { createHandler, findRoads } from '../tools/find-roads-server.ts'

const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 255, 13, 10])
const node = (code: string, ...args: string[]) => [process.execPath, '-e', code, ...args]

async function serve(t: TestContext, command: string[], timeout?: number) {
  const server = createServer(createHandler(command, timeout))
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => {
    server.closeAllConnections()
    server.close()
  })
  const address = server.address()
  assert.ok(address !== null && typeof address === 'object')
  return address.port
}

function open(port: number, headers: OutgoingHttpHeaders = {}, options: RequestOptions = {}) {
  const all = { origin: `http://127.0.0.1:${port}`, 'content-type': 'image/png', ...headers }
  return request({
    port,
    host: '127.0.0.1',
    method: 'POST',
    // A header set to undefined here means: send none.
    headers: Object.fromEntries(Object.entries(all).filter(([, value]) => value !== undefined)),
    ...options,
  })
}

async function answer(req: ReturnType<typeof open>) {
  const [res]: IncomingMessage[] = await once(req, 'response')
  let text = ''
  for await (const chunk of res) text += chunk
  return { status: res.statusCode, body: JSON.parse(text) }
}

function send(port: number, body: Buffer = png, headers?: OutgoingHttpHeaders, options?: RequestOptions) {
  const req = open(port, headers, options)
  const result = answer(req)
  // A refused upload can break off while it is still being written.
  req.on('error', () => {})
  req.end(body)
  return result
}

function scratch(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'find-roads-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  return join(dir, 'pid')
}

async function until(check: () => boolean) {
  for (let i = 0; i < 200 && !check(); i++) await sleep(20)
  assert.ok(check())
}

const alive = (pid: number) => {
  try {
    return process.kill(pid, 0)
  } catch {
    return false
  }
}

// Like uv: the started process has a child of its own, and both must stop.
const hang = `
const child = require('node:child_process').spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'inherit' })
require('node:fs').writeFileSync(process.argv[1], process.pid + ' ' + child.pid)
setInterval(() => {}, 1000)
`
const pids = async (file: string) => {
  await until(() => existsSync(file) && readFileSync(file, 'utf8').includes(' '))
  return readFileSync(file, 'utf8').split(' ').map(Number)
}

const echo = node(`const c = []
process.stdin.on('data', (d) => c.push(d)).on('end', () => console.log(JSON.stringify({ got: Buffer.concat(c).toString('base64') })))`)

test('answers with the JSON of the script, which got the exact bytes', async (t) => {
  const port = await serve(t, echo)
  for (const type of ['image/png', 'image/jpeg', 'image/webp'])
    assert.deepEqual(await send(port, png, { 'content-type': type }), {
      status: 200,
      body: { got: png.toString('base64') },
    })
})

test('refuses without starting the script', async (t) => {
  const file = scratch(t)
  const port = await serve(t, node(`require('node:fs').writeFileSync(process.argv[1], 'x'); console.log('{}')`, file))
  const big = Buffer.alloc(20 * 1024 * 1024 + 1)
  const cases: [number, Promise<{ status?: number; body: { error?: unknown } }>][] = [
    [405, send(port, Buffer.alloc(0), {}, { method: 'GET' })],
    [403, send(port, png, { origin: undefined })],
    [403, send(port, png, { origin: 'http://evil.example' })],
    [403, send(port, png, { origin: `http://127.0.0.1:${port + 1}` })],
    [403, send(port, png, { host: 'evil.example', origin: 'http://evil.example' })],
    [415, send(port, png, { 'content-type': 'text/plain' })],
    [413, send(port, big, { 'content-length': big.length })],
    [413, send(port, big, { 'transfer-encoding': 'chunked' })],
  ]
  for (const [status, result] of cases) {
    const got = await result
    assert.equal(got.status, status)
    assert.equal(typeof got.body.error, 'string')
  }
  assert.equal(existsSync(file), false)
})

test('takes the local names as Host', async (t) => {
  const port = await serve(t, echo)
  for (const host of [`localhost:${port}`, `127.0.0.1:${port}`, `[::1]:${port}`])
    assert.equal((await send(port, png, { host, origin: `http://${host}` })).status, 200)
})

test('gives the last line of stderr when the script fails', async (t) => {
  const port = await serve(t, node(`console.error('Traceback\\nbad picture'); process.exit(1)`))
  assert.deepEqual(await send(port), { status: 500, body: { error: 'bad picture' } })
})

test('says when the script prints no JSON', async (t) => {
  const port = await serve(t, node(`console.log('oops')`))
  assert.deepEqual(await send(port), { status: 500, body: { error: 'the road search gave no answer' } })
})

test('says that uv is not installed', async (t) => {
  const port = await serve(t, ['/no/such/uv'])
  assert.deepEqual(await send(port), { status: 500, body: { error: 'uv is not installed' } })
})

test('stops the whole script after the timeout', async (t) => {
  const file = scratch(t)
  const port = await serve(t, node(hang, file), 2000)
  assert.equal((await send(port)).status, 504)
  for (const pid of await pids(file)) await until(() => !alive(pid))
})

test('stops the script when the browser leaves', async (t) => {
  const file = scratch(t)
  const port = await serve(t, node(hang, file))
  const req = open(port)
  req.on('error', () => {})
  req.end(png)
  const started = await pids(file)
  req.destroy()
  for (const pid of started) await until(() => !alive(pid))
})

test('a second search stops the first', async (t) => {
  const file = scratch(t)
  // The first run finds no file and hangs; the second one finds it and answers.
  const port = await serve(t, node(`if (require('node:fs').existsSync(process.argv[1])) console.log('{"n":2}')
else { ${hang} }`, file))
  const first = send(port)
  const started = await pids(file)
  assert.deepEqual(await send(port), { status: 200, body: { n: 2 } })
  assert.equal((await first).status, 409)
  for (const pid of started) await until(() => !alive(pid))
})

test('the plugin is for the dev server only, at /find-roads', () => {
  const plugin = findRoads()
  assert.equal(plugin.apply, 'serve')
  const paths: string[] = []
  assert.ok(typeof plugin.configureServer === 'function')
  Reflect.apply(plugin.configureServer, undefined, [{ middlewares: { use: (path: string) => paths.push(path) } }])
  assert.deepEqual(paths, ['/find-roads'])
})
