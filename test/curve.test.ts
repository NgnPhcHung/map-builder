import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { curveOf, distanceToRoad, distanceToSegment, partOf, roadLine } from '../src/curve.ts'
import type { Point } from '../src/curve.ts'

const shared: { tolerance: number; roads: { name: string; points: Point[]; expected: { t: number; x: number; z: number }[] }[] } =
  JSON.parse(readFileSync(new URL('curve-points.json', import.meta.url), 'utf8'))

test('the curve gives the points of the shared file', () => {
  for (const { name, points, expected } of shared.roads) {
    for (const { t, x, z } of expected) {
      const got = curveOf(points).getPoint(t)
      assert.ok(Math.hypot(got.x - x, got.z - z) < shared.tolerance && got.y === 0, `${name} at ${t}`)
    }
  }
})

/** Centripetal Catmull-Rom by the Barry and Goldman pyramid, without Three.js. */
function own(points: Point[], t: number): Point {
  const mirror = (a: Point, b: Point): Point => [2 * a[0] - b[0], 2 * a[1] - b[1]]
  const all = [mirror(points[0], points[1]), ...points, mirror(points[points.length - 1], points[points.length - 2])]
  const i = Math.min(Math.floor(t * (points.length - 1)), points.length - 2)
  const [p0, p1, p2, p3] = all.slice(i, i + 4)
  const next = (from: number, a: Point, b: Point) => from + Math.hypot(b[0] - a[0], b[1] - a[1]) ** 0.5
  const t1 = next(0, p0, p1), t2 = next(t1, p1, p2), t3 = next(t2, p2, p3)
  const u = t1 + (t2 - t1) * (t * (points.length - 1) - i)
  const mix = (a: Point, b: Point, ta: number, tb: number): Point => [(a[0] * (tb - u) + b[0] * (u - ta)) / (tb - ta), (a[1] * (tb - u) + b[1] * (u - ta)) / (tb - ta)]
  const a1 = mix(p0, p1, 0, t1), a2 = mix(p1, p2, t1, t2), a3 = mix(p2, p3, t2, t3)
  return mix(mix(a1, a2, 0, t2), mix(a2, a3, t1, t3), t1, t2)
}

test('the shared file agrees with a calculation of its own', () => {
  for (const { name, points, expected } of shared.roads) {
    for (const { t, x, z } of expected) {
      const [ownX, ownZ] = own(points, t)
      assert.ok(Math.hypot(ownX - x, ownZ - z) < shared.tolerance, `${name} at ${t}: ${ownX} ${ownZ}`)
    }
  }
})

test('distance from a point to a road', () => {
  const line = roadLine([[0, 0], [100, 0]])
  assert.ok(Math.abs(distanceToRoad([50, 3], line) - 3) < 1e-9)
  assert.ok(Math.abs(distanceToRoad([-4, 3], line) - 5) < 1e-9)
  assert.equal(distanceToRoad([-4, 3], line, 10, true), 10)
})

test('the box of a road only skips work: the same distance as to every segment', () => {
  const line = roadLine([[-30, 10], [20, -5], [25, 40], [60, 60]])
  assert.deepEqual([line.minX, line.maxX], [Math.min(...line.samples.map(([x]) => x)), Math.max(...line.samples.map(([x]) => x))])
  for (let x = -60; x <= 90; x += 7) {
    for (let z = -40; z <= 90; z += 7) {
      const every = Math.min(...line.samples.slice(1).map((b, i) => distanceToSegment([x, z], line.samples[i], b)))
      for (const limit of [5, 20, Infinity]) assert.equal(distanceToRoad([x, z], line, limit), Math.min(every, limit))
    }
  }
})

test('a part of a road is cut exactly at its lengths, also of a road that became shorter', () => {
  const length = (points: Point[]) => points.slice(1).reduce((sum, [x, z], i) => sum + Math.hypot(x - points[i][0], z - points[i][1]), 0)
  const ends = (points: Point[]) => [points[0], points[points.length - 1]].map(([x, z]) => [Math.round(x * 1e6) / 1e6, Math.round(z * 1e6) / 1e6])
  const line = roadLine([[0, 0], [10, 0]])
  assert.deepEqual(ends(partOf(line, 2.25, 7.75)), [[2.25, 0], [7.75, 0]])
  assert.ok(Math.abs(length(partOf(line, 2.25, 7.75)) - 5.5) < 1e-9)
  // Past an end: only what is on the road
  assert.deepEqual(ends(partOf(line, -5, 20)), [[0, 0], [10, 0]])
  assert.deepEqual(ends(partOf(line, 8, 20)), [[8, 0], [10, 0]])
  assert.deepEqual(partOf(line, 10.001, 20), [])
  const none: Point[][] = [[], [[1, 1]]]
  for (const points of none) assert.deepEqual(partOf(roadLine(points), 0, 5), [])
  const bend = roadLine([[0, 0], [100, 0], [100, 100]])
  assert.ok(Math.abs(length(partOf(bend, 30.3, 151.7)) - 121.4) < 1e-9)
})
