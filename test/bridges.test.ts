import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { bridgesOf, ROUND, SLOPE } from '../src/bridges.ts'
import type { Bridge } from '../src/bridges.ts'
import { lineOf } from '../src/curve.ts'
import type { RoadPoint } from '../src/curve.ts'
import type { Road } from '../src/map-file.ts'
import { rampHeight } from '../src/road-shape.ts'

const shared: { tolerance: number; heightTolerance: number; cases: { name: string; roads: Road[]; bridges: Bridge[]; length: number; heights: { at: number; height: number }[] }[] } =
  JSON.parse(readFileSync(new URL('bridge-heights.json', import.meta.url), 'utf8'))

const road = (id: string, points: RoadPoint[], patch: Partial<Road> = {}): Road => ({ id, surface: 'asphalt', width: 10.6, points, ...patch })
const across = (id: string, x = 0, patch: Partial<Road> = {}) => road(id, [[x, -150], [x, 150]], patch)
const along = (id: string, z = 0, half = 150, patch: Partial<Road> = {}) => road(id, [[-half, z], [half, z]], patch)
const bridgesIn = (roads: Road[]) => bridgesOf({ roads, gates: [] })
const upper = (roads: Road[]) => bridgesIn(roads).bridges.map((bridge) => bridge.road)
const flat = (roads: Road[]) => assert.deepEqual(bridgesIn(roads), { bridges: [], warnings: [] })
const refused = (roads: Road[], id: string, message: RegExp) => {
  const { warnings } = bridgesIn(roads)
  assert.deepEqual(warnings.map((warning) => warning.id), [id])
  assert.match(warnings[0].message, message)
}

test('the shared cases: bridges, lengths and heights', () => {
  for (const { name, roads, bridges, length, heights } of shared.cases) {
    assert.deepEqual(bridgesIn(roads), { bridges, warnings: [] }, name)
    const { samples } = lineOf(roads.find(({ id }) => id === bridges[0].road)!.points)
    const measured = samples.slice(1).reduce((sum, [x, z], i) => sum + Math.hypot(x - samples[i][0], z - samples[i][1]), 0)
    assert.ok(Math.abs(measured - length) <= shared.tolerance, `${name}: length ${measured}`)
    for (const { at, height } of heights) assert.ok(Math.abs(rampHeight(at, bridges[0]) - height) <= shared.heightTolerance, `${name} at ${at}: ${rampHeight(at, bridges[0])}`)
  }
})

test('no ramp is steeper than 8 % at any place, and both ramps are on the road', () => {
  for (const { roads, length } of shared.cases) {
    for (const bridge of bridgesIn(roads).bridges) {
      const { from, to, ramp, height } = bridge
      assert.ok(height / (ramp - ROUND) <= SLOPE + 1e-9)
      assert.ok(from - ramp >= 0 && to + ramp <= length)
      for (let at = from - ramp; at < to + ramp; at += 0.1) assert.ok(Math.abs(rampHeight(at + 0.1, bridge) - rampHeight(at, bridge)) / 0.1 <= height / (ramp - ROUND) + 1e-9, `at ${at}`)
    }
  }
})

test('the road later in the list goes over; bridges are in road order', () => {
  assert.deepEqual(upper([along('a'), across('b')]), ['b'])
  assert.deepEqual(upper([across('b'), along('a')]), ['a'])
  assert.deepEqual(upper([along('a'), across('b'), along('c', 1000), across('d', 0, { points: [[0, 850], [0, 1150]] })]), ['b', 'd'])
})

test('a junction, a touch and roads side by side stay flat without a warning', () => {
  const stem = (end: number) => road('t', [[0, -250], [0, end]])
  flat([along('a'), stem(0)])
  flat([along('a'), stem(5)])
  flat([stem(5), along('a')])
  assert.deepEqual(upper([along('a'), stem(130)]), ['t'])
  flat([along('a'), road('b', [[-60, 40], [0, 0], [60, 40]])])
  flat([road('b', [[-60, 40], [0, 0], [60, 40]]), along('a')])
  flat([along('a'), along('b', 4)])
  flat([along('a'), along('b')])
})

test('a dirt road never goes up and never makes a bridge, but may pass under the flat top', () => {
  flat([along('a'), across('b', 0, { surface: 'dirt' })])
  flat([along('a', 0, 150, { surface: 'dirt' }), across('b')])
  const under = along('c', 8, 40, { surface: 'dirt' })
  assert.deepEqual(upper([along('a', 0, 150, { width: 30 }), under, across('b')]), ['b'])
})

test('a sand or wet road makes no bridge and may pass under the flat top, as dirt does', () => {
  for (const surface of ['sand', 'wet'] as const) {
    flat([along('a'), across('b', 0, { surface })])
    flat([along('a', 0, 150, { surface }), across('b')])
    const under = along('c', 8, 40, { surface })
    assert.deepEqual(upper([along('a', 0, 150, { width: 30 }), under, across('b')]), ['b'])
  }
})

test('flat tops less than two ramps apart make one bridge, else two', () => {
  const two = (apart: number) => upper([across('a', -apart / 2), across('b', apart / 2), along('c', 0, 300)])
  assert.deepEqual(two(240), ['c'])
  assert.deepEqual(two(241), ['c', 'c'])
})

test('two roads can cross more than once', () => {
  const u = road('u', [[-150, -150], [-150, 60], [0, 120], [150, 60], [150, -150]])
  const { bridges, warnings } = bridgesIn([u, along('c', 0, 300)])
  assert.equal(warnings.length, 0)
  assert.equal(bridges.length, 2)
  assert.ok(bridges[0].to < bridges[1].from)
})

test('a crossing is found when its sample is a hair beside the road', () => {
  // The sample that belongs at z = 0 is at z = 2e-14 here
  assert.deepEqual(upper([along('a'), road('b', [[0, -200], [0, 300]])]), ['b'])
})

test('a road too short for the ramps gets only a warning', () => {
  const short = (length: number) => [along('a'), road('b', [[0, -length / 2], [0, length / 2]])]
  assert.deepEqual(upper(short(241)), ['b'])
  assert.deepEqual(upper(short(240)), [])
  refused(short(240), 'b', /too short for a bridge over road a: needs about 240 m/)
  refused([along('a'), road('b', [[0, -100], [0, 400]])], 'b', /too short/)
  refused([along('a'), road('b', [[0, -400], [0, 100]])], 'b', /too short/)
})

test('a road on a ramp stops the bridge, also a dirt road and a road later in the list', () => {
  refused([along('a'), across('b'), along('c', 60, 40, { surface: 'dirt' })], 'b', /road c touches a ramp/)
  const later = [along('a'), across('b'), along('c', 60)]
  assert.deepEqual(upper(later), ['c'])
  refused(later, 'b', /road c touches a ramp/)
})

test('a road that ends on a long flat top, so does not go under it, stops the bridge', () => {
  const long = (end: number) => [across('a', -50), across('b', 50), road('d', [[0, 100], [0, end]]), along('c', 0, 300)]
  assert.deepEqual(upper(long(-30)), ['c'])
  refused(long(0), 'c', /road d .* does not go under/)
  refused(long(-4), 'c', /road d .* does not go under/)
})

test('a road that goes under a flat top and also ends on it stops the bridge', () => {
  const a = road('a', [[-50, -150], [-50, 0], [-50, 40], [-40, 60], [-15, 70], [10, 60], [20, 40], [20, 20], [20, 0]])
  refused([a, across('b', 50), along('c', 0, 300)], 'c', /road a ends on the bridge of road c/)
  refused([{ ...a, surface: 'dirt' }, across('d', -70), across('b', 50), along('c', 0, 300)], 'c', /road a ends on the bridge of road c/)
})

test('a road that goes under at another place does not allow its touch of this flat top', () => {
  const d = road('d', [[400, -100], [400, 100], [20, 100], [3, 8], [8, 100]])
  refused([d, across('b'), along('c', 0, 600)], 'c', /road d touches the bridge over road b and does not go under it/)
})

test('there is never a bridge over a bridge', () => {
  const roads = [along('a', -25, 40), along('b', 25, 40), across('c'), along('d')]
  assert.deepEqual(upper(roads), ['c'])
  refused(roads, 'd', /no bridge over a bridge/)
})

test('a road that crosses itself stays flat, and its raised part must not meet the rest of it', () => {
  flat([road('a', [[0, 0], [100, 0], [100, 60], [50, 60], [50, -60]])])
  const loop = road('b', [[0, -150], [0, 0], [0, 60], [30, 90], [60, 60], [30, 40], [-60, 40]])
  refused([along('a', 0, 100), loop], 'b', /comes back/)
  // A sharp bend on a ramp is only the road beside it
  assert.deepEqual(upper([along('a'), road('b', [[0, -150], [0, 0], [0, 60], [20, 80], [200, 80]])]), ['b'])
})

test('a changed width or id shows at once, also for the same points', () => {
  const lower = along('a')
  const over = across('b')
  assert.equal(bridgesIn([lower, over]).bridges[0].from, 139.4)
  assert.equal(bridgesIn([{ ...lower, width: 30 }, over]).bridges[0].from, 129.7)
  assert.equal(bridgesIn([lower, { ...over, width: 30 }]).bridges[0].from, 129.7)
  refused([{ ...lower, id: 'new' }, { ...over, points: [[0, -100], [0, 100]] }], 'b', /over road new/)
  refused([{ ...lower, id: 'new' }, over, along('c', 60)], 'b', /road c touches a ramp/)
})

test('broken roads do not throw and do not stop a good bridge', () => {
  const broken = [
    road('none', []),
    road('one', [[0, 60]]),
    road('dot', [[0, 60], [0, 60]]),
    road('thin', [[500, 0], [600, 0]], { width: 0 }),
    road('negative', [[550, -50], [550, 50]], { width: -3 }),
    road('twice', [[700, 0], [750, 0], [750, 0], [800, 0]]),
  ]
  assert.deepEqual(upper([...broken, along('a'), across('b')]), ['b'])
  assert.doesNotThrow(() => bridgesIn([along('a'), across('b', 0, { width: 1e308 }), ...broken]))
})

// -- Road heights --

// along('a') under across('b'): the ramps of b start 29.9 m from its first point and end at 270.1 m
const messages = (roads: Road[]) => bridgesIn(roads).warnings.map(({ id, message }) => `${id}: ${message}`)
const meets = (roads: Road[]) => messages(roads).filter((message) => message.endsWith('where they meet'))

test('no bridge where the upper road is raised on the ramps or the top, and a warning', () => {
  const text = 'b: no bridge over road a: both roads must be at height 0 there'
  const points: [RoadPoint[], boolean][] = [
    [[[0, -150], [0, -135, 1], [0, -121], [0, 150]], true],
    [[[0, -150], [0, -135, 1], [0, -120], [0, 150]], false],
    [[[0, -150], [0, -100], [0, -90, 3], [0, -80], [0, 150]], false],
    [[[0, -150], [0, 119.8], [0, 135, 1], [0, 150]], false],
    [[[0, -150], [0, 121], [0, 135, 1], [0, 150]], true],
    [[[0, -150], [0, -10], [0, 0, 3], [0, 10], [0, 150]], false],
  ]
  for (const [line, bridged] of points) {
    const roads = [along('a'), road('b', line)]
    assert.deepEqual(upper(roads), bridged ? ['b'] : [], JSON.stringify(line))
    assert.equal(messages(roads).includes(text), !bridged, JSON.stringify(line))
  }
})

test('no bridge where the road under it is raised near it, and a warning', () => {
  const under = (end: number, patch: Partial<Road> = {}) => road('a', [[-150, 0], [end - 20, 0, 2], [end, 0], [150, 0]], patch)
  assert.deepEqual(upper([under(-10.7), across('b')]), ['b'])
  assert.deepEqual(messages([under(-10.7), across('b')]), [])
  assert.deepEqual(upper([under(-10.5), across('b')]), [])
  assert.deepEqual(messages([under(-10.5), across('b')]), ['b: no bridge over road a: both roads must be at height 0 there'])
  // A raised dirt road that would pass under the flat top
  const dirt = road('d', [[-100, -3], [0, 0, 2], [100, 3]], { surface: 'dirt' })
  assert.deepEqual(upper([along('a'), across('b')].toSpliced(1, 0, { ...dirt, points: [[-100, -3], [100, 3]] })), ['b'])
  assert.deepEqual(upper([along('a'), dirt, across('b')]), [])
  assert.ok(messages([along('a'), dirt, across('b')]).includes('b: no bridge over road a: both roads must be at height 0 there'))
})

test('different heights where roads cross or end on each other are one warning each, for asphalt and dirt', () => {
  for (const surface of ['asphalt', 'dirt'] as const) {
    const high = road('a', [[-50, 0, 2], [50, 0, 2]], { surface })
    const to = (z: number, height: number) => road('b', [[0, 50], [0, z, height]], { surface })
    const through = (height: number) => road('b', [[0, -50, height], [0, 50, height]], { surface })

    assert.deepEqual(meets([high, through(0)]), ['a: road a is at 2 m and road b at 0 m where they meet'])
    assert.deepEqual(meets([through(3), high]), ['b: road b is at 3 m and road a at 2 m where they meet'])
    assert.deepEqual(meets([high, through(2)]), [])
    assert.deepEqual(meets([high, through(1.9)]), [])
    assert.equal(meets([high, through(1.89)]).length, 1)

    assert.equal(meets([high, to(0, 0)]).length, 1)
    assert.equal(meets([high, to(4, 0)]).length, 1)
    assert.deepEqual(meets([high, to(6, 0)]), [])
    assert.deepEqual(meets([high, to(0, 2)]), [])
    assert.deepEqual(meets([high, to(0, 2.1)]), [])
    assert.equal(meets([high, to(0, 2.11)]).length, 1)
    // End to end
    assert.equal(meets([high, road('b', [[50, 0], [90, 0]], { surface })]).length, 1)
    // Two crossings of the same two roads
    assert.equal(meets([high, road('b', [[-20, -30], [-20, 30], [20, 30], [20, -30]], { surface })]).length, 2)
    // Apart
    assert.deepEqual(meets([high, road('b', [[-50, 30], [50, 30]], { surface })]), [])
  }
})

test('a hill away from the bridge does not take it away', () => {
  const far = road('b', [[0, -400], [0, -380, 5], [0, -360], [0, 150]])
  assert.deepEqual(upper([along('a'), far]), ['b'])
  assert.deepEqual(messages([along('a'), far]), [])
  const lower = road('a', [[-150, 0], [-130, 0, 5], [-110, 0], [150, 0]])
  assert.deepEqual(upper([lower, across('b')]), ['b'])
  assert.deepEqual(messages([lower, across('b')]), [])
})

test('no more than 100 warnings about different heights, and quickly', () => {
  const n = 100
  const a = road('a', Array.from({ length: n }, (_, i): RoadPoint => [i % 2 ? 50 : 0, i * 0.09, 5]), { surface: 'dirt', width: 0.001 })
  const b = road('b', Array.from({ length: n }, (_, i): RoadPoint => [2 + i * 0.09, i % 2 ? 50 : -3]), { surface: 'dirt', width: 0.001 })
  const start = performance.now()
  assert.equal(meets([a, b]).length, 100)
  assert.ok(performance.now() - start < 30_000)
})

test('the limit of 100 warnings is for all roads together', () => {
  const high = road('a', [[0, 0, 5], [2000, 0, 5]], { surface: 'dirt' })
  // 30 crossings each, so the limit falls inside the fourth road
  const zigzags = Array.from({ length: 5 }, (_, k) =>
    road(`z${k}`, Array.from({ length: 31 }, (_, i): RoadPoint => [10 + 400 * k + 10 * i, i % 2 ? 8 : -8]), { surface: 'dirt', width: 1 }))
  assert.equal(meets([high, ...zigzags.slice(0, 1)]).length, 30)
  assert.equal(meets([high, ...zigzags]).length, 100)
})

// -- Land --

// along('a') under across('b') again: the ramps of b reach from z = -120 to z = 120. One painted corner, x and z in metres
const painted = (x: number, z: number, roads = [along('a'), across('b')]) => bridgesOf({ roads, gates: [], land: [[x / 4, z / 4, 1]] })
const LAND = 'b: no bridge over road a: the land must be at 0 there'
const told = ({ bridges, warnings }: ReturnType<typeof bridgesOf>) => [bridges.map(({ road }) => road), warnings.map(({ id, message }) => `${id}: ${message}`)]

test('no bridge where the land along the deck or the ramps is not at 0, and a warning', () => {
  for (const z of [-100, 0, 100]) assert.deepEqual(told(painted(0, z)), [[], [LAND]], `z = ${z}`)
  // Past the ramps, and beside the road: the road levels the land there, or it is away from it
  for (const [x, z] of [[0, 148], [40, 100], [400, 400]]) assert.deepEqual(told(painted(x, z)), [['b'], []], `${x} ${z}`)
})

test('no bridge where the road under it is not at 0 on the land, and a warning', () => {
  // The height of the meeting is the mean of the land 20 m each side of it, so this lifts both roads there
  assert.deepEqual(told(painted(12, 0)), [[], [LAND]])
  // 48 m away the road a is on land, but not near b
  assert.deepEqual(told(painted(48, 0)), [['b'], []])
  // A wide road d under the thin road b. The land lifts d 10 m after the meeting, where it is still under the deck.
  // The land under b stays at 0: it takes the height of d at the meeting
  const thin = [along('d', 0, 150, { width: 30 }), across('b', 0, { width: 2 })]
  assert.deepEqual(told(bridgesOf({ roads: thin, gates: [] })), [['b'], []])
  assert.deepEqual(told(painted(28, 0, thin)), [[], ['b: no bridge over road d: the land must be at 0 there']])
})

test('roads that meet on hills are compared with their whole height', () => {
  // 5 m from x = -40 to 40 and z = -40 to 40: both roads are at 5 m where they cross
  const land = Array.from({ length: 21 * 21 }, (_, k): [number, number, number] => [Math.floor(k / 21) - 10, (k % 21) - 10, 5])
  const dirt = (height: number) => [along('a', 0, 30, { surface: 'dirt' }), road('b', [[0, -30, height], [0, 30, height]], { surface: 'dirt' })]
  assert.deepEqual(told(bridgesOf({ roads: dirt(0), gates: [], land })), [[], []])
  assert.deepEqual(told(bridgesOf({ roads: dirt(2), gates: [], land })), [[], ['b: road b is at 7 m and road a at 5 m where they meet']])
})
