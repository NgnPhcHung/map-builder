// Asks the worker for the bridges; calculates them on the page if there is no worker.
import type { BridgeReply, BridgeRequest } from './bridge-worker.ts'
import { bridgesOf } from './bridges.ts'
import type { Road } from './map-file.ts'

export type Found = ReturnType<typeof bridgesOf>
export type FindBridges = (roads: Road[]) => Promise<Found>
/** What the finder needs of a Worker, so a test can pass a fake one. */
export type BridgeWorker = EventTarget & { postMessage: (request: BridgeRequest) => void }

// Vite builds the worker file only when `new URL` stands inside `new Worker`
const startWorker = (): BridgeWorker => new Worker(new URL('./bridge-worker.ts', import.meta.url), { type: 'module' })

// In a promise, so an error of the calculation rejects it and no caller waits for ever
const onPage = (roads: Road[]) => new Promise<Found>((resolve) => resolve(bridgesOf(roads)))

/** The same roads array gives the same promise, so a save after a check calculates nothing again. */
export function createBridgeFinder(start: () => BridgeWorker = startWorker): FindBridges {
  const asked = new WeakMap<Road[], Promise<Found>>()
  const waiting = new Map<number, { roads: Road[]; resolve: (found: Found | Promise<Found>) => void }>()
  let worker: BridgeWorker | undefined
  let broken = false
  let count = 0

  const fail = () => {
    broken = true
    for (const { roads, resolve } of waiting.values()) resolve(onPage(roads))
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
  const send = (roads: Road[]) =>
    new Promise<Found>((resolve) => {
      const request = count++
      waiting.set(request, { roads, resolve })
      try {
        worker ??= connect()
        worker.postMessage({ request, roads })
      } catch (reason) {
        console.warn(reason)
        fail()
      }
    })

  return (roads) => {
    let found = asked.get(roads)
    if (!found) asked.set(roads, (found = broken ? onPage(roads) : send(roads)))
    return found
  }
}
