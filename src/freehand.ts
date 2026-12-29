import { distanceToSegment } from './curve.ts'
import type { Point } from './curve.ts'

// Sharp turns, in shares of the limit; chosen by measuring corners with sides of 30 to 1,000 m
const REACH = 14 // the extra point beside a corner is this far from it
const LONG = 21 // a shorter part beside a turn needs no extra point
const PULL = 10 // the sine of the turn times the length of the part: above this the curve swings too wide

const between = (a: Point, b: Point) => Math.hypot(b[0] - a[0], b[1] - a[1])

/** A long part beside a turn pulls the curve aside, by about 0.07 x its length x the sine of the turn. */
const swings = ([ax, az]: Point, [bx, bz]: Point, [cx, cz]: Point, length: number, limit: number) => {
  const ux = bx - ax, uz = bz - az, vx = cx - bx, vz = cz - bz
  return (Math.abs(ux * vz - uz * vx) / (Math.hypot(ux, uz) * Math.hypot(vx, vz))) * length > PULL * limit
}

/** The place `reach` metres from the first place of this line, on the line, and the index of the place after it. */
const reached = (line: Point[], reach: number): { i: number; at: Point } => {
  const i = line.findIndex((place) => between(line[0], place) >= reach)
  const [ax, az] = line[i - 1], [bx, bz] = line[i]
  const near = between(line[0], line[i - 1])
  const t = (reach - near) / (between(line[0], line[i]) - near)
  return { i, at: [ax + (bx - ax) * t, az + (bz - az) * t] }
}

/** Few points for a line drawn by hand. `add` answers all points so far: the kept ones, then the place of now. */
export function createFreehand(start: Point, limit: number): { add: (at: Point) => Point[] } {
  const kept: Point[] = []
  let window: Point[] = [] // the places since the last kept point
  let corner: Point | undefined // a kept corner that may still need an extra point after it

  const keptAfterCorner = (places: Point[]) => {
    const from = kept.at(-1)
    if (!from || from !== corner) return false
    const length = between(from, places[places.length - 1])
    if (length <= LONG * limit) return false
    const { i, at } = reached([from, ...places], REACH * limit)
    if (!swings(kept.at(-2) ?? start, from, at, length, limit)) return false
    kept.push(at)
    corner = undefined
    window = window.slice(i - 1)
    return true
  }

  return {
    add: (at) => {
      window.push(at)
      for (;;) {
        const from = kept.at(-1) ?? start
        let far = 0, most = limit
        window.forEach((place, i) => {
          const away = distanceToSegment(place, from, at)
          if (away > most) [far, most] = [i, away]
        })
        const turned = most > limit
        if (keptAfterCorner(turned ? window.slice(0, far + 1) : window)) continue
        if (!turned) break
        corner = window[far]
        const length = between(from, corner)
        // The extra point before the corner
        if (length > LONG * limit && swings(from, corner, at, length, limit)) {
          kept.push(reached([corner, ...window.slice(0, far).reverse(), from], REACH * limit).at)
        }
        kept.push(corner)
        window = window.slice(far + 1)
      }
      const last = kept.at(-1) ?? start
      if (at[0] === last[0] && at[1] === last[1]) return [...kept]
      // No very short last part
      const near = between(last, at) <= limit
      return [...(near ? kept.slice(0, -1) : kept), at]
    },
  }
}
