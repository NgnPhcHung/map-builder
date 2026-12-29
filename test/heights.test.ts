import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { lineOf, stepsOf } from '../src/curve.ts'
import type { RoadPoint } from '../src/curve.ts'
import { hasHeights, heightAt, heightOf, percentOf, raisedOf, steepestOf, takeOffOf, withHeight } from '../src/heights.ts'

const shared: { heightTolerance: number; steepestTolerance: number; roads: { name: string; points: RoadPoint[]; steepest: number; heights: { at: number; height: number }[] }[] } =
  JSON.parse(readFileSync(new URL('road-heights.json', import.meta.url), 'utf8'))

/** Metres along the road to each of its points. */
function distancesOf(points: RoadPoint[]): number[] {
  const { samples } = lineOf(points)
  const found = [0]
  let sample = 0
  let metres = 0
  for (let i = 1; i < points.length; i++) {
    for (let k = 0; k < stepsOf(points[i - 1], points[i]); k++, sample++) metres += Math.hypot(samples[sample + 1][0] - samples[sample][0], samples[sample + 1][1] - samples[sample][1])
    found.push(metres)
  }
  return found
}

// Bends, unequal parts, ups and downs, a flat top and parts at 0
const rough: RoadPoint[][] = [
  [[0, 0], [10, 0, 8], [200, 5, 9], [210, 40, 60], [150, 90, 60], [100, 90], [40, 120], [0, 90, 3]],
  [[0, 0, 100], [3, 0], [4, 0, 0.01], [500, 0, 0.02], [501, 30, 90], [520, 60, 91]],
]

test('the shared cases: heights and the steepest slope', () => {
  assert.ok(shared.roads.length >= 4)
  for (const { name, points, steepest, heights } of shared.roads) {
    for (const { at, height } of heights) assert.ok(Math.abs(heightAt(points, at) - height) <= shared.heightTolerance, `${name} at ${at}: ${heightAt(points, at)}`)
    assert.ok(Math.abs(steepestOf(points) * 100 - steepest) <= shared.steepestTolerance, `${name}: ${steepestOf(points)}`)
  }
})

test('the road goes through every height, never past it, and the ends stay after the road', () => {
  for (const points of rough) {
    const s = distancesOf(points)
    for (let i = 0; i < points.length - 1; i++) {
      const from = heightOf(points[i]), to = heightOf(points[i + 1])
      assert.ok(Math.abs(heightAt(points, s[i]) - from) < 1e-9, `point ${i}`)
      let last = from
      for (let k = 1; k <= 1000; k++) {
        const height = heightAt(points, s[i] + ((s[i + 1] - s[i]) * k) / 1000)
        assert.ok(height >= Math.min(from, to) - 1e-9 && height <= Math.max(from, to) + 1e-9, `past the points in part ${i}: ${height}`)
        assert.ok(to >= from ? height >= last - 1e-9 : height <= last + 1e-9, `not one way in part ${i}`)
        last = height
      }
    }
    assert.equal(heightAt(points, -5), heightOf(points[0]))
    assert.ok(Math.abs(heightAt(points, s[s.length - 1] + 5) - heightOf(points[points.length - 1])) < 1e-9)
  }
})

test('a part between two points at 0 is exactly 0', () => {
  const points: RoadPoint[] = [[0, 0, 7], [30, 0], [90, 40], [100, 90, 4]]
  const [, from, to] = distancesOf(points)
  for (let at = from; at <= to; at += (to - from) / 500) assert.equal(heightAt(points, at), 0)
})

test('the steepest slope is the largest one, up or down', () => {
  for (const points of rough) {
    const s = distancesOf(points)
    const length = s[s.length - 1]
    let found = 0
    for (let at = 0; at < length; at += 0.002) found = Math.max(found, Math.abs(heightAt(points, at + 0.001) - heightAt(points, at)) / 0.001)
    assert.ok(found <= steepestOf(points) + 1e-6, `${found} is over ${steepestOf(points)}`)
    assert.ok(steepestOf(points) - found < steepestOf(points) * 0.01, `${found} is far below ${steepestOf(points)}`)
  }
  assert.equal(steepestOf([[0, 0], [100, 0]]), 0)
  assert.equal(steepestOf([[0, 0, 4]]), 0)
  assert.equal(steepestOf([]), 0)
})

test('the percent is rounded up, so a slope over a limit never reads as the limit', () => {
  const climb = (height: number): RoadPoint[] => [[0, 0], [100, 0, height]]
  assert.equal(percentOf(climb(8)), 12)
  assert.equal(percentOf(climb(8.001)), 12.1)
  assert.equal(percentOf(climb(7.99)), 12)
  assert.equal(percentOf(climb(7.9)), 11.9)
})

test('the raised parts are the parts with a height above 0 at one end or both', () => {
  const points: RoadPoint[] = [[0, 0], [10, 0], [20, 0, 1], [30, 0, 2], [40, 0], [50, 0]]
  assert.deepEqual(raisedOf(points).map(({ from, to }) => [Math.round(from), Math.round(to)]), [[10, 20], [20, 30], [30, 40]])
  assert.deepEqual(raisedOf([[0, 0], [10, 0]]), [])
})

test('a height 0 is not written', () => {
  assert.deepEqual(withHeight([1, 2, 5], 0), [1, 2])
  assert.deepEqual(withHeight([1, 2], 3), [1, 2, 3])
})

test('a part shorter than 0.000001 m has rise 0', () => {
  const points: RoadPoint[] = [[0, 100], [5e-324, 100, 50], [1e-323, 100, 100]]
  assert.ok(Number.isFinite(heightAt(points, 0)))
  assert.ok(percentOf(points) === 0) // it can be -0
})

/** km/h from a bend of the height, in metres per metre and metre. */
const speedOf = (bend: number) => Math.sqrt(9.81 / bend) * 3.6

test('the speed at which the bike leaves the ground on a hill top', () => {
  const near = (points: RoadPoint[], speed: number) => assert.ok(Math.abs(takeOffOf(points) - speed) < 1e-6, `${takeOffOf(points)} is not ${speed}`)
  // Level at both ends: the bend at the top is 6 H / L^2
  const sharp = speedOf((6 * 9) / 100 ** 2)
  assert.equal(Math.floor(sharp), 153)
  near([[0, 0], [100, 0, 9]], sharp)
  near([[0, 0], [100, 0, 9], [200, 0]], sharp) // the middle point of three
  near([[0, 0, 9], [100, 0, 9], [200, 0]], sharp) // the start of a descent
  near([[0, 0], [100, 0, 9], [200, 0], [250, 0, 9], [300, 0]], speedOf((6 * 9) / 50 ** 2)) // the lowest of two
  assert.equal(takeOffOf([[0, 0], [100, 0]]), Infinity)
  assert.equal(takeOffOf([[0, 0, 5], [100, 0, 5]]), Infinity)
  assert.equal(takeOffOf([]), Infinity)
})

test('a valley does not count', () => {
  // The sharpest bend is the valley at 100 m (61 km/h if it counted), the sharpest top gives 124 km/h
  assert.ok(takeOffOf([[0, 0], [100, 0], [110, 0, 1], [710, 0, 181]]) > 100)
})

test('the speed agrees with a second difference of the height on random roads', () => {
  let seed = 1
  const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647
  const step = 1e-3
  for (let road = 0; road < 200; road++) {
    let x = 0
    const points: RoadPoint[] = Array.from({ length: 2 + Math.floor(random() * 6) }, () => [(x += 20 + random() * 100), random() * 40, random() * 30])
    const s = distancesOf(points)
    let lowest = 0
    // In a part the bend is a straight line: the lowest is next to an end
    for (let i = 1; i < s.length; i++) {
      for (const at of [s[i - 1] + step, s[i] - step]) lowest = Math.min(lowest, (heightAt(points, at - step) - 2 * heightAt(points, at) + heightAt(points, at + step)) / step ** 2)
    }
    assert.ok(Math.abs(takeOffOf(points) / speedOf(-lowest) - 1) < 1e-3, `road ${road}: ${takeOffOf(points)} and ${speedOf(-lowest)}`)
  }
})

test('a height below 0 counts as one above: hills, valleys, parts and speed', () => {
  const up: RoadPoint[] = [[0, 0], [10, 0], [20, 0, 2], [30, 0], [40, 0]]
  const down = up.map((point) => withHeight(point, -heightOf(point)))
  assert.equal(hasHeights(down), true)
  assert.equal(hasHeights([[0, 0, 0], [10, 0]]), false)
  assert.deepEqual(raisedOf(down), raisedOf(up))
  assert.equal(steepestOf(down), steepestOf(up))
  assert.equal(percentOf(down), percentOf(up))
  // The sharpest hill top of the valley is at its edges, where the sharpest bend up was on the hill
  assert.ok(Number.isFinite(takeOffOf(down)))
  assert.ok(takeOffOf([[0, 0], [50, 0, -5], [100, 0, -5]]) < Infinity)
})
