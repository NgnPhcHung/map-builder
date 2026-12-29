// The web worker that calculates the bridges, so the page never stops.
import { bridgesOf } from './bridges.ts'
import { heightOf } from './heights.ts'
import type { Garage, LandCorner, Road } from './map-file.ts'

// land: column, row and height in tenths of a metre for each corner, one after the other
export type BridgeRequest = { request: number; roads: Road[]; garage?: Garage; land?: Int32Array<ArrayBuffer> }
export type BridgeReply = { request: number } & ReturnType<typeof bridgesOf>

export function packLand(land: readonly LandCorner[]): Int32Array<ArrayBuffer> {
  const packed = new Int32Array(3 * land.length)
  land.forEach(([column, row, height], i) => {
    packed[3 * i] = column
    packed[3 * i + 1] = row
    packed[3 * i + 2] = Math.round(height * 10)
  })
  return packed
}

export const unpackLand = (packed: Int32Array): LandCorner[] => Array.from({ length: packed.length / 3 }, (_, i): LandCorner => [packed[3 * i], packed[3 * i + 1], packed[3 * i + 2] / 10])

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
  addEventListener('message', ({ data: { request, roads, garage, land } }: MessageEvent<BridgeRequest>) => {
    last = keepPoints(last, roads)
    const reply: BridgeReply = { request, ...bridgesOf({ roads: last, garage, land: land && unpackLand(land) }) }
    postMessage(reply)
  })
}
