import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Point } from '../src/curve.ts'
import { emptyMap } from '../src/editor.ts'
import { createLandStroke } from '../src/land.ts'
import type { LandBrush } from '../src/land.ts'
import { LIMITS, readMap } from '../src/map-file.ts'
import type { LandCorner, MapFile } from '../src/map-file.ts'

const brush = (patch: Partial<LandBrush> = {}): LandBrush => ({ mode: 'raise', radius: 6, step: 0.5, ...patch })

/** One press with the mouse at these places, one after the other. */
function press(map: MapFile, tool: LandBrush, ...places: Point[]): MapFile {
  const stroke = createLandStroke(map, tool)
  let next = map
  places.forEach((place, i) => {
    const { land } = stroke(places[i - 1] ?? place, place)
    if (land) next = { ...map, land }
  })
  return next
}

const at = ({ land = [] }: MapFile, column: number, row: number) => land.find(([c, r]) => c === column && r === row)?.[2] ?? 0
const sorted = ({ land = [] }: MapFile) => land.toSorted((a, b) => a[0] - b[0] || a[1] - b[1])

/** A file that opens, with no two neighbour corners further apart than the brush may make them. */
function checkLand(map: MapFile) {
  assert.deepEqual(readMap(map).problems.filter(({ level }) => level === 'error'), [])
  const tenths = new Map((map.land ?? []).map(([column, row, height]) => [`${column} ${row}`, Math.round(height * 10)]))
  for (const [column, row, height] of map.land ?? []) {
    for (const right of [-1, 0, 1]) {
      for (const down of [-1, 0, 1]) {
        const apart = Math.abs(Math.round(height * 10) - (tenths.get(`${column + right} ${row + down}`) ?? 0))
        assert.ok(apart <= (right && down ? 37 : 26), `${apart / 10} m from ${column} ${row} to ${column + right} ${row + down}`)
      }
    }
  }
}

test('one press raises the corners under the brush by the step, once whatever the mouse does; the next press adds it again', () => {
  const flat = emptyMap()
  const once = press(flat, brush(), [100, 100], [104, 100], [100, 100], [104, 100])
  assert.equal(at(once, 25, 25), 0.5)
  assert.equal(at(once, 27, 25), 0.5)
  assert.ok(once.land?.every(([, , height]) => height === 0.5))
  assert.equal(flat.land, undefined)
  const twice = press(once, brush(), [100, 100])
  assert.equal(at(twice, 25, 25), 1)
  // 8 m from the second press
  assert.equal(at(twice, 27, 25), 0.5)
  checkLand(twice)
})

test('Lower goes down, and Clear brings back to 0 and leaves no corner', () => {
  const low = press(emptyMap(), brush({ mode: 'lower' }), [100, 100])
  assert.equal(at(low, 25, 25), -0.5)
  assert.deepEqual(press(low, brush({ mode: 'clear' }), [100, 100]).land, [])
  // Nothing to clear: no new list
  assert.equal(createLandStroke(emptyMap(), brush({ mode: 'clear' }))([100, 100], [100, 100]).land, undefined)
})

test('a brush of 1 m between the corners takes the nearest one', () => {
  assert.deepEqual(press(emptyMap(), brush({ radius: 1 }), [101.5, 102.8]).land, [[25, 26, 0.5]])
})

test('a fast move leaves no gap', () => {
  for (const to of [[300, 101], [300, 157]] satisfies Point[]) {
    const long = press(emptyMap(), brush({ radius: 1 }), [100, 101], to)
    const columns = new Set(long.land?.map(([column]) => column))
    for (let column = 25; column <= 75; column++) assert.ok(columns.has(column), `column ${column} to ${to}`)
  }
})

test('many presses on one place make no two neighbours steeper than 1 m up on 1.5 m', () => {
  let map = emptyMap()
  for (let i = 0; i < 30; i++) map = press(map, brush({ step: 1 }), [100, 100])
  assert.equal(at(map, 25, 25), 30)
  // 11 corners from the brush: 30 - 11 * 2.6
  assert.equal(at(map, 37, 25), 1.4)
  assert.equal(at(map, 38, 25), 0)
  checkLand(map)
})

test('beside the garage the land goes down to its corners, which stay at 0; with gates it is normal land', () => {
  let map = emptyMap()
  for (let i = 0; i < 3; i++) map = press(map, brush({ radius: 8, step: 10 }), [24, 20])
  assert.deepEqual([at(map, 5, 5), at(map, 6, 5), at(map, 8, 5)], [2.6, 5.2, 10.4])
  for (let column = 0; column <= 4; column++) for (let row = 1; row <= 8; row++) assert.equal(at(map, column, row), 0, `${column} ${row}`)
  checkLand(map)

  assert.equal(at(press(gated(), brush({ radius: 8, step: 10 }), [24, 20]), 4, 5), 10)
  // A corner that a file holds in the garage is not the brush's
  assert.equal(createLandStroke({ ...emptyMap(), land: [[2, 3, 5]] }, brush({ mode: 'clear' }))([8, 12], [8, 12]).land, undefined)
})

test('Clear in a high hill brings the land around it down, and no more than that', () => {
  let hill = emptyMap()
  for (let i = 0; i < 3; i++) hill = press(hill, brush({ radius: 12, step: 10 }), [200, 200])
  assert.equal(at(hill, 50, 50), 30)
  const cleared = press(hill, brush({ mode: 'clear', radius: 5 }), [200, 200])
  assert.deepEqual([at(cleared, 50, 50), at(cleared, 52, 50), at(cleared, 52, 52)], [0, 2.6, 6.3])
  assert.deepEqual([at(hill, 58, 50), at(cleared, 58, 50)], [17, 17])
  checkLand(cleared)
})

test('the same way in one move, in ten moves and there and back gives the same land', () => {
  const hill = press(emptyMap(), brush({ radius: 20, step: 10 }), [200, 200])
  const map = press(hill, brush({ mode: 'lower', radius: 9, step: 4 }), [236, 210])
  const way = Array.from({ length: 11 }, (_, i): Point => [150 + 10 * i, 180 + 4 * i])
  for (const mode of ['raise', 'lower', 'clear'] as const) {
    const tool = brush({ mode, radius: 7, step: 3 })
    const one = press(map, tool, way[0], way[10])
    assert.notDeepEqual(sorted(one), sorted(map), mode)
    assert.deepEqual(sorted(press(map, tool, ...way)), sorted(one), mode)
    assert.deepEqual(sorted(press(map, tool, way[10], way[4], way[7], way[0])), sorted(one), mode)
    checkLand(one)
  }
})

/** A map with a gate has no garage, so no land that must be at 0. */
const gated = (): MapFile => ({ ...emptyMap(), gates: [{ id: 'g', x: 200, z: 0, height: 0, turn: 0, width: 10 }] })

test('the land stops at 100 m up and down', () => {
  for (const [mode, sign] of [['raise', 1], ['lower', -1]] as const) {
    const tool = brush({ mode, radius: 1 })
    const top = press({ ...gated(), land: [[25, 25, sign * 99.8]] }, tool, [100, 100])
    assert.equal(at(top, 25, 25), sign * 100)
    assert.equal(createLandStroke(top, tool)([100, 100], [100, 100]).land, undefined)
  }
})

test('Raise beside a cliff of a hand-made file does not bring it down', () => {
  const map = press({ ...emptyMap(), land: [[26, 25, 50]] }, brush({ radius: 1 }), [100, 100])
  assert.deepEqual([at(map, 25, 25), at(map, 26, 25)], [0.5, 50])
})

test('at the limit of corners a move that needs more is not done at all, and the stroke stays full', () => {
  const land = Array.from({ length: LIMITS.land - 1 }, (_, i): LandCorner => [-500 + (i % 400), -500 + Math.floor(i / 400), 1])
  const map = { ...emptyMap(), land }
  // 9 corners have no room
  assert.deepEqual(createLandStroke(map, brush())([100, 100], [100, 100]), { land: undefined, full: true })

  const stroke = createLandStroke(map, brush({ radius: 1 }))
  assert.equal(stroke([100, 100], [100, 100]).land?.length, LIMITS.land)
  assert.deepEqual(stroke([100, 100], [108, 100]), { land: undefined, full: true })
  // A corner that is there already can still change
  const { land: after, full } = stroke([-1600, -1600], [-1600, -1600])
  assert.equal(after?.length, LIMITS.land)
  assert.ok(!after.some(([column, row]) => column === 26 && row === 25))
  assert.equal(full, true)
})

test('no corner is made past 2000 m', () => {
  for (const place of [[2000, 100], [-2000, -2000]] satisfies Point[]) {
    const map = press(emptyMap(), brush({ radius: 10, step: 10 }), place)
    assert.ok(map.land?.length)
    assert.deepEqual(readMap(map).problems.filter(({ level }) => level === 'error'), [])
  }
})
