// The web worker that calculates the bridges, so the page never stops.
import { bridgesOf } from './bridges.ts'
import { heightOf } from './heights.ts'
import type { Road } from './map-file.ts'

export type BridgeRequest = { request: number; roads: Road[] }
export type BridgeReply = { request: number } & ReturnType<typeof bridgesOf>

/** A worker gets new arrays each time, and the caches of the calculation use the `points` array as key. So a road with the same points as in `last` keeps that array. */
export function keepPoints(last: readonly Road[], roads: readonly Road[]): Road[] {
  const known = new Map(last.map(({ id, points }) => [id, points]))
  return roads.map((road) => {
    const points = known.get(road.id)
    return points?.length === road.points.length && points.every((point, i) => point[0] === road.points[i][0] && point[1] === road.points[i][1] && heightOf(point) === heightOf(road.points[i])) ? { ...road, points } : road
  })
}

// Not in a worker when a test imports this file
if ('WorkerGlobalScope' in globalThis) {
  let last: Road[] = []
  addEventListener('message', ({ data: { request, roads } }: MessageEvent<BridgeRequest>) => {
    last = keepPoints(last, roads)
    const reply: BridgeReply = { request, ...bridgesOf(last) }
    postMessage(reply)
  })
}
