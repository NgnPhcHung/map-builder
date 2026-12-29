// Asks the worker for the bridges; calculates them on the page if there is no worker.
import { packLand } from './bridge-worker.ts'
import type { BridgeReply, BridgeRequest } from './bridge-worker.ts'
import { bridgesOf } from './bridges.ts'
import type { Gate, MapFile, Road } from './map-file.ts'

export type Found = ReturnType<typeof bridgesOf>
export type BridgeMap = Pick<MapFile, 'roads' | 'gates' | 'land'>
export type FindBridges = (map: BridgeMap) => Promise<Found>
/** What the finder needs of a Worker, so a test can pass a fake one. */
// A list of a map can be built anew with the same things in it
const sameItems = (a: readonly Gate[], b: readonly Gate[]) => a === b || (a.length === b.length && a.every((item, i) => item === b[i]))
/** Whether two maps have the same bridges. */
export const sameBridges = (a: BridgeMap, b: BridgeMap) => a.roads === b.roads && a.land === b.land && sameItems(a.gates, b.gates)
export type BridgeWorker = EventTarget & { postMessage: (request: BridgeRequest, transfer: ArrayBuffer[]) => void }

// Vite builds the worker file only when `new URL` stands inside `new Worker`
const startWorker = (): BridgeWorker => new Worker(new URL('./bridge-worker.ts', import.meta.url), { type: 'module' })

// In a promise, so an error of the calculation rejects it and no caller waits for ever
const onPage = (map: BridgeMap) => new Promise<Found>((resolve) => resolve(bridgesOf(map)))

/** The same roads, land and gates give the same promise, so a save after a check calculates nothing again. */
export function createBridgeFinder(start: () => BridgeWorker = startWorker): FindBridges {
  const asked = new WeakMap<Road[], { map: BridgeMap; found: Promise<Found> }>()
  const waiting = new Map<number, { map: BridgeMap; resolve: (found: Found | Promise<Found>) => void }>()
  let worker: BridgeWorker | undefined
  let broken = false
  let count = 0

  const fail = () => {
    broken = true
    for (const { map, resolve } of waiting.values()) resolve(onPage(map))
    waiting.clear()
  }
  const connect = () => {
    const made = start()
    made.addEventListener('message', (event) => {
      if (!(event instanceof MessageEvent)) return
      const { request, bridges, warnings }: BridgeReply = event.data
      waiting.get(request)?.resolve({ bridges, warnings })
      waiting.delete(request)
    })
    made.addEventListener('error', fail)
    made.addEventListener('messageerror', fail)
    return made
  }
  const send = (map: BridgeMap) =>
    new Promise<Found>((resolve) => {
      const request = count++
      waiting.set(request, { map, resolve })
      try {
        worker ??= connect()
        const land = map.land && packLand(map.land)
        worker.postMessage({ request, roads: map.roads, gates: map.gates, land }, land ? [land.buffer] : [])
      } catch (reason) {
        console.warn(reason)
        fail()
      }
    })

  return (map) => {
    const known = asked.get(map.roads)
    if (known && sameBridges(known.map, map)) return known.found
    const found = broken ? onPage(map) : send(map)
    asked.set(map.roads, { map, found })
    return found
  }
}
