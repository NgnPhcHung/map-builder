import assert from 'node:assert/strict'
import { test } from 'node:test'
import { distanceToRoad, distanceToSegment, lineOf } from '../src/curve.ts'
import type { Point } from '../src/curve.ts'
import { createFreehand } from '../src/freehand.ts'

/** Every answer of a line drawn through these places. */
const draw = (places: Point[], limit = 1.5) => {
  const line = createFreehand(places[0], limit)
  return places.slice(1).map((at) => line.add(at))
}

const quarter = Array.from({ length: 158 }, (_, i): Point => {
  const angle = Math.min(i / 100, Math.PI / 2)
  return [100 * Math.sin(angle), 100 - 100 * Math.cos(angle)]
})

test('a quarter circle gives few points, and the curve through them holds the drawn line', () => {
  const points = draw(quarter).at(-1) ?? []
  assert.ok(points.length <= 9, `${points.length} points`)
  assert.deepEqual(points.at(-1), quarter.at(-1))
  const curve = lineOf([quarter[0], ...points])
  for (const place of quarter) assert.ok(distanceToRoad(place, curve) <= 1.5, `${place} is ${distanceToRoad(place, curve)} m away`)
})

test('shakes smaller than the limit give no points', () => {
  const places = Array.from({ length: 201 }, (_, i): Point => [i, i % 200 === 0 ? 0 : i % 2 ? 0.5 : -0.5])
  assert.deepEqual(draw(places).at(-1), [[200, 0]])
})

test('a right angle keeps a point at the corner', () => {
  const places: Point[] = [...Array.from({ length: 51 }, (_, i): Point => [i, 0]), ...Array.from({ length: 50 }, (_, i): Point => [50, i + 1])]
  const points = draw(places).at(-1) ?? []
  assert.ok(points.some(([x, z]) => Math.hypot(x - 50, z) <= 1.5), JSON.stringify(points))
  assert.deepEqual(points.at(-1), [50, 50])
})

test('kept points stay the same when more places come', () => {
  const answers = draw(quarter)
  const last = answers.at(-1) ?? []
  // All but the place of now
  for (const answer of answers) assert.deepEqual(answer.slice(0, -1), last.slice(0, answer.length - 1))
})

test('the last kept point is left out while the place of now is near it, and is not forgotten', () => {
  const line = createFreehand([0, 0], 1.5)
  line.add([30, 0])
  assert.deepEqual(line.add([30, 2]), [[30, 0], [30, 2]])
  assert.deepEqual(line.add([30, 1.4]), [[30, 1.4]])
  assert.deepEqual(line.add([30, 10]), [[30, 0], [30, 10]])
})

test('back to the start by the same way, or with equal places: never two equal points next to each other', () => {
  const out = Array.from({ length: 31 }, (_, i): Point => [i, 0])
  const places = [...out, ...out.toReversed()].flatMap((place) => [place, place])
  for (const points of draw(places)) {
    const road = [places[0], ...points]
    for (let i = 1; i < road.length; i++) assert.notDeepEqual(road[i], road[i - 1], JSON.stringify(road))
  }
  assert.deepEqual(draw(places).at(-1), [[30, 0], [0, 0]])
})

// -- Sharp turns: the road is a curve through the points, so a long part beside a turn pulls it aside --

/** A place each metre along straight parts from corner to corner. */
const along = (...corners: Point[]) => corners.slice(1).reduce<Point[]>((places, [x, z], i) => {
  const [ax, az] = corners[i]
  const steps = Math.ceil(Math.hypot(x - ax, z - az))
  for (let k = 1; k <= steps; k++) places.push([ax + ((x - ax) * k) / steps, az + ((z - az) * k) / steps])
  return places
}, [corners[0]])

const turn = (degrees: number, side: number): Point[] => {
  const angle = (degrees * Math.PI) / 180
  return [[0, 0], [side, 0], [side + side * Math.cos(angle), side * Math.sin(angle)]]
}

/** The largest distance from the line through the corners to the road, or from the road to that line. */
const apart = (corners: Point[], drawn: Point[], limit: number) => {
  const road = lineOf([drawn[0], ...(draw(drawn, limit).at(-1) ?? [])])
  const toRoad = Math.max(...along(...corners).map((place) => distanceToRoad(place, road)))
  const toLine = Math.max(...road.samples.map((sample) => Math.min(...corners.slice(1).map((to, i) => distanceToSegment(sample, corners[i], to)))))
  return Math.max(toRoad, toLine)
}

const sharp: [name: string, corners: Point[], limit: number, drawn?: Point[]][] = [
  ['right angle, 50 m sides', turn(90, 50), 1.5],
  ['right angle, 200 m sides', turn(90, 200), 1.5],
  ['right angle, 1000 m sides', turn(90, 1000), 1.5],
  ['right angle, 1000 m sides, far zoom', turn(90, 1000), 15],
  ['turn of 135 degrees, 100 m sides', turn(135, 100), 1.5],
  ['turn of 10 degrees, 1000 m sides', turn(10, 1000), 1.5],
  ['zigzag of five right angles, 60 m sides', [[0, 0], [60, 0], [60, 60], [120, 60], [120, 120], [180, 120], [180, 180]], 1.5],
  ['right angle with mouse places far apart', turn(90, 1000), 1.5, turn(90, 1000)],
]

for (const [name, corners, limit, drawn = along(...corners)] of sharp)
  test(`${name}: the road stays near the drawn line`, () => {
    const far = apart(corners, drawn, limit)
    assert.ok(far <= 2 * limit, `${far.toFixed(2)} m apart`)
  })

test('at a sharp turn too: kept points stay, and no two equal points are next to each other', () => {
  for (const [name, corners, limit, drawn = along(...corners)] of sharp) {
    const answers = draw(drawn, limit)
    const last = answers.at(-1) ?? []
    for (const answer of answers) {
      assert.deepEqual(answer.slice(0, -1), last.slice(0, answer.length - 1), name)
      const road = [drawn[0], ...answer]
      for (let i = 1; i < road.length; i++) assert.notDeepEqual(road[i], road[i - 1], name)
    }
  }
})

test('a gentle curve gets no extra points', () => {
  for (const [radius, most] of [[200, 12], [500, 20], [1000, 28]]) {
    const drawn = Array.from({ length: Math.ceil((radius * Math.PI) / 2) + 1 }, (_, i): Point => {
      const angle = Math.min(i / radius, Math.PI / 2)
      return [radius * Math.sin(angle), radius - radius * Math.cos(angle)]
    })
    const points = draw(drawn).at(-1) ?? []
    assert.ok(points.length <= most, `radius ${radius}: ${points.length} points`)
  }
})

test('a long line stays fast', () => {
  const places = along([0, 0], [2000, 0], [2000, 2000])
  const started = performance.now()
  draw(places)
  assert.ok(performance.now() - started < 2000, `${performance.now() - started} ms for ${places.length} places`)
})
