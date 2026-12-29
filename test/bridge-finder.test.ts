import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createBridgeFinder } from '../src/bridge-finder.ts'
import type { BridgeMap } from '../src/bridge-finder.ts'
import { keepPoints, unpackLand } from '../src/bridge-worker.ts'
import type { BridgeReply, BridgeRequest } from '../src/bridge-worker.ts'
import { bridgesOf } from '../src/bridges.ts'
import type { LandCorner, Road } from '../src/map-file.ts'

const crossing = (): Road[] => [
  { id: 'a', surface: 'asphalt', width: 10, points: [[-150, 0], [150, 0]] },
  { id: 'b', surface: 'asphalt', width: 10, points: [[0, -150], [0, 150]] },
]
const mapOf = (roads = crossing()): BridgeMap => ({ roads })

/** Takes requests as a worker does, and answers when the test says so. A warning tells that the answer came from here. */
function fakeWorker() {
  const requests: BridgeRequest[] = []
  const transfers: ArrayBuffer[][] = []
  const worker = Object.assign(new EventTarget(), {
    postMessage: (request: BridgeRequest, transfer: ArrayBuffer[]) => {
      requests.push(request)
      transfers.push(transfer)
    },
  })
  const reply = ({ request, roads }: BridgeRequest) => {
    const data: BridgeReply = { request, bridges: [], warnings: [{ id: roads[0].id, message: 'from the worker' }] }
    worker.dispatchEvent(new MessageEvent('message', { data }))
  }
  return { worker, requests, reply, transfers }
}

test('the worker starts at the first call, answers in order, and is asked once for the same array', async () => {
  const { worker, requests, reply } = fakeWorker()
  let started = 0
  const find = createBridgeFinder(() => {
    started++
    return worker
  })
  assert.equal(started, 0)
  const first = mapOf(), second = mapOf(crossing().toReversed())
  const one = find(first), two = find(second)
  assert.equal(find({ ...first }), one)
  assert.equal(started, 1)
  assert.deepEqual(requests.map(({ roads }) => roads), [first.roads, second.roads])
  requests.forEach(reply)
  assert.deepEqual((await one).warnings.map(({ id }) => id), ['a'])
  assert.deepEqual((await two).warnings.map(({ id }) => id), ['b'])
  assert.equal(find(second), two)
  assert.equal(requests.length, 2)
})

test('the land goes to the worker as one list of whole numbers that is handed over, and land or a garage that changes is asked again', () => {
  const { worker, requests, transfers } = fakeWorker()
  const find = createBridgeFinder(() => worker)
  const land: LandCorner[] = [[-3, 25, 0.1], [4, 0, -100], [500, -500, 33.3]]
  const map: BridgeMap = { ...mapOf(), land }
  const first = find(map)
  assert.deepEqual(requests[0].land, new Int32Array([-3, 25, 1, 4, 0, -1000, 500, -500, 333]))
  assert.equal(transfers[0].length, 1)
  assert.equal(transfers[0][0], requests[0].land?.buffer)
  assert.deepEqual(unpackLand(requests[0].land!), land)
  assert.equal(find({ ...map }), first)
  find({ ...map, land: [...land] })
  // The land under the garage is flat: a new one, also one that only moved, is asked again
  const garage = { id: 'garage', x: 500, z: 500, turn: 0 }
  const garaged = { ...map, garage }
  const found = find(garaged)
  assert.equal(find({ ...garaged }), found)
  assert.equal(requests.length, 3)
  assert.deepEqual(requests[2].garage, garage)
  find({ ...map, garage: { ...garage, x: 504 } })
  assert.equal(requests.length, 4)
  find({ roads: map.roads })
  assert.equal(requests[4].land, undefined)
  assert.equal(requests[4].garage, undefined)
  assert.deepEqual(transfers[4], [])
})

test('an error of the worker: the calls that wait and all later ones are calculated on the page', async () => {
  for (const type of ['error', 'messageerror']) {
    const { worker, requests, reply } = fakeWorker()
    const find = createBridgeFinder(() => worker)
    const answered = find(mapOf())
    reply(requests[0])
    const map = mapOf()
    const waiting = find(map)
    worker.dispatchEvent(new Event(type))
    assert.deepEqual(await waiting, bridgesOf(map), type)
    assert.equal((await answered).warnings[0].message, 'from the worker')
    assert.deepEqual(await find(mapOf()), bridgesOf(mapOf()))
    assert.equal(requests.length, 2)
  }
  // The error comes while nothing waits
  const { worker, requests, reply } = fakeWorker()
  const find = createBridgeFinder(() => worker)
  const one = find(mapOf())
  reply(requests[0])
  await one
  worker.dispatchEvent(new Event('error'))
  assert.deepEqual(await find(mapOf()), bridgesOf(mapOf()))
  assert.equal(requests.length, 1)
})

test('a worker that cannot start or take a request: the page calculates', async (t) => {
  const warn = t.mock.method(console, 'warn', () => {})
  let started = 0
  const cannotStart = createBridgeFinder(() => {
    started++
    throw new Error('no workers here')
  })
  const cannotTake = createBridgeFinder(() =>
    Object.assign(new EventTarget(), {
      postMessage: () => {
        throw new Error('not sent')
      },
    }),
  )
  for (const find of [cannotStart, cannotTake]) {
    assert.deepEqual(await find(mapOf()), bridgesOf(mapOf()))
    assert.deepEqual(await find(mapOf()), bridgesOf(mapOf()))
  }
  assert.equal(started, 1)
  assert.equal(warn.mock.callCount(), 2)
})

test('the worker keeps the points array of a road whose points did not change', () => {
  const first = crossing()
  assert.deepEqual(keepPoints([], first), first)
  const next = structuredClone(first)
  next[0].width = 6
  next[1].points[1] = [0, 151]
  next.push({ id: 'c', surface: 'dirt', width: 4, points: [[0, 0], [1, 1]] })
  const kept = keepPoints(first, next)
  assert.deepEqual(kept, next)
  assert.equal(kept[0].points, first[0].points)
  assert.equal(kept[1].points, next[1].points)
  assert.equal(kept[2].points, next[2].points)
  // A point more or less, and then the same again
  const longer = structuredClone(kept)
  longer[0].points.push([160, 0])
  const after = keepPoints(kept, longer)
  assert.equal(after[0].points, longer[0].points)
  assert.equal(after[1].points, next[1].points)
  assert.equal(keepPoints(after, structuredClone(after))[0].points, longer[0].points)
})

test('a changed height alone is a change, and a height 0 is the same as none', () => {
  const first = crossing()
  const next = structuredClone(first)
  const [x, z] = next[0].points[0]
  next[0].points[0] = [x, z, 2]
  const kept = keepPoints(first, next)
  assert.equal(kept[0].points, next[0].points)
  assert.equal(kept[1].points, first[1].points)
  const zero = structuredClone(first)
  zero[0].points[0] = [x, z, 0]
  assert.equal(keepPoints(first, zero)[0].points, first[0].points)
})
