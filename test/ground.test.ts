import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import type { RoadPoint } from '../src/curve.ts'
import { FLAT, LAND_TILE, columnOf, flatCorners, groundOf, keyOf, rowOf } from '../src/ground.ts'
import type { Ground } from '../src/ground.ts'
import { heightAt } from '../src/heights.ts'
import { LIMITS } from '../src/map-file.ts'
import type { Garage, LandCorner, MapFile, Road } from '../src/map-file.ts'
import { measureLine } from '../src/meetings.ts'
import { toWorld } from '../src/walls.ts'

const road = (id: string, points: RoadPoint[], more: Partial<Road> = {}): Road => ({ id, surface: 'dirt', width: 6, points, ...more })
const own = (id: string, points: RoadPoint[], more: Partial<Road> = {}): Road => road(id, points, { ownHeight: true, ...more })
const TODAY: Garage = { id: 'garage', x: 8, z: 21.5, turn: 0 }
const ground = (roads: Road[], land: LandCorner[] = []) => groundOf({ roads, garage: TODAY, land })

const stepsIn = ({ steps }: Ground) => steps.map(({ roads, heights }) => [roads, heights.map((height) => Math.round(height * 1e6) / 1e6)])

const near = (actual: number, expected: number, what = '') => assert.ok(Math.abs(actual - expected) < 1e-6, `${what} ${actual} is not ${expected}`)

/** Corners of columns c0 to c1 and rows r0 to r1 with the height of `at`. */
const paint = (c0: number, c1: number, r0: number, r1: number, at: (column: number, row: number) => number): LandCorner[] => {
  const land: LandCorner[] = []
  for (let column = c0; column <= c1; column++) {
    for (let row = r0; row <= r1; row++) if (at(column, row)) land.push([column, row, at(column, row)])
  }
  return land
}

test('without painted land and without "Own height" the ground is flat', () => {
  assert.equal(ground([road('a', [[0, 0, 5], [100, 0]])]), FLAT)
  assert.equal(ground([own('a', [[0, 0], [100, 0]])]), FLAT)
  assert.equal(groundOf({ roads: [] }), FLAT)
  assert.equal(groundOf({ roads: [], garage: TODAY }), FLAT)
  assert.equal(FLAT.isFlat, true)
  assert.equal(FLAT.landAt(12, 34), 0)
  assert.equal(FLAT.paintedAt(12, 34), 0)
  assert.equal(FLAT.cornerAt(3, 4), 0)
  assert.deepEqual([...FLAT.corners()], [])
  assert.deepEqual(FLAT.steps, [])
  assert.equal(FLAT.baseAt(road('a', [[0, 0], [100, 0]]), 50), 0)
})

test('an end at the edge of the map has the land under it too', () => {
  // The last column of a map is at x = the limit
  const x = LIMITS.coordinate, last = x / 4
  const edge = road('a', [[x - 100, 40], [x, 40]])
  const { baseAt, paintedAt } = ground([edge], paint(last - 30, last, 5, 15, () => 4))
  near(paintedAt(x, 40), 4, 'land at the edge')
  near(baseAt(edge, 100), 4, 'end of the road')
})

test('the same arrays give the same ground', () => {
  const map = { roads: [road('a', [[0, 0], [100, 0]])], garage: TODAY, land: paint(10, 10, 0, 0, () => 2) }
  assert.equal(groundOf(map), groundOf({ ...map }))
  assert.notEqual(groundOf(map), groundOf({ ...map, land: [...map.land] }))
  assert.notEqual(groundOf(map), groundOf({ ...map, garage: { ...TODAY } }))
})

test('two triangles in a square, with the diagonal from [column, row] to [column + 1, row + 1]', () => {
  const land: LandCorner[] = [[10, 10, 1], [11, 10, 2], [11, 11, 4], [10, 11, 8]]
  const { paintedAt, landAt, cornerAt, isFlat } = ground([], land)
  assert.equal(isFlat, false)
  // At (43, 41): u = 0.75, v = 0.25, the side of [11, 10]: 1 + 0.75 * (2 - 1) + 0.25 * (4 - 2)
  near(paintedAt(43, 41), 2.25)
  // At (41, 43): the side of [10, 11]: 1 + 0.75 * (8 - 1) + 0.25 * (4 - 8)
  near(paintedAt(41, 43), 5.25)
  near(landAt(43, 41), 2.25)
  near(landAt(41, 43), 5.25)
  near(cornerAt(10, 11), 8)
  near(cornerAt(12, 12), 0)
})

test('a road has the mean of the painted land at 41 places, and at its ends exactly the land under it', () => {
  // Land (x - 80) / 4 from x = 80 to 120
  const a = road('a', [[0, 0], [100, 0]])
  const { baseAt, paintedAt } = ground([a], paint(21, 30, -5, 5, (column) => column - 20))
  near(paintedAt(90, 0), 2.5)
  // At 90: 10 m to each side, the places 80, 80.5 ... 100, a straight slope
  near(baseAt(a, 90), 2.5)
  // At 85: 15 m to each side, the places 70, 70.75 ... 100, the first 14 of them on flat land:
  // the sum of (0.75 k - 10) / 4 for k from 14 to 40 is 69.1875
  near(baseAt(a, 85), 69.1875 / 41)
  near(baseAt(a, 100), 5)
  near(baseAt(a, 0), 0)
  near(baseAt(a, 500), 5, 'past the end')
})

test('the two ends of a closed ring have one height', () => {
  const ring = road('a', [[100, 100], [140, 100], [140, 140], [100, 140], [100, 100]])
  const { baseAt } = ground([ring], [[25, 25, 5]])
  near(baseAt(ring, 0), 5)
  near(baseAt(ring, 10000), 5)
})

// A ridge along x = 100: land x / 4 up to there, then down again
const ridge = paint(1, 49, -55, 5, (column) => (column <= 25 ? column : 50 - column))
const east = road('a', [[0, -100], [200, -100]])
const north = (id: string, x: number) => road(id, [[x, -200], [x, 0]])
// The mean of 25 - |x - 100| / 4 at 80, 81 ... 120
const H = 25 - 420 / 41 / 4

test('two crossing roads are level for 10 m on each side, at the height of the first one', () => {
  const b = north('b', 100)
  const { baseAt } = ground([east, b], ridge)
  for (const at of [90, 100, 110]) {
    near(baseAt(east, at), H, `east ${at}`)
    near(baseAt(b, at), H, `north ${at}`)
  }
  // Halfway at 30 m, free at 50 m. The land along b is 25 everywhere
  near(baseAt(b, 130), (H + 25) / 2)
  near(baseAt(b, 70), (H + 25) / 2)
  near(baseAt(b, 150), 25)
  near(baseAt(east, 130), (H + 17.5) / 2)
  near(baseAt(east, 150), 12.5)
  // The other order: the land along b gives the height
  near(ground([b, east], ridge).baseAt(east, 100), 25)
})

test('between two meetings less than 80 m apart a road goes from one height to the next', () => {
  const b = north('b', 100), c = north('c', 150)
  const { baseAt } = ground([east, b, c], ridge)
  near(baseAt(c, 100), 12.5)
  near(baseAt(east, 140), 12.5)
  near(baseAt(east, 125), (H + 12.5) / 2)
})

test('level parts over each other: the first meeting along the road gives the height', () => {
  const b = north('b', 100), d = north('d', 115)
  const { baseAt } = ground([east, b, d], ridge)
  near(baseAt(east, 115), H)
  near(baseAt(east, 125), H)
  near(baseAt(d, 100), H)
})

test('a road that ends on one with "Own height" takes its height there', () => {
  const high = own('o', [[100, -140, 8], [100, -60, 8]])
  const low = road('f', [[0, -100, 0], [100, -100]])
  const { baseAt, isFlat } = ground([low, high])
  assert.equal(isFlat, false)
  near(baseAt(low, 100), 8)
  near(baseAt(low, 90), 8)
  near(baseAt(low, 70), 4)
  near(baseAt(low, 50), 0)
  near(baseAt(high, 40), 0, 'the road with "Own height" has its points only')
})

test('beside a road the land is level, then 1 on 1.5, then free', () => {
  // Corner row -47 is 12 m beside the road: 20 - 2.5 / 1.5. Row -41 is 36 m: 20 - 26.5 / 1.5
  for (const sign of [1, -1]) {
    const { cornerAt } = ground([own('a', [[-100, -200, 20 * sign], [100, -200, 20 * sign]])])
    near(cornerAt(0, -50), 20 * sign)
    near(cornerAt(0, -48), 20 * sign)
    near(cornerAt(0, -47), (20 - 2.5 / 1.5) * sign)
    near(cornerAt(0, -41), (20 - 26.5 / 1.5) * sign)
    near(cornerAt(0, -40), 0)
    near(cornerAt(0, -59), (20 - 26.5 / 1.5) * sign)
  }
  // A road of 20 m is level to 16 m
  const wide = ground([own('a', [[-100, -200, 20], [100, -200, 20]], { width: 20 })])
  near(wide.cornerAt(0, -46), 20)
  near(wide.cornerAt(0, -45), 20 - 4 / 1.5)
})

test('the nearest road wins, and at the same distance the first one', () => {
  const a = own('a', [[-100, -200, 5], [100, -200, 5]])
  const b = own('b', [[-100, -225, 10], [100, -225, 10]])
  const two = ground([a, b])
  // Row -53 is 12 m from a and 13 m from b: b gives 10 - 3.5 / 1.5, then a clamps it to 5 + 2.5 / 1.5
  near(two.cornerAt(0, -53), 5 + 2.5 / 1.5)
  near(two.cornerAt(0, -54), 10)
  // 12 m from a and 13 m from b the banks allow 2.5 / 1.5 and 3.5 / 1.5: 1 m of the 5 is left
  assert.deepEqual(stepsIn(two), [[['a', 'b'], [5, 10]]])
  const even = own('b', [[-100, -224, 10], [100, -224, 10]])
  near(ground([a, even]).cornerAt(0, -53), 5 + 2.5 / 1.5)
  near(ground([even, a]).cornerAt(0, -53), 10 - 2.5 / 1.5)
})

test('two level parts over each other, more than 0.5 m apart, are a step', () => {
  // 14 m wide roads are level to 13 m: 25 m apart they are over each other
  const at = (z: number, height: number, id: string) => own(id, [[-100, z, height], [100, z, height]], { width: 14 })
  const [step, ...more] = ground([at(-200, 5, 'a'), at(-225, 10, 'b')]).steps
  assert.deepEqual(more, [])
  assert.deepEqual(step.roads, ['a', 'b'])
  near(step.heights[0], 5)
  near(step.heights[1], 10)
  // At the place of the step, what the two roads allow is more than 0.5 m apart
  const [, z] = step.at
  assert.ok(5 - (Math.max(Math.abs(z + 200) - 13, 0) + Math.max(Math.abs(z + 225) - 13, 0)) / 1.5 > 0.5, String(step.at))
  // 27 m apart the banks have 1 m to share, not enough for 5 m; 34 m apart they have 8 m
  assert.equal(ground([at(-200, 5, 'a'), at(-227, 10, 'b')]).steps.length, 1)
  assert.deepEqual(ground([at(-200, 5, 'a'), at(-234, 10, 'b')]).steps, [])
  assert.deepEqual(ground([at(-200, 5, 'a'), at(-225, 5.5, 'b')]).steps, [])
})

const level = (z: number, height: number, id: string) => own(id, [[-100, z, height], [100, z, height]])

test('a step is where the heights that two banks allow are more than 0.5 m apart', () => {
  // 25 m apart, 9.5 m level each: 6 m of bank between them, 4 m of height
  const two = ground([level(-200, 5, 'a'), level(-225, 9.6, 'b')])
  assert.deepEqual(stepsIn(two), [[['a', 'b'], [5, 9.6]]])
  // Only the corners 12 m from a and 13 m from b have both on a bank
  assert.equal(two.steps[0].at[1], -212)
  assert.deepEqual(ground([level(-200, 5, 'a'), level(-225, 9.5, 'b')]).steps, [])
})

test('a step can be far from both level parts, on a road that the land does not move', () => {
  // 78 m apart: 59 m of bank, 39.33 m of height. 80 m apart: 40.67 m
  const flat = (z: number) => road('b', [[-100, z], [100, z]])
  assert.deepEqual(stepsIn(ground([level(-200, 40, 'a'), flat(-278)])), [[['a', 'b'], [40, 0]]])
  assert.deepEqual(ground([level(-200, 40, 'a'), flat(-280)]).steps, [])
})

test('a pair of roads has one step, the one with the largest difference of the heights', () => {
  const rising = own('a', [[-100, -200, 5], [100, -200, 15]])
  const [step, ...more] = ground([rising, level(-225, 0, 'b')]).steps
  assert.deepEqual(more, [])
  near(step.heights[0], 15)
  near(step.heights[1], 0)
})

test('the bank of a narrow road does not cut the level part of a wide one', () => {
  // 16 m from both: inside the 21 m level of the wide road, 6.5 m up the bank of the narrow one
  const wide = own('wide', [[-100, -200, 5], [100, -200, 5]], { width: 30 })
  assert.equal(ground([wide, level(-232, 10, 'narrow')]).cornerAt(0, -54), 5)
  // 12 m from the narrow road and nearer to it than to the wide one: still the level part
  assert.equal(ground([wide, level(-228, 10, 'narrow')]).cornerAt(0, -54), 5)
  assert.equal(ground([level(-228, 10, 'narrow'), wide]).cornerAt(0, -54), 5)
})

test('a road stays at a corner whose nearest part is the one of the corner before', () => {
  // 10 m and 8.25 m past the end of a bent road: in float numbers the box of that part can look farther than the part itself
  const bent = own('a', [[-70, -154, 7], [-18, -158, 7], [4, -166, 7]], { width: 18 })
  const { cornerAt } = ground([bent])
  near(cornerAt(3, -43), 7)
  near(cornerAt(3, -42), 7)
})

// A ring with a straight part on both sides of its join at 0, -300
const ring = road('ring', [[0, -300], [30, -300], [60, -300], [60, -240], [0, -240], [0, -270], [0, -300]])
const ringLength = measureLine(ring.points, ring.width).length

test('a meeting near one end of a closed ring counts from the other end too', () => {
  const crossing = own('x', [[15, -350, 8], [15, -250, 8]])
  const { baseAt } = ground([ring, crossing])
  near(baseAt(ring, 15), 8)
  // 5 m before the level part, from both ends: 8 - 8 * t * t * (3 - 2 * t) with t = 5 / 40
  near(baseAt(ring, 0), 7.65625)
  near(baseAt(ring, Infinity), 7.65625)
  // 15 m before the level part over the join: t = 15 / 40
  near(baseAt(ring, ringLength - 10), 5.46875)
})

test('level parts over the join of a ring share a height, "first" counts from its start', () => {
  // 11 m after the start and 8 m before the end: 19 m over the join
  const first = own('x', [[11, -350, 8], [11, -250, 8]])
  const second = own('z', [[-50, -292, 4], [10, -292, 4]], { width: 4 })
  const { baseAt } = ground([ring, first, second])
  for (const metres of [0, 11, ringLength - 8, ringLength]) near(baseAt(ring, metres), 8, `at ${metres}`)
})

test('a road that ends on one with "Own height" is at its height there, also when another meeting is first', () => {
  const low = road('low', [[0, -100], [100, -100]])
  const north = road('north', [[85, -150], [85, -50]])
  const high = own('high', [[100, -150, 8], [100, -50, 8]])
  for (const roads of [[north, low, high], [low, north, high]]) {
    const { baseAt } = ground(roads)
    near(baseAt(low, 100), 8)
    // The crossing 15 m before the end shares the height of the end
    near(baseAt(low, 85), 8)
    near(baseAt(north, 50), 8)
    // 30 m before the level part: 8 - 8 * t * t * (3 - 2 * t) with t = 30 / 40
    near(baseAt(low, 45), 1.25)
  }
})

test('at the same place on a road, the first meeting is the one with the road that comes first in the map', () => {
  const low = road('low', [[0, 0], [260, 0]])
  // Both cross at 65 m, which in float numbers is 64.99999999999999 m for the first one
  const eight = own('eight', [[87, -45, 8], [43, 45, 8]])
  const four = own('four', [[45, -75, 4], [85, 75, 4]])
  near(ground([low, eight, four]).baseAt(low, 65), 8)
  near(ground([low, four, eight]).baseAt(low, 65), 4)
})

test('a crossing before an end: a road of "Own height" that ends 2 m past another one gives its crossing height', () => {
  const low = road('low', [[0, 0], [260, 0]])
  // 62 m from 8 m down to 4 m, and it crosses at 60 m: both meetings are at 120 m of low
  const past = own('past', [[120, -60, 8], [120, 2, 4]])
  const t = 60 / 62
  for (const roads of [[low, past], [past, low]]) near(ground(roads).baseAt(low, 120), 8 - 4 * t * t * (3 - 2 * t))
})

test('two roads with one id keep their own level parts', () => {
  // Land (x - 80) / 4: 10 m where x crosses at 120 m, 12 m at 128 m
  const land = paint(-20, 80, -40, 40, (column) => column - 20)
  const first = road('a', [[0, 0], [260, 0]])
  const second = road('a', [[0, 100], [260, 100]])
  const { baseAt } = ground([first, second, road('x', [[120, -60], [120, 130]])], land)
  near(baseAt(first, 128), 10, 'first')
  near(baseAt(second, 128), 10, 'second')
})

test('the H of a group over more than one road comes from the first road that follows the land', () => {
  // Land (x - 80) / 4: the level parts of b at 120 and 135 m are over each other
  const land = paint(21, 45, -20, 20, (column) => column - 20)
  const a = road('a', [[120, -60], [120, 60]])
  const b = road('b', [[0, 0], [260, 0]])
  const c = road('c', [[135, -60], [135, 60]])
  for (const [roads, height] of [[[c, a, b], 13.75], [[a, b, c], 10]] as const) {
    const { baseAt } = ground([...roads], land)
    near(baseAt(b, 120), height)
    near(baseAt(b, 135), height)
  }
})

test('roads with one array of points keep their own data', () => {
  const low = road('low', [[0, 0], [200, 0]])
  // A road of "Own height" on the same array does not take the level part away: the crossing is at 0
  const crossing = own('d', [[100, -100], [100, 100]])
  const under = ground([low, own('copy', low.points), crossing], paint(20, 30, -3, 3, () => 8))
  near(under.baseAt(low, 100), 0)
  // Two roads that follow the land: only the wide one reaches the road that ends 10 m beside them
  const wide = road('wide', low.points, { width: 30 })
  const side = own('side', [[50, -100, 4], [50, -10, 4]])
  for (const roads of [[low, wide, side], [wide, low, side]]) {
    const { baseAt } = ground(roads, paint(-5, 55, -3, 3, () => 8))
    near(baseAt(low, 50), 8, 'narrow')
    near(baseAt(wide, 50), 4, 'wide')
  }
  // Each has its own step
  const a = level(-200, 5, 'a')
  const two = ground([a, own('b', a.points), level(-225, 10, 'x')])
  assert.deepEqual(stepsIn(two).sort(), [[['a', 'x'], [5, 10]], [['b', 'x'], [5, 10]]])
})

test('the garage stays at 0, and without one its place is normal land', () => {
  // The zone is columns 0 to 4 and rows 1 to 8: its corners and one inside, then one corner past each side
  const zone: LandCorner[] = [[0, 1, 5], [4, 1, 5], [2, 4, 5], [0, 8, 5], [4, 8, 5]]
  const past: LandCorner[] = [[-1, 4, 5], [2, 0, 5], [2, 9, 5], [5, 4, 5]]
  const land = [...zone, ...past]
  const closed = ground([], land)
  for (const [column, row] of zone) assert.equal(closed.cornerAt(column, row), 0, `${column} ${row}`)
  assert.equal(closed.paintedAt(8, 16), 0)
  assert.deepEqual([...closed.corners()].sort(), past.toSorted())
  const open = groundOf({ roads: [], land })
  assert.equal(open.cornerAt(2, 1), 0)
  assert.equal(open.cornerAt(0, 1), 5)
  assert.equal(open.paintedAt(8, 16), 5)
  // A road beside the garage does not lift it
  const beside = own('a', [[-20, 16, 8], [-4, 16, 8]])
  assert.equal(ground([beside]).cornerAt(0, 4), 0)
  near(groundOf({ roads: [beside] }).cornerAt(0, 4), 8)
})

// -- Changes --

const all = ({ corners, steps }: Ground) => ({
  corners: [...corners()].map(([column, row, height]) => `${column} ${row} ${height.toFixed(6)}`).sort(),
  steps: steps.map(({ roads, heights }) => `${roads.join(' ')} ${heights.map((h) => h.toFixed(6)).join(' ')}`).sort(),
})

test('a ground made from the one before is the same as one made from nothing', async () => {
  // A second copy of the module makes each ground from nothing, so this one keeps the ground before the change
  const path: string = '../src/ground.ts?from-nothing'
  const other: typeof import('../src/ground.ts') = await import(path)
  assert.notEqual(other.groundOf, groundOf)
  const hills = paint(-60, 80, -70, 40, (column, row) => Math.round(80 * Math.sin(column / 9) * Math.cos(row / 7) + 90) / 10)
  const roads = [
    road('a', [[-200, -100], [0, -120], [250, -100]]),
    road('b', [[-20, -250], [10, -100], [0, 60]]),
    own('c', [[-200, -40, 12], [200, -40, 3]]),
    road('d', [[60, -200], [60, -110]]),
    own('e', [[-200, -220, 25], [200, -220, 25]]),
  ]
  let map: { roads: Road[]; garage?: Garage; land: LandCorner[] } = { roads, garage: TODAY, land: hills }
  all(groundOf(map))
  const extra: LandCorner[] = [[-10, -30, 40], [2, 4, 7]]
  const changes: (() => typeof map)[] = [
    () => ({ ...map, land: [...map.land.filter(([column, row]) => column !== 3 || row !== -30), [3, -30, 14.2]] }),
    () => ({ ...map, land: [...map.land.filter(([column, row]) => !extra.some(([c, r]) => c === column && r === row)), ...extra] }),
    () => ({ ...map, land: map.land.filter(([column]) => column < 10 || column > 20) }),
    () => ({ ...map, roads: map.roads.with(0, road('a', [[-200, -100], [0, -150], [250, -100]])) }),
    () => ({ ...map, roads: [...map.roads, road('f', [[-100, -200], [-100, 100]])] }),
    () => ({ ...map, roads: map.roads.filter(({ id }) => id !== 'c') }),
    () => ({ ...map, roads: map.roads.with(3, own('e', map.roads[3].points)) }),
    () => ({ ...map, roads: map.roads.with(1, { ...map.roads[1], width: 30 }) }),
    // Only the id of a road with a step changes
    () => ({ ...map, roads: map.roads.map((r) => (r.id === 'e' ? { ...r, id: 'renamed' } : r)) }),
    // A closed ring, then a road that crosses it near its join, then each of them away
    () => ({ ...map, roads: [...map.roads, road('ring', [[100, 20], [130, 20], [160, 20], [160, 80], [100, 80], [100, 50], [100, 20]])] }),
    () => ({ ...map, roads: [...map.roads, own('g', [[108, -20, 9], [108, 50, 9]])] }),
    () => ({ ...map, roads: map.roads.filter(({ id }) => id !== 'g') }),
    () => ({ ...map, roads: map.roads.filter(({ id }) => id !== 'ring') }),
    () => ({ ...map, roads: map.roads.toReversed() }),
    () => ({ ...map, garage: undefined }),
    () => ({ ...map, garage: TODAY }),
    () => ({ ...map, garage: { ...TODAY, x: 100, z: -150 } }),
    () => ({ ...map, garage: { ...TODAY, x: 100, z: -150, turn: 2 } }),
    () => ({ ...map, land: [] }),
    () => ({ ...map, land: hills }),
  ]
  changes.forEach((change, step) => {
    map = change()
    const next = all(groundOf(map))
    // After a flat map a ground is made from nothing
    other.groundOf({ roads: [] })
    assert.deepEqual(next, all(other.groundOf(map)), `change ${step}`)
    assert.ok(next.corners.length > 0, `change ${step}`)
  })
})

test('a garage that comes, moves, turns or goes: the old and the new place are made again', async () => {
  const path: string = '../src/ground.ts?from-nothing'
  const other: typeof import('../src/ground.ts') = await import(path)
  const roads: Road[] = []
  const land = paint(-20, 80, -20, 40, () => 5)
  const far: Garage = { id: 'garage', x: 200, z: 100, turn: 0.7 }
  const tileWith = (one: Ground, key: number) => [...one.tiles()].find(({ column, row }) => (
    columnOf(key) >= column && columnOf(key) < column + LAND_TILE && rowOf(key) >= row && rowOf(key) < row + LAND_TILE))?.heights
  let garage: Garage | undefined = TODAY
  let now = groundOf({ roads, land, garage })
  const change = (next: Garage | undefined) => {
    const before = now, was = flatCorners(garage), is = flatCorners(next)
    // Made now: tiles are made when they are first asked for
    const kept = new Map([...was, ...is].map((key) => [key, tileWith(before, key)]))
    garage = next
    now = groundOf({ roads, land, garage })
    for (const [key, heights] of kept) if (was.has(key) !== is.has(key)) assert.notEqual(tileWith(now, key), heights, `the tile of ${columnOf(key)}, ${rowOf(key)}`)
    other.groundOf({ roads: [] })
    assert.deepEqual(all(now), all(other.groundOf({ roads, land, garage })))
  }
  change(far)
  near(now.landAt(8, 16), 5)
  near(now.landAt(...toWorld(far, [0, 0])), 0)
  change({ ...far, turn: 2 })
  change(undefined)
  near(now.landAt(...toWorld(far, [0, 0])), 5)
  change(TODAY)
  near(now.landAt(8, 16), 0)
})

test('without painted land, the bank of a road comes back when the garage goes from it', () => {
  const roads = [own('a', [[-20, 16, 8], [-4, 16, 8]])]
  assert.equal(groundOf({ roads, garage: TODAY }).cornerAt(0, 4), 0)
  near(groundOf({ roads }).cornerAt(0, 4), 8)
  assert.equal(groundOf({ roads, garage: TODAY }).cornerAt(0, 4), 0)
})

// -- The file for the game --

type Case = { name: string; map: Pick<MapFile, 'roads' | 'land' | 'garage'>; lands: [number, number, number][]; tops: [string, number, number][] }
const cases: Case[] = JSON.parse(readFileSync(new URL('land-heights.json', import.meta.url), 'utf8'))

// One or more heights of each case worked out by hand, so that the file is not only a copy of the code
const BY_HAND: Record<string, { lands: Case['lands']; tops: Case['tops'] }> = {
  // On the diagonal: 1 + 0.5 * (2 - 1) + 0.5 * (4 - 2)
  'two sides of a diagonal': { lands: [[43, 41, 2.25], [41, 43, 5.25], [42, 42, 2.5]], tops: [] },
  // At the end the land under it, (100 - 80) / 4; 10 m before it a straight slope
  'the last 20 m of a road': { lands: [[104, 0, 5]], tops: [['a', 90, 2.5], ['a', 100, 5]] },
  'a closed ring': { lands: [[100, 100, 5]], tops: [['ring', 0, 5]] },
  // The mean of 10 - |x - 100| / 4 at 80, 81 ... 120 is 10 - 420 / 41 / 4; 20 m past the level part halfway to 10
  'a crossing of two roads that follow the land': { lands: [[100, -100, 7.439]], tops: [['east', 40, 7.439], ['north', 40, 7.439], ['north', 70, 8.72]] },
  // t = (90 - 72) / 40 = 0.45: 8 - 8 * 0.45 * 0.45 * 2.1
  'a road that ends on one with "Own height"': { lands: [[100, -100, 8], [72, -100, 4.598]], tops: [['low', 70, 4], ['low', 100, 8]] },
  // 12, 28 and 36 m beside the road: 20 - 2.5 / 1.5, 20 - 18.5 / 1.5, and the bank is under the painted 5
  'a bank that meets free land': { lands: [[0, -188, 18.333], [0, -172, 7.667], [0, -164, 5]], tops: [['a', 100, 20]] },
  // 12 m from a and 13 m from b: a wins. 16 m from a and 9 m from b: b wins
  'two roads 25 m apart': { lands: [[0, -212, 5], [0, -216, 10]], tops: [] },
  // 8 m from one road and 12 m from the other: the nearer one wins
  'one road of each choice': { lands: [[0, -280, 6], [0, -288, 6], [0, -292, 1]], tops: [['follows', 60, 8], ['own', 30, 1]] },
  // 16 m from both roads: the level part of the wide one, not the bank of the narrow one
  'the level part of a wide road beside a narrow one': { lands: [[0, -216, 5], [0, -224, 10]], tops: [] },
  // 5 m before the level part from both ends; 13 m before it, t = 13 / 40, over the join
  'a closed ring with a meeting near its join': { lands: [[0, -300, 7.65625], [0, -292, 6.01425]], tops: [['ring', 0, 7.65625]] },
  // The end has the height of the "Own height" road, the crossing 15 m before it too; 30 m before them t = 30 / 40
  'an end on "Own height" after another meeting': { lands: [[100, -100, 8], [84, -100, 8]], tops: [['low', 100, 8], ['low', 45, 1.25], ['north', 50, 8]] },
  // c is the first road of the map that follows the land, so all have its height at x = 135: (135 - 80) / 4
  'a group of meetings over more than one road': { lands: [[120, 0, 13.75], [136, 0, 13.75]], tops: [['b', 120, 13.75], ['b', 135, 13.75], ['a', 60, 13.75]] },
  // The drive is at 0 though the road at 4 m is level over it; the slope is from row 0 to row 1, so half of 4 at z = 2
  'the garage zone': { lands: [[8, 5.3, 0], [8, 7, 0], [8, 2, 2]], tops: [['a', 12, 4]] },
  // The crossing at 60 m of 'past' gives H, not its end at the same place: 8 - 4 * t * t * (3 - 2 * t), t = 60 / 62.
  // 10 m past the level part t = 1 / 4, so H * (1 - 5 / 32)
  'a crossing before an end': { lands: [[120, 0, 4.012], [100, 0, 3.385]], tops: [['low', 120, 4.012], ['low', 100, 3.385]] },
  // At 40 m the road is at z = 0 and w = 7: 41 places, 0.35 m apart. 21 of them are on land at 5, 11 go down to row 1
  // at 5 - 0.4375 * m, m from 1 to 11, and 9 are in the zone: (21 * 5 + 11 * 5 - 0.4375 * 66) / 41 = 131.125 / 41
  'painted corners in the garage zone': { lands: [[8, 0, 3.198], [8, 4, 0]], tops: [['a', 40, 3.198]] },
}

test('the heights of land-heights.json, which the game must get too', () => {
  assert.deepEqual(cases.map(({ name }) => name), Object.keys(BY_HAND))
  for (const { name, map, lands, tops } of cases) {
    const ground = groundOf(map)
    const same = (actual: number, expected: number, what: string) => assert.ok(Math.abs(actual - expected) <= 0.0005 + 1e-9, `${name}: ${what} is ${actual}, not ${expected}`)
    for (const [x, z, height] of lands) same(ground.landAt(x, z), height, `the land at ${x}, ${z}`)
    for (const [id, metres, height] of tops) {
      const road = map.roads.find((road) => road.id === id)
      assert.ok(road, `${name}: no road ${id}`)
      same(ground.baseAt(road, metres) + heightAt(road.points, metres), height, `road ${id} at ${metres} m`)
    }
    for (const [x, z, height] of BY_HAND[name].lands) assert.ok(lands.some((l) => l[0] === x && l[1] === z && l[2] === height), `${name}: the file has no land ${x}, ${z}, ${height}`)
    for (const [id, metres, height] of BY_HAND[name].tops) assert.ok(tops.some((t) => t[0] === id && t[1] === metres && t[2] === height), `${name}: the file has no top ${id}, ${metres}, ${height}`)
  }
})

// -- Time --

test('100000 corners and 50 km of roads are calculated fast, and one more corner much faster', () => {
  const land = paint(-200, 199, -125, 124, (column, row) => Math.round(200 + 100 * Math.sin(column / 15) + 80 * Math.cos(row / 11)) / 10)
  assert.equal(land.length, 100000)
  // 90 roads from west to east and 10 from north to south, 500 m each
  const line = (at: (metres: number) => [number, number]): RoadPoint[] => Array.from({ length: 11 }, (_, i) => at(i * 50))
  const roads = [
    ...Array.from({ length: 45 }, (_, i) => -484 + i * 22).flatMap((z) => [-750, 250].map((x) => road(`e${x}-${z}`, line((m) => [x + m, z])))),
    ...[-700, -600, -500, -400, -300, 300, 400, 500, 600, 700].map((x) => road(`n${x}`, line((m) => [x, -250 + m]))),
  ]
  assert.equal(roads.length, 100)
  const time = (map: { roads: Road[]; garage: Garage; land: LandCorner[] }) => {
    const start = performance.now()
    const { corners, steps } = groundOf(map)
    let count = 0
    for (const _ of corners()) count++
    assert.ok(count >= 100000 && steps.length >= 0)
    return performance.now() - start
  }
  groundOf({ roads: [] })
  const map = { roads, garage: TODAY, land }
  const first = time(map)
  const [column, row, height] = land[50000]
  const next = time({ ...map, land: land.with(50000, [column, row, Math.round(height * 10 + 5) / 10]) })
  console.log(`groundOf from nothing ${Math.round(first)} ms, one more changed corner ${next.toFixed(1)} ms`)
  // Wide limits: other computers are slower
  assert.ok(first < 3000, `${first} ms from nothing`)
  assert.ok(next < 300, `${next} ms for one corner`)
})

// -- Far places --

test('a key is unique and turns back up to 10,000 km', () => {
  const cells = [-2_500_000, -50_000, -1, 0, 1, 50_000, 2_500_000]
  const keys = cells.flatMap((column) => cells.map((row) => keyOf(column, row)))
  assert.equal(new Set(keys).size, cells.length ** 2)
  for (const column of cells) for (const row of cells) {
    assert.deepEqual([columnOf(keyOf(column, row)), rowOf(keyOf(column, row))], [column, row])
  }
})

test('hills at -200 km and +200 km stay apart', () => {
  const { paintedAt } = ground([], [[-50000, 0, 5], [50000, 0, 8]])
  assert.deepEqual([paintedAt(-200000, 0), paintedAt(200000, 0), paintedAt(0, 0)], [5, 8, 0])
})

test('100,000 corners spread over 400 km are all there', () => {
  const land = Array.from({ length: LIMITS.land }, (_, i): LandCorner => [(i % 400) * 250 - 50000, Math.floor(i / 400) * 400 - 50000, 1])
  let count = 0
  for (const _ of ground([], land).corners()) count++
  assert.equal(count, LIMITS.land)
})
