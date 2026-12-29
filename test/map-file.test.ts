import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { ASSETS } from '../src/assets.ts'
import { LIMITS, readMap } from '../src/map-file.ts'

const road = { id: 'r1', surface: 'asphalt', width: 10, points: [[-60, 0], [60, 0]] }
const object = { id: 'o1', asset: 'Rock_Single_A', x: 40, z: -20, turn: 0, scale: 1, seed: 0 }
const wall = { id: 'w1', asset: 'Wall_Stone', x: 30, z: -40, turn: 0, pieces: ['Straight', 'Straight'] }
const hole = { id: 'h1', asset: 'Road_Pothole', x: 0, z: 0, turn: 0 }
const gate = { id: 'g1', x: 0, z: 0, height: 0, turn: 0, width: 10 }
const gates = [gate, { ...gate, id: 'g2' }]
const base = { version: 1, id: 'm', gates: [], roads: [road], objects: [], walls: [], holes: [] }

const messages = (value: unknown) => readMap(value).problems.map(({ level, id, message }) => `${level} ${id ?? '-'} ${message}`)
const has = (value: unknown, part: string) => {
  const found = messages(value)
  assert.ok(found.some((line) => line.includes(part)), `no "${part}" in ${JSON.stringify(found)}`)
}

test('a good map has no problems', () => {
  assert.deepEqual(messages({ ...base, objects: [object], holes: [hole] }), [])
  assert.deepEqual(messages({ ...base, gates }), [])
})

test('the README example has no problems', () => {
  const readme = readFileSync(new URL('../README.md', import.meta.url), 'utf8')
  const example = readme.match(/```json\n([\s\S]*?)```/)
  assert.ok(example)
  assert.deepEqual(messages(JSON.parse(example[1])), [])
})

test('bad shapes give errors and no map, and never throw', () => {
  const bad = [
    null, undefined, 1, 'text', [], {}, true,
    JSON.parse('{"__proto__": {"version": 1}}'),
    JSON.parse(`{"__proto__": 1, ${JSON.stringify(base).slice(1)}`),
    { ...base, constructor: 1 },
    { ...base, roads: null }, { ...base, roads: {} }, { ...base, roads: [null] }, { ...base, roads: ['r'] }, { ...base, roads: [[]] },
    { ...base, roads: [{ ...road, points: 'x' }] }, { ...base, roads: [{ ...road, points: [[0], [1, 1]] }] },
    { ...base, roads: [{ ...road, points: [[0, '0'], [1, 1]] }] }, { ...base, roads: [{ ...road, extra: 1 }] },
    { ...base, id: 3 }, { ...base, objects: [{ ...object, seed: '1' }] }, { ...base, holes: [{ ...hole, scale: 1 }] },
  ]
  for (const value of bad) {
    const { map, problems } = readMap(value)
    assert.equal(map, undefined, JSON.stringify(value))
    assert.ok(problems.length > 0 && problems.every(({ level }) => level === 'error'))
  }
})

test('version, fields and numbers', () => {
  has({ ...base, version: 2 }, 'version must be 1')
  const { holes, ...rest } = base
  has(rest, 'missing field holes')
  has({ ...base, more: 1 }, 'unknown field more')
  for (const x of [NaN, Infinity]) has({ ...base, objects: [{ ...object, x }] }, 'objects[0].x must be a number')
  has({ ...base, objects: [{ ...object, turn: JSON.parse('1e999') }] }, 'must be a number')
  for (const surface of ['mud', '__proto__']) has({ ...base, roads: [{ ...road, surface }] }, 'asphalt, dirt, sand or wet')
})

test('all four surfaces are read and written back the same', () => {
  for (const surface of ['asphalt', 'dirt', 'sand', 'wet']) {
    const value = { ...base, roads: [{ ...road, surface }] }
    const { map } = readMap(value)
    assert.deepEqual(JSON.parse(JSON.stringify(map)).roads, value.roads)
  }
})

test('ids', () => {
  has({ ...base, objects: [{ ...object, id: '' }] }, 'empty id')
  has({ ...base, id: '' }, 'the map id is empty')
  has({ ...base, objects: [{ ...object, id: 'r1' }] }, 'error r1 id is used twice')
})

test('gates, roads and walls', () => {
  has({ ...base, gates: [gate] }, '0 or 2 gates')
  has({ ...base, gates: [{ ...gate, height: 1 }, gates[1]] }, 'gate height must be 0')
  has({ ...base, gates: [{ ...gate, width: 0 }, gates[1]] }, 'error g1 width must be above 0')
  has({ ...base, roads: [{ ...road, width: 0 }] }, 'error r1 width must be above 0')
  has({ ...base, roads: [{ ...road, points: [[0, 0]] }] }, 'error r1 needs 2 points')
  has({ ...base, walls: [{ ...wall, pieces: [] }] }, 'error w1 needs 1 piece')
  has({ ...base, roads: [{ ...road, points: [[0, 0], [0, 0], [5, 0]] }] }, 'are the same')
})

test('assets, scale and seed', () => {
  for (const asset of ['Rock_Nothing', '__proto__', 'constructor', 'Road_Pothole', 'Rock_Single_A_Hull_1']) has({ ...base, objects: [{ ...object, asset }] }, 'unknown asset')
  has({ ...base, holes: [{ ...hole, asset: 'Road_Pothole_Lid' }] }, 'unknown asset')
  has({ ...base, walls: [{ ...wall, asset: 'Wall_Nothing' }] }, 'unknown asset Wall_Nothing')
  for (const scale of [0.59, 1.51]) has({ ...base, objects: [{ ...object, scale }] }, 'scale must be from 0.6 to 1.5')
  for (const seed of [-1, 1.5]) has({ ...base, objects: [{ ...object, seed }] }, 'seed must be')
  assert.ok([...ASSETS.keys()].every((name) => !/_Hull_|_Lid/.test(name)))
  assert.equal(ASSETS.size, 48)
})

test('a solid object must not reach a road; a soft one may', () => {
  // Half width 5 and radius 0.925
  has({ ...base, objects: [{ ...object, z: 5.9 }] }, 'solid object is on road r1')
  assert.deepEqual(messages({ ...base, objects: [{ ...object, z: 6 }] }), [])
  assert.deepEqual(messages({ ...base, objects: [{ ...object, asset: 'Grass_Short_A', z: 0 }] }), [])
})

test('a hole is fully on one road, with its turned size', () => {
  const at = (change: object) => ({ ...base, holes: [{ ...hole, ...change }] })
  assert.deepEqual(messages(at({ z: 4.65 })), [])
  has(at({ z: 4.65, turn: Math.PI / 2 }), 'not fully on one road')
  has(at({ z: 4.7 }), 'not fully on one road')
  has(at({ x: 59.8 }), 'not fully on one road')
})

test('separate map: keep-free zone and house', () => {
  const rock = { ...object, x: 8, z: 7.5 }
  has({ ...base, objects: [rock] }, 'error o1 solid object touches')
  has({ ...base, objects: [{ ...object, x: 15.9, z: 20 }] }, 'solid object touches')
  has({ ...base, walls: [{ ...wall, x: -5, z: 10 }] }, 'error w1 wall touches')
  has({ ...base, roads: [{ ...road, points: [[-60, 20], [60, 20]] }] }, 'error r1 road crosses the house')
  assert.deepEqual(messages({ ...base, gates, objects: [rock] }), [])
})

test('separate map: warning without a free way', () => {
  const row = (id: string, x: number, z: number, turn: number, count: number) => ({ id, asset: 'Wall_Stone', x, z, turn, pieces: Array(count).fill('Straight') })
  const sides = [row('n', 19, 3, 0, 0), row('w', -5, 3, -Math.PI / 2, 8), row('s', -5, 33, 0, 6), row('e', 21, 35, Math.PI / 2, 8)]
  const north = row('n', 21, 5, Math.PI, 6)
  has({ ...base, walls: [north, ...sides.slice(1)] }, 'warning - no free way')
  assert.ok(!messages({ ...base, walls: sides.slice(1) }).some((line) => line.includes('free way')))
  has({ ...base, roads: [] }, 'warning - no free way')
})

test('too much data', () => {
  has({ ...base, holes: Array(LIMITS.holes + 1).fill(hole) }, 'more than 1000 items')
  has({ ...base, roads: [{ ...road, points: [[0, 0], [3000, 0]] }] }, 'from 0')
  has({ ...base, roads: [{ ...road, width: 51 }] }, 'width must be 50 or less')
  const long = Array.from({ length: 30 }, (_, i) => [i % 2 ? 2000 : -2000, i])
  has({ ...base, roads: [{ ...road, points: long }] }, 'longer than')
})

test('gates at a road end must point along the ride', () => {
  const at = (first: number, second: number) => ({ ...base, gates: [{ ...gate, x: -60, turn: first }, { ...gate, id: 'g2', x: 60, turn: second }] })
  for (const points of [road.points, road.points.toReversed()]) {
    const roads = [{ ...road, points }]
    for (const turn of [0, 1.5, -Math.PI / 2, 2 * Math.PI, -2 * Math.PI]) assert.deepEqual(messages({ ...at(turn, turn), roads }), [])
    assert.deepEqual(messages({ ...at(Math.PI, 0), roads }), ['error g1 gate 1 must point into the road'])
    assert.deepEqual(messages({ ...at(0, Math.PI + 2 * Math.PI), roads }), ['error g2 gate 2 must point out of the road'])
  }
  // Away from a road end, and one gate alone: no direction rule
  assert.deepEqual(messages({ ...base, gates: gates.map((item) => ({ ...item, turn: Math.PI })) }), [])
  assert.deepEqual(messages({ ...base, gates: [{ ...gate, x: -60, turn: Math.PI }] }), ['error - a map has 0 or 2 gates'])
  // Two road ends at one place: one that fits is enough
  const two = [road, { ...road, id: 'r2', points: [[-120, 0], [-60, 0]] }]
  assert.deepEqual(messages({ ...at(Math.PI, 0), roads: two }), [])
})

test('a gate is not wider than a road may be', () => {
  has({ ...base, gates: [{ ...gate, width: 1e300 }, gates[1]] }, 'error g1 width must be 50 or less')
})

test('the points of a road are not copied, so its curve is calculated once', () => {
  assert.equal(readMap(base).map?.roads[0].points, road.points)
})

test('a file may hold bridges of any content, which is not read; another field is still an error', () => {
  for (const bridges of [[], null, 'text', 1, {}, [null], [{ road: 'nothing', from: -1 }]]) {
    const read = readMap({ ...base, bridges })
    assert.deepEqual(read.map, base, JSON.stringify(bridges))
    assert.deepEqual(read.problems, [])
  }
  has({ ...base, bridges: [], more: 1 }, 'unknown field more')
  has({ ...base, roads: [{ ...road, bridges: [] }] }, 'unknown field roads[0].bridges')
})

// -- Road heights --

const withPoints = (points: unknown, patch: object = {}) => ({ ...base, roads: [{ ...road, points, ...patch }] })

test('a height is the third value of a point, from 0 to 100, also for a dirt road', () => {
  for (const surface of ['asphalt', 'dirt']) {
    for (const height of [0.01, 1, 99.99, 100]) assert.deepEqual(messages(withPoints([[0, 0], [2000, 0, height], [2000, 2000]], { surface })), [])
  }
  assert.equal(LIMITS.height, 100)
})

test('a wrong height is an error', () => {
  const range = 'must be from 0 to 100', number = 'must be a number'
  const wrong: [unknown, string][] = [[-1, range], [-0.001, range], [100.001, range], [1e9, range], [Infinity, number], [-Infinity, number], [NaN, number], ['5', number], [null, number], [true, number], [[1], number], [{}, number]]
  for (const [height, text] of wrong) {
    const value = withPoints([[-60, 0], [0, 0, height], [60, 0]])
    assert.equal(readMap(value).map, undefined, String(height))
    assert.deepEqual(messages(value), [`error r1 roads[0].points[1][2] ${text}`])
  }
  for (const point of [[0, 0, 1, 2], [0, 0, 1, null], [0]]) assert.deepEqual(messages(withPoints([[-60, 0], point, [60, 0]])), ['error r1 roads[0].points[1] must be [x, z] or [x, z, height]'])
})

test('a written height 0 is taken out; points without one are kept as they are', () => {
  assert.deepEqual(readMap(withPoints([[-60, 0, 0], [0, 0, 2], [60, 0, -0]])).map?.roads[0].points, [[-60, 0], [0, 0, 2], [60, 0]])
  const points = [[-60, 0], [0, 0, 2], [60, 0]]
  assert.equal(readMap(withPoints(points)).map?.roads[0].points, points)
})

test('a slope above 12 % on asphalt or 18 % on dirt is one warning with the value', () => {
  // A road of 200 m from 0 to 2 h is steepest in the middle: 1.5 h %. It starts at the garage, and its top is not sharp.
  const climb = (height: number, surface: string) => messages(withPoints([[8, 0], [208, 0, 2 * height]], { surface }))
  assert.deepEqual(climb(7.99, 'asphalt'), [])
  assert.deepEqual(climb(8, 'asphalt'), [])
  assert.deepEqual(climb(8.01, 'asphalt'), ['warning r1 the steepest place is 12.1 %, more than 12 % for asphalt'])
  assert.deepEqual(climb(9, 'asphalt'), ['warning r1 the steepest place is 13.5 %, more than 12 % for asphalt'])
  assert.deepEqual(climb(8.01, 'dirt'), [])
  assert.deepEqual(climb(11.99, 'dirt'), [])
  assert.deepEqual(climb(12, 'dirt'), [])
  assert.deepEqual(climb(12.01, 'dirt'), ['warning r1 the steepest place is 18.1 %, more than 18 % for dirt'])
  for (const surface of ['sand', 'wet']) {
    assert.deepEqual(climb(12, surface), [])
    assert.deepEqual(climb(12.01, surface), [`warning r1 the steepest place is 18.1 %, more than 18 % for ${surface}`])
  }
  // Up and down again: still one for the road
  assert.equal(messages(withPoints([[8, 0], [208, 0, 20], [408, 0]])).length, 1)
})

test('a road end near a gate must be at height 0: a warning', () => {
  const at = (x: number) => ({ ...gate, x })
  const value = (points: unknown, first = -60, second = 60) => ({ ...withPoints(points), gates: [at(first), { ...at(second), id: 'g2' }] })
  assert.deepEqual(messages(value([[-60, 0], [0, 0, 2], [60, 0]])), [])
  assert.deepEqual(messages(value([[-60, 0, 2], [60, 0]])), ['warning r1 road r1 is at 2 m at gate 1, set the height of its end to 0'])
  assert.deepEqual(messages(value([[-60, 0], [60, 0, 0.5]])), ['warning r1 road r1 is at 0.5 m at gate 2, set the height of its end to 0'])
  assert.deepEqual(messages(value([[-60, 0, 2], [60, 0]], -61)), ['warning r1 road r1 is at 2 m at gate 1, set the height of its end to 0'])
  assert.deepEqual(messages(value([[-60, 0, 2], [60, 0]], -61.01)), [])
  has({ ...value([[-60, 0], [60, 0]]), gates: [{ ...at(-60), height: 1 }, { ...at(60), id: 'g2' }] }, 'error g1 gate height must be 0')
})

// -- Hill tops and the garage --

test('a hill top where the bike leaves the ground below 161 km/h is one warning, on every road type', () => {
  // A road of 100 m from 0 to h: 161 km/h is at h = 8.176
  const climb = (height: number, surface = 'dirt') => messages(withPoints([[8, 0], [108, 0, height]], { surface }))
  const top = (speed: number) => `warning r1 at a hill top the bike leaves the ground from ${speed} km/h`
  assert.deepEqual(climb(8.17), [])
  assert.deepEqual(climb(8.18), [top(160)])
  for (const surface of ['dirt', 'sand', 'wet']) assert.deepEqual(climb(9, surface), [top(153)])
  assert.deepEqual(climb(9, 'asphalt'), ['warning r1 the steepest place is 13.5 %, more than 12 % for asphalt', top(153)])
  // Two sharp tops: one warning with the lowest speed
  assert.deepEqual(messages(withPoints([[8, 0], [108, 0, 9], [208, 0], [258, 0, 9], [308, 0]], { surface: 'dirt' })).filter((line) => line.includes('hill top')), [top(76)])
})

test('a road in front of the garage above 0.1 m is a warning', () => {
  const at = (height: number) => messages(withPoints([[-60, 0, height], [60, 0, height]]))
  const raised = (id: string, height: number) => `warning ${id} the road at the garage is at ${height} m, it must be 0 there`
  assert.deepEqual(at(2.04), [raised('r1', 2)])
  assert.deepEqual(at(0.1), [])
  assert.deepEqual(at(0.11), [raised('r1', 0.1)])
  const far = { ...road, id: 'r2', points: [[-60, -500, 5], [60, -500, 5]] }
  assert.deepEqual(messages({ ...base, roads: [far, road] }), [])
  assert.deepEqual(messages({ ...withPoints([[-60, 0, 2], [60, 0, 2]]), gates: [{ ...gate, x: -200 }, { ...gate, id: 'g2', x: 200 }] }), [])
  assert.deepEqual(messages({ ...base, roads: [] }), ['warning - no free way from the keep-free zone to a road'])
  // The middle of the wide road is farther than the narrow one, its edge is nearer
  const narrow = { ...road, width: 2 }
  const wide = { ...road, id: 'r2', width: 30, points: [[-60, -10, 5], [60, -10, 5]] }
  assert.deepEqual(messages({ ...base, roads: [narrow, wide] }), [raised('r2', 5)])
})

// -- Painted land and "Own height" --

const ownRoad = (points: unknown) => ({ ...road, points, ownHeight: true })

test('land and "Own height" are read and written back the same', () => {
  const value = { ...base, roads: [ownRoad([[-60, 0, -100], [0, 0], [60, 0, 100]])], land: [[-500, -500, -100], [20, 20, 0.1], [21, 20, 12.3], [500, 500, 100]] }
  assert.equal(JSON.stringify(readMap(value).map), JSON.stringify(value))
})

test('a file without land and "Own height" is written back byte for byte, and no land is no field', () => {
  const text = JSON.stringify({ ...base, gates, roads: [{ ...road, points: [[-60, 0], [0, 0, 2], [60, 0]] }], objects: [object], walls: [wall], holes: [hole], grass: [{ asset: 'Grass_Field_High_A', plates: [[1, -1, 2]] }] })
  assert.equal(JSON.stringify(readMap(JSON.parse(text)).map), text)
  assert.equal(JSON.stringify(readMap({ ...base, land: [] }).map), JSON.stringify(base))
})

test('a wrong corner of land is one error', () => {
  const wrong: [unknown, string][] = [
    [{}, 'land must be a list'],
    [[[1, 1]], 'land: a corner must be [column, row, height], column and row whole numbers'],
    [[[0.5, 0, 1]], 'land: a corner must be [column, row, height], column and row whole numbers'],
    [[[0, 0, '1']], 'land: a corner must be [column, row, height], column and row whole numbers'],
    [[[0, 0, NaN]], 'land: a corner must be [column, row, height], column and row whole numbers'],
    [[[501, 0, 1]], 'land: a corner is more than 2000 m from 0'],
    [[[0, -501, 1]], 'land: a corner is more than 2000 m from 0'],
    [[[7, 7, 1], [7, 7, 2]], 'land: a corner is there twice'],
    [[[0, 0, 0]], 'land: a corner at height 0 must be left out'],
    [[[0, 0, 0.05]], 'land: a height must be in steps of 0.1'],
    [[[0, 0, 100.1]], 'land: a height must be from -100 to 100'],
    [[[0, 0, -100.1]], 'land: a height must be from -100 to 100'],
    [Array.from({ length: 100001 }, (_, i) => [i % 500, Math.floor(i / 500), 1]), 'land has more than 100000 items'],
  ]
  for (const [land, message] of wrong) {
    const value = { ...base, land }
    assert.equal(readMap(value).map, undefined, message)
    assert.deepEqual(messages(value), [`error m ${message}`])
  }
  assert.equal(LIMITS.land, 100000)
})

test('100000 corners are read', () => {
  const land = Array.from({ length: 100000 }, (_, i) => [(i % 400) - 200, Math.floor(i / 400) + 40, 1])
  assert.equal(readMap({ ...base, land }).map?.land?.length, 100000)
})

test('ownHeight is true or not there', () => {
  for (const ownHeight of [false, 1, 'true', null, {}]) {
    const value = { ...base, roads: [{ ...road, ownHeight }] }
    assert.equal(readMap(value).map, undefined, String(ownHeight))
    assert.deepEqual(messages(value), ['error r1 roads[0].ownHeight must be true'])
  }
})

test('a road point goes below 0 only with "Own height"', () => {
  const low = [[-60, -500], [60, -500, -100]]
  assert.deepEqual(messages({ ...base, roads: [road, { ...road, id: 'r2', points: low }] }), ['error r2 roads[1].points[1][2] must be from 0 to 100'])
  assert.deepEqual(readMap({ ...base, roads: [ownRoad(low)] }).map?.roads[0].points, low)
  for (const height of [-100.001, 100.001]) assert.deepEqual(messages({ ...base, roads: [ownRoad([[0, 0], [60, 0, height]])] }), ['error r1 roads[0].points[1][2] must be from -100 to 100'])
})

// -- Warnings with the land --

// Far from all roads and from the garage
const farGates = [{ ...gate, x: 1000, z: 1000 }, { ...gate, id: 'g2', x: 1000, z: 1100 }]
// Painted corners on the grid line z = row * 4, one for each column from `first` to `last`
const paintedRow = (row: number, first: number, last: number, height: (column: number) => number) =>
  Array.from({ length: last - first + 1 }, (_, i) => [first + i, row, height(first + i)]).filter(([, , at]) => at !== 0)
const onLand = (points: unknown, land: unknown, patch: object = {}) => ({ ...base, gates: farGates, roads: [{ ...road, points, ...patch }], land })

test('a road on hills is warned for the steepness and the jumps of its whole height', () => {
  // Land up 25 % from x = -40 to x = 40, then 20 m high. The mean of 41 places keeps 25 % in the middle of the ramp.
  // At the top the slope changes by 0.25 over 41 m: the bike leaves the ground from sqrt(9.81 * 41 / 0.25) * 3.6 = 144 km/h
  const land = paintedRow(-125, -10, 25, (column) => Math.min(column + 10, 20))
  const points = [[-100, -500], [100, -500]]
  assert.deepEqual(messages(onLand(points, land)), [
    'warning r1 the steepest place is 25 %, more than 12 % for asphalt',
    'warning r1 at a hill top the bike leaves the ground from 144 km/h',
  ])
  // "Own height" keeps the road at 0: the land goes to the road
  assert.deepEqual(messages(onLand(points, land, { ownHeight: true })), [])
})

test('a road that the land does not lift keeps the numbers of its own heights', () => {
  const points = [[8, 0], [108, 0, 9]]
  const own = messages(withPoints(points))
  assert.equal(own.length, 2)
  assert.deepEqual(messages({ ...withPoints(points), land: [[0, 200, 30]] }), own)
})

test('a gate on land that is not 0 is a warning, and so is a road end that the land lifts to a gate', () => {
  // 3 m high up to x = 0, then down 5 % to 0 at x = 60
  const land = paintedRow(-125, -30, 14, (column) => (column <= 0 ? 3 : (15 - column) / 5))
  const gatesAt = (turn = 0) => [{ ...gate, x: -100, z: -500, turn }, { ...gate, id: 'g2', x: 100, z: -500 }]
  assert.deepEqual(messages({ ...base, gates: gatesAt(), roads: [{ ...road, points: [[-100, -500], [100, -500]] }], land }), [
    'warning r1 road r1 is at 3 m at gate 1, it must be 0 there',
    'warning g1 gate 1 is on land at 3 m, the land must be 0 there',
  ])
  // Without a road: the gate is 10 m wide, and 5 m to the side the land is 1.5 m high. Turned by 90 degrees, it is not on that land
  const beside = (turn: number) => messages({ ...base, roads: [], gates: gatesAt(turn), land: [[-25, -124, 2]] })
  assert.deepEqual(beside(0), ['warning g1 gate 1 is on land at 1.5 m, the land must be 0 there'])
  assert.deepEqual(beside(Math.PI / 2), [])
  // A road that crosses 5 m before the end holds it at its own height, 0: the land under the road and the gate is 0 too
  const crossing = { ...road, id: 'r2', points: [[95, -560], [95, -440]] }
  const ending = { ...road, points: [[-100, -500], [100, -500]] }
  assert.deepEqual(messages({ ...base, gates: gatesAt(), roads: [crossing, ending], land: [[25, -125, 3]] }), [])
})

test('the road at the garage is warned with the height of the land', () => {
  const at = (height: number) => messages({ ...withPoints([[-60, 0], [60, 0]]), land: paintedRow(0, -20, 20, () => height) })
  assert.deepEqual(at(1), ['warning r1 the road at the garage is at 1 m, it must be 0 there'])
  assert.deepEqual(at(-1), ['warning r1 the road at the garage is at -1 m, it must be 0 there'])
})

test('two roads with a step of the land between them are one warning', () => {
  const at = (id: string, z: number, height: number) => ({ ...road, id, ownHeight: true, points: [[-60, z, height], [60, z, height]] })
  assert.deepEqual(messages({ ...base, gates: farGates, roads: [at('r1', -500, 3), at('r2', -518, 8)] }), [
    'warning r1 road r1 is at 3 m and road r2 at 8 m beside each other, the land has a step between them',
  ])
  assert.deepEqual(messages({ ...base, gates: farGates, roads: [at('r1', -500, 3), at('r2', -518, 3.5)] }), [])
})

test('no more than 100 warnings about a step in the land', () => {
  // 15 roads on top of each other, each 1 m higher than the one before: 105 pairs
  const roads = Array.from({ length: 15 }, (_, i) => ({ ...road, id: `r${i}`, ownHeight: true, points: [[-60, -500, i], [60, -500, i]] }))
  assert.equal(messages({ ...base, gates: farGates, roads }).length, 100)
})
