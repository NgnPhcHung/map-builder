import assert from 'node:assert/strict'
import { test } from 'node:test'
import { GRASS, GRASS_KINDS, grassNames } from '../src/assets.ts'
import type { GrassKind } from '../src/assets.ts'
import type { Point } from '../src/curve.ts'
import { createEditor, emptyMap } from '../src/editor.ts'
import type { Editor } from '../src/editor.ts'
import { exportMap, openFile } from '../src/files.ts'
import { garageArea } from '../src/garage.ts'
import { LIMITS, readMap } from '../src/map-file.ts'
import type { Garage, Grass, GrassSquare, MapFile } from '../src/map-file.ts'
import { GRASS_RADIUS } from '../src/random.ts'
import { areaOf, boxInArea, circleInArea, toWorld } from '../src/walls.ts'

const seeded = (seed = 1) => () => (seed = (seed * 48271) % 2147483647) / 2147483647
const start = (patch: Partial<MapFile> = {}, seed = 1) => {
  const editor = createEditor({ ...emptyMap(), ...patch }, seeded(seed))
  editor.setTool('grass')
  return editor
}
const map = (editor: Editor) => editor.getSnapshot().map
const middle = (column: number, row: number): Point => [column * 4 + 2, row * 4 + 2]

/** "column row" of every square, with its plate name and turn. */
const cells = (of: MapFile) => new Map((of.grass ?? []).flatMap(({ asset, plates }) => plates.map(([column, row, turn]): [string, { asset: string; turn: number }] => [`${column} ${row}`, { asset, turn }])))
const kindAt = (editor: Editor, column: number, row: number) => GRASS.get(cells(map(editor)).get(`${column} ${row}`)?.asset ?? '')

/** One click of the Grass tool; the radius 1 paints the one square at its middle. */
function click(editor: Editor, at: Point, kind: GrassKind = 'Field_Low', radius = 1, erase = false) {
  editor.setGrass({ kind, radius })
  assert.equal(editor.press(at, 1, 0, erase), 'stroke')
  editor.endDrag()
}
const undoSteps = (editor: Editor) => {
  let steps = 0
  for (; editor.getSnapshot().canUndo; steps++) editor.undo()
  for (let i = 0; i < steps; i++) editor.redo()
  return steps
}
const squares = (count: number, row = 100): GrassSquare[] => Array.from({ length: count }, (_, i) => [(i % 200) + 10, row + Math.floor(i / 200), 0])
const errors = (grass: unknown) => readMap({ ...emptyMap(), grass }).problems.filter(({ level }) => level === 'error').map(({ message }) => message)

test('16 plate names, no Far ones', () => {
  assert.equal(GRASS.size, 16)
  assert.deepEqual(GRASS_KINDS.map((kind) => grassNames(kind).length), [2, 3, 2, 3, 3, 3])
  assert.ok(![...GRASS.keys()].some((name) => name.endsWith('_Far')))
})

test('a map without grass has no field: old files open and are saved byte for byte', async () => {
  const old = emptyMap()
  const read = readMap(JSON.parse(JSON.stringify(old)))
  assert.deepEqual(read.problems.filter(({ level }) => level === 'error'), [])
  assert.ok(read.map && !('grass' in read.map))
  assert.equal(exportMap(old, []).text, JSON.stringify(old))
  assert.equal(exportMap({ ...old, grass: [] }, []).text, JSON.stringify(old))
  assert.equal(exportMap({ ...old, grass: [{ asset: 'Grass_Field_Low_A', plates: [] }] }, []).text, JSON.stringify(old))

  // Painted and erased again: the field is gone
  const editor = start(old)
  click(editor, middle(50, 50))
  assert.equal(map(editor).grass?.length, 1)
  click(editor, middle(50, 50), 'Field_Low', 1, true)
  assert.equal(JSON.stringify(map(editor)), JSON.stringify(old))

  // Another map must not keep the grass of this one
  click(editor, middle(50, 50))
  editor.newMap()
  assert.ok(!('grass' in map(editor)))
  editor.undo()
  assert.equal(map(editor).grass?.length, 1)
  await openFile(editor, { size: 1, text: async () => JSON.stringify(old) })
  assert.ok(!('grass' in map(editor)))
})

test('save and open again gives the same squares and the same text', async () => {
  const editor = start()
  GRASS_KINDS.forEach((kind, i) => click(editor, middle(50 + i * 10, 50), kind, 9))
  const { text } = exportMap(map(editor), [])
  assert.ok(text)
  const other = start()
  const opened = await openFile(other, { size: text.length, text: async () => text })
  assert.deepEqual(opened.problems?.filter(({ level }) => level === 'error'), [])
  assert.deepEqual(map(other).grass, map(editor).grass)
  assert.equal(exportMap(map(other), []).text, text)
})

test('every wrong value gives one short problem, not one for each square', () => {
  const one = (plates: unknown, asset = 'Grass_Field_Low_A') => errors([{ asset, plates }])
  const past = LIMITS.coordinate / 4
  assert.deepEqual(one([[-past, -past, 0], [past - 1, past - 1, 3]]), [])

  assert.match(errors('grass')[0], /must be a list/)
  assert.match(errors(null)[0], /must be a list/)
  assert.match(errors([5])[0], /must be an object/)
  assert.match(errors([{ plates: [] }])[0], /missing field grass\[0\]\.asset/)
  assert.match(errors([{ asset: 'Grass_Field_Low_A' }])[0], /missing field grass\[0\]\.plates/)
  assert.match(errors([{ asset: 'Grass_Field_Low_A', plates: [], scale: 1 }])[0], /unknown field grass\[0\]\.scale/)
  assert.match(errors([{ asset: 7, plates: [] }])[0], /must be a text/)
  assert.match(one('all')[0], /must be a list/)
  for (const square of [[1, 2], [1, 2, 0, 0], [1.5, 2, 0], [1, 2.5, 0], [1, 2, 0.5], ['1', 2, 0], [1, 2, null], 5, null]) {
    const found = one(Array(1000).fill(square))
    assert.equal(found.length, 1, JSON.stringify(square))
    assert.match(found[0], /\[column, row, turn\] in whole numbers/)
  }
  for (const turn of [-1, 4]) assert.match(one([[1, 1, turn]])[0], /turn must be 0, 1, 2 or 3/)
  for (const [column, row] of [[past, 0], [-past - 1, 0], [0, past], [0, -past - 1], [1e300, 0]]) assert.match(one([[column, row, 0]])[0], new RegExp(`more than ${LIMITS.coordinate} m from 0`))

  for (const name of ['Grass_Field_High_Far', 'Grass_Plate_Low_Far', 'Grass_Field_High_C', 'Tree_Pine', '__proto__']) assert.deepEqual(one(squares(1000), name), [`unknown grass asset ${name}`])
  const entry = (asset: string, plates: GrassSquare[]) => ({ asset, plates })
  assert.deepEqual(errors([entry('Grass_Field_Low_A', [[1, 1, 0]]), entry('Grass_Field_Low_A', [[2, 2, 0]]), entry('Grass_Field_Low_A', [[3, 3, 0]])]), ['grass Grass_Field_Low_A is listed twice'])
  assert.deepEqual(one(Array(1000).fill([1, 1, 0])), ['grass Grass_Field_Low_A: a square is there twice, first at column 1, row 1'])
  assert.deepEqual(errors([entry('Grass_Field_Low_A', [[1, 1, 0]]), entry('Grass_Field_High_A', [[1, 1, 2]])]), ['grass Grass_Field_High_A: a square is there twice, first at column 1, row 1'])
})

test('a file with an unknown name gives no map; all 16 names in use can be read again', () => {
  for (const plates of [[[1, 1, 0]], []]) assert.equal(readMap({ ...emptyMap(), grass: [{ asset: 'Grass_Field_High_Far', plates }] }).map, undefined)
  const editor = start()
  GRASS_KINDS.forEach((kind, i) => click(editor, middle(50 + i * 10, 50), kind, 20))
  // Mixed beside high gives the border piece
  click(editor, middle(50, 70), 'Field_High', 9)
  click(editor, middle(55, 70), 'Field_Mix', 12)
  assert.equal(map(editor).grass?.length, 16)
  const read = readMap(map(editor))
  assert.ok(read.map)
  assert.deepEqual(read.problems.filter(({ level }) => level === 'error'), [])
})

test('no more than 20,000 squares in all; a huge list is refused at once', () => {
  assert.equal(LIMITS.grass, 20000)
  const two = (first: number, second: number) => errors([{ asset: 'Grass_Field_Low_A', plates: squares(first) }, { asset: 'Grass_Field_Low_B', plates: squares(second, 300) }])
  assert.deepEqual(two(10000, 10000), [])
  assert.deepEqual(two(10000, 10001), ['more than 20000 grass squares'])
  assert.match(errors([{ asset: 'Grass_Field_Low_A', plates: Array(20001).fill([1, 1, 0]) }])[0], /more than 20000 items/)
  assert.match(errors(Array(100000).fill({ asset: 'Grass_Field_Low_A', plates: [] }))[0], /more than 16 items/)
})

test('one stroke paints the squares in the circle along the way, as one undo step', () => {
  const editor = start()
  editor.setGrass({ kind: 'Field_High', radius: 10 })
  editor.press([202, 202], 1, 0)
  editor.paintTo([242, 202])
  editor.endDrag()
  const painted = cells(map(editor))
  for (let column = 40; column < 72; column++) {
    for (let row = 40; row < 62; row++) {
      const [x, z] = middle(column, row)
      const away = Math.hypot(x - Math.min(242, Math.max(202, x)), z - 202)
      assert.equal(painted.has(`${column} ${row}`), away <= 10, `${column} ${row}`)
    }
  }
  assert.ok([...painted.values()].every(({ asset, turn }) => GRASS.get(asset) === 'Field_High' && turn >= 0 && turn <= 3))
  assert.equal(new Set([...painted.values()].map(({ asset }) => asset)).size, 2)
  assert.deepEqual(readMap(map(editor)).problems.filter(({ level }) => level === 'error'), [])
  assert.equal(undoSteps(editor), 1)
})

test('a small circle paints the square under the mouse, also along a fast move', () => {
  const editor = start()
  // 1.4 m from the middle of the square 50 50
  click(editor, [201, 201], 'Field_Low', 1)
  assert.deepEqual([...cells(map(editor)).keys()], ['50 50'])
  editor.press([201, 241], 1, 0)
  editor.paintTo([241, 241])
  editor.endDrag()
  for (let column = 50; column <= 60; column++) assert.equal(kindAt(editor, column, 60), 'Field_Low', `${column}`)
})

test('the same kind again changes nothing, another kind replaces, Alt erases every kind', () => {
  const editor = start()
  click(editor, middle(50, 50), 'Field_High', 9)
  const first = map(editor)
  const count = cells(first).size

  click(editor, middle(50, 50), 'Field_High', 9)
  assert.equal(map(editor), first)
  assert.equal(undoSteps(editor), 1)
  click(editor, middle(90, 90), 'Field_High', 9, true)
  assert.equal(map(editor), first)
  assert.equal(undoSteps(editor), 1)

  click(editor, middle(50, 50), 'Plate_Low', 9)
  assert.equal(cells(map(editor)).size, count)
  assert.ok([...cells(map(editor)).keys()].every((key) => GRASS.get(cells(map(editor)).get(key)!.asset) === 'Plate_Low'))
  assert.equal(undoSteps(editor), 2)
  // The map before is not changed in place
  assert.ok([...cells(first).values()].every(({ asset }) => GRASS.get(asset) === 'Field_High'))

  click(editor, middle(52, 50), 'Field_Mix', 1)
  click(editor, middle(50, 50), 'Field_High', 50, true)
  assert.equal(map(editor).grass, undefined)
  assert.equal(undoSteps(editor), 4)
})

test('Escape in a stroke puts the map back', () => {
  const editor = start()
  click(editor, middle(50, 50), 'Field_High')
  const before = map(editor)
  editor.press(middle(60, 50), 1, 0)
  editor.paintTo(middle(70, 50))
  assert.notEqual(map(editor), before)
  editor.escape()
  assert.equal(map(editor), before)
  editor.paintTo(middle(80, 50))
  assert.equal(map(editor), before)
  assert.equal(undoSteps(editor), 1)
})

// Turn 0, 1, 2, 3 of the border piece: the high side is -Z, -X, +Z, +X
const SIDES = [[0, -1], [-1, 0], [0, 1], [1, 0]] as const
const BORDER = 'Grass_Field_Mix_A'
const at = (editor: Editor, column = 50, row = 50) => cells(map(editor)).get(`${column} ${row}`)
const plain = (editor: Editor, column = 50, row = 50) => assert.match(at(editor, column, row)?.asset ?? '', /^Grass_Field_Mix_[BC]$/)

test('a mixed field beside high grass is the border piece with its high side to it, also after a later change', () => {
  SIDES.forEach(([x, z], turn) => {
    for (const high of ['Field_High', 'Plate_High'] as const) {
      const editor = start()
      click(editor, middle(50, 50), 'Field_Mix')
      plain(editor)
      // High painted later
      click(editor, middle(50 + x, 50 + z), high)
      assert.deepEqual(at(editor), { asset: BORDER, turn })
      // Normal instead of high
      click(editor, middle(50 + x, 50 + z), 'Field_Low')
      plain(editor)
      editor.undo()
      assert.deepEqual(at(editor), { asset: BORDER, turn })
      // High erased
      click(editor, middle(50 + x, 50 + z), 'Field_Low', 1, true)
      plain(editor)
    }
    // Mixed painted later, beside high
    const editor = start()
    click(editor, middle(50 + x, 50 + z), 'Field_High')
    click(editor, middle(50, 50), 'Field_Mix')
    assert.deepEqual(at(editor), { asset: BORDER, turn })
  })
})

test('two high sides give one of them; a corner is not beside; only a mixed field turns', () => {
  const editor = start()
  click(editor, middle(50, 50), 'Field_Mix')
  click(editor, middle(51, 51), 'Field_High')
  plain(editor)
  click(editor, middle(49, 50), 'Field_High')
  assert.deepEqual(at(editor), { asset: BORDER, turn: 1 })
  const kept = at(editor)
  click(editor, middle(51, 50), 'Field_High')
  assert.deepEqual(at(editor), kept)
  click(editor, middle(49, 50), 'Field_High', 1, true)
  assert.deepEqual(at(editor), { asset: BORDER, turn: 3 })

  click(editor, middle(70, 50), 'Plate_Mix')
  click(editor, middle(71, 50), 'Field_High')
  assert.equal(GRASS.get(at(editor, 70, 50)!.asset), 'Plate_Mix')

  // A large area: every mixed square is right
  const large = start({}, 7)
  click(large, middle(50, 50), 'Field_Mix', 30)
  click(large, middle(50, 50), 'Field_High', 10)
  const all = cells(map(large))
  let borders = 0
  for (const [key, { asset, turn }] of all) {
    if (GRASS.get(asset) !== 'Field_Mix') continue
    const [column, row] = key.split(' ').map(Number)
    const high = SIDES.flatMap(([x, z], side) => (GRASS.get(all.get(`${column + x} ${row + z}`)?.asset ?? '') === 'Field_High' ? [side] : []))
    assert.equal(asset === BORDER, high.length > 0, key)
    if (high.length) assert.ok(high.includes(turn), key)
    borders += Number(high.length > 0)
  }
  assert.ok(borders > 10)
})

test('grass goes over roads, not under walls', () => {
  const road: MapFile['roads'][number] = { id: 'r', surface: 'asphalt', width: 10, points: [[160, 202], [240, 202]] }
  const wall = { id: 'w', asset: 'Wall_Stone', x: 180, z: 230, turn: 0, pieces: ['Straight', 'Straight', 'Straight', 'Straight'] }
  const editor = start({ roads: [road], walls: [wall] })
  click(editor, [202, 202], 'Field_Low', 40)
  assert.equal(kindAt(editor, 50, 50), 'Field_Low')
  const area = areaOf(wall)
  let refused = 0
  for (let column = 44; column < 57; column++) {
    for (let row = 54; row < 60; row++) {
      const [x, z] = middle(column, row)
      if (Math.hypot(x - 202, z - 202) > 40) continue
      const walled = circleInArea(area, [x, z], 0)
      refused += Number(walled)
      assert.equal(cells(map(editor)).has(`${column} ${row}`), !walled, `${column} ${row}`)
    }
  }
  assert.ok(refused > 0)
})

// The house and the keep-free zone of today's garage
const TODAY: Garage = { id: 'garage', x: 8, z: 21.5, turn: 0 }
const HOUSE = { minX: 0.95, maxX: 15.05, minZ: 13.2, maxZ: 29.5 }
const KEEP_FREE = { minX: 1, maxX: 15, minZ: 8, maxZ: 13.2 }

test('without gates no square touches the house or the keep-free zone, with gates it can', () => {
  const touches = (column: number, row: number) => [HOUSE, KEEP_FREE].some((box) => column * 4 <= box.maxX && column * 4 + 4 >= box.minX && row * 4 <= box.maxZ && row * 4 + 4 >= box.minZ)
  const editor = start({ garage: TODAY })
  click(editor, [8, 18], 'Field_Low', 30)
  const painted = cells(map(editor))
  for (let column = -3; column < 7; column++) for (let row = -1; row < 10; row++) if (Math.hypot(column * 4 + 2 - 8, row * 4 + 2 - 18) <= 30) assert.equal(painted.has(`${column} ${row}`), !touches(column, row), `${column} ${row}`)
  // The edge of z = 4..8 only touches the zone; x = -4..0 is 0.95 m away
  assert.ok(!painted.has('1 1') && painted.has('-1 4'))

  const gate = { x: 100, z: 100, height: 0, turn: 0, width: 10 }
  const open = start({ gates: [{ ...gate, id: 'a' }, { ...gate, id: 'b', x: 140 }] })
  click(open, [8, 18], 'Field_Low', 30)
  assert.ok(cells(map(open)).has('1 4'))
})

test('grass keeps out of a turned, far garage; without a garage the ground is free', () => {
  const garage: Garage = { id: 'garage', x: 5000, z: -3000, turn: 0.5 }
  const middleOfHouse = toWorld(garage, [0, 0])
  const under = `${Math.floor(middleOfHouse[0] / 4)} ${Math.floor(middleOfHouse[1] / 4)}`
  const editor = start({ garage })
  click(editor, middleOfHouse, 'Field_Low', 30)
  assert.ok(cells(map(editor)).size > 0 && !cells(map(editor)).has(under))
  for (const cell of cells(map(editor)).keys()) {
    const [column, row] = cell.split(' ').map(Number)
    assert.ok(!boxInArea(garageArea(garage), { minX: column * 4, maxX: column * 4 + 4, minZ: row * 4, maxZ: row * 4 + 4 }), cell)
  }
  // Today's place is free for it
  click(editor, middle(2, 5))
  assert.ok(cells(map(editor)).has('2 5'))
  const bare = start()
  click(bare, middleOfHouse, 'Field_Low', 30)
  assert.ok(cells(map(bare)).has(under))
  click(bare, middle(2, 5))
  assert.ok(cells(map(bare)).has('2 5'))
})

test('nothing past the edge of the map', () => {
  const edge = LIMITS.coordinate, past = edge / 4
  for (const [corner, last] of [[[edge, edge], `${past - 1} ${past - 1}`], [[-edge, -edge], `${-past} ${-past}`], [[2 * edge, -2 * edge], `${past - 1} ${-past}`]] as const) {
    const editor = start()
    click(editor, [corner[0], corner[1]], 'Field_Low', 12)
    assert.ok(cells(map(editor)).has(last))
    assert.deepEqual(readMap(map(editor)).problems.filter(({ level }) => level === 'error'), [])
  }
})

test('grass is not selected by a click and hides nothing', () => {
  const road: MapFile['roads'][number] = { id: 'r', surface: 'asphalt', width: 10, points: [[160, 202], [240, 202]] }
  const object = { id: 'o', asset: 'Tree_Pine', x: 202, z: 222, turn: 0, scale: 1, seed: 0 }
  const editor = start({ roads: [road], objects: [object] })
  click(editor, [202, 212], 'Field_High', 30)
  editor.setTool('select')
  editor.press([202, 222], 1, 0)
  assert.deepEqual(editor.getSnapshot().selection, { item: 'o' })
  editor.press([160, 202], 1, 1000)
  assert.deepEqual(editor.getSnapshot().selection, { road: 'r', point: 0 })
  editor.press([200, 202], 1, 2000)
  assert.deepEqual(editor.getSnapshot().selection, { road: 'r' })
  assert.equal(editor.press([202, 212], 1, 3000), 'empty')
})

test('at 20,000 squares the stroke stops with a notice; replacing and erasing still work', () => {
  const editor = start({ grass: [{ asset: 'Grass_Field_Low_A', plates: squares(19999) }] })
  click(editor, middle(400, 400), 'Field_High', 9)
  assert.equal(cells(map(editor)).size, 20000)
  assert.equal(editor.getSnapshot().notice, 'No more than 20000 grass squares')
  assert.equal(undoSteps(editor), 1)
  const full = map(editor)
  click(editor, middle(450, 450), 'Field_High', 9)
  assert.equal(map(editor), full)
  assert.equal(editor.getSnapshot().notice, 'No more than 20000 grass squares')
  click(editor, middle(10, 100), 'Field_High')
  assert.equal(kindAt(editor, 10, 100), 'Field_High')
  click(editor, middle(10, 100), 'Field_High', 1, true)
  assert.equal(cells(map(editor)).size, 19999)
  assert.equal(editor.getSnapshot().notice, '')
})

test('at exactly 20,000 squares only a new square gives the notice', () => {
  const editor = start({ grass: [{ asset: 'Grass_Field_Low_A', plates: squares(20000) }] })
  click(editor, middle(10, 100), 'Field_High')
  assert.equal(kindAt(editor, 10, 100), 'Field_High')
  assert.equal(editor.getSnapshot().notice, '')
  const replaced = map(editor)
  click(editor, middle(10, 100), 'Field_High')
  assert.equal(map(editor), replaced)
  assert.equal(editor.getSnapshot().notice, '')
  click(editor, middle(400, 400), 'Field_High')
  assert.equal(map(editor), replaced)
  assert.equal(editor.getSnapshot().notice, 'No more than 20000 grass squares')
  // One drag from empty ground onto grass keeps the notice; the next stroke starts without it
  editor.press(middle(400, 400), 1, 0)
  editor.paintTo(middle(10, 100))
  editor.endDrag()
  assert.equal(editor.getSnapshot().notice, 'No more than 20000 grass squares')
  click(editor, middle(10, 100), 'Field_High')
  assert.equal(editor.getSnapshot().notice, '')
})

test('the set radius stays between 1 and 50', () => {
  const editor = start()
  editor.setGrass({ radius: 500 })
  assert.equal(editor.getSnapshot().grassBrush.radius, 50)
  editor.setGrass({ radius: 0 })
  editor.setGrass({ radius: NaN })
  assert.equal(editor.getSnapshot().grassBrush.radius, 1)
})

test('Random: each stroke rolls a kind and a radius, shows them before, and keeps the settings', () => {
  const editor = start({}, 3)
  editor.setGrass({ kind: 'Plate_Mix', radius: 7 })
  const set = editor.getSnapshot().grassBrush
  editor.setRandom(true)
  const kinds = new Set<GrassKind>()
  for (let n = 0; n < 40; n++) {
    const { grassPainting } = editor.getSnapshot()
    const { kind, radius } = grassPainting
    assert.ok(radius >= GRASS_RADIUS[0] && radius <= GRASS_RADIUS[1])
    kinds.add(kind)
    const centre = middle(-400 + n * 20, 200)
    editor.press(centre, 1, 0)
    assert.equal(editor.getSnapshot().grassPainting, grassPainting)
    editor.endDrag()
    // Far apart, so these are the squares of this stroke only
    const own = [...cells(map(editor))].filter(([key]) => Math.abs(Number(key.split(' ')[0]) * 4 + 2 - centre[0]) <= 40)
    assert.ok(own.length > 0)
    assert.ok(own.every(([, { asset }]) => GRASS.get(asset) === kind), kind)
    assert.ok(own.every(([key]) => {
      const [x, z] = middle(Number(key.split(' ')[0]), Number(key.split(' ')[1]))
      return Math.hypot(x - centre[0], z - centre[1]) <= radius + 3
    }))
  }
  assert.equal(kinds.size, 6)
  assert.equal(editor.getSnapshot().grassBrush, set)
  editor.setRandom(false)
  assert.equal(editor.getSnapshot().grassPainting, set)

  // Random switched on in another tool: the first grass stroke is rolled too
  const other = createEditor(emptyMap(), seeded(5))
  other.setTool('brush')
  other.setRandom(true)
  const before = other.getSnapshot().grassPainting
  other.setTool('grass')
  assert.notEqual(other.getSnapshot().grassPainting, before)
})

test('the object brush and the grass do not change each other', () => {
  const editor = start()
  click(editor, middle(50, 50), 'Field_High', 10)
  const { grass } = map(editor)
  editor.setTool('brush')
  editor.press(middle(50, 50), 1, 0)
  editor.endDrag()
  assert.ok(map(editor).objects.length > 0)
  assert.equal(map(editor).grass, grass)
  const { objects } = map(editor)
  editor.setTool('grass')
  click(editor, middle(50, 50), 'Field_High', 50, true)
  assert.equal(map(editor).objects, objects)
})

test('a list of an opened map is not changed in place', () => {
  const list: Grass[] = [{ asset: 'Grass_Field_Low_A', plates: [[50, 50, 1]] }]
  const text = JSON.stringify(list)
  const editor = start({ grass: list })
  click(editor, middle(52, 50), 'Field_High')
  click(editor, middle(50, 50), 'Field_High')
  assert.equal(JSON.stringify(list), text)
})

test('a painted High field has about 1 of 3 squares _B, other two-shape kinds about half', () => {
  for (const [kind, min, max] of [['Field_High', 0.28, 0.38], ['Field_Low', 0.45, 0.55]] as const) {
    const editor = start({}, 11)
    for (let i = 0; i < 4; i++) click(editor, middle(50 + i * 40, 50), kind, 50)
    const names = [...cells(map(editor)).values()].map(({ asset }) => asset)
    const share = names.filter((name) => name.endsWith('_B')).length / names.length
    assert.ok(share >= min && share <= max, `${kind} ${share}`)
  }
})

// -- Far places --

test('grass at -200 km and at +200 km does not mix', () => {
  // [49999, 10000] had the same key as [50000, 0]
  const editor = start({ grass: [{ asset: 'Grass_Field_Low_A', plates: [[49999, 10000, 0]] }] })
  click(editor, middle(-50000, 0), 'Field_Low', 9)
  const before = cells(map(editor))
  assert.ok(before.has('-50000 0'))
  click(editor, middle(50000, 0), 'Field_Low', 9)
  assert.ok(cells(map(editor)).has('50000 0') && cells(map(editor)).has('49999 10000'))
  click(editor, middle(50000, 0), 'Field_Low', 9, true)
  assert.deepEqual(cells(map(editor)), before)
})

test('a move across 80 km erases the squares on its way only, in a short time', () => {
  const editor = start({ grass: [{ asset: 'Grass_Field_Low_A', plates: [[10000, 10000, 0], [10000, 100, 0]] }] })
  editor.setGrass({ radius: 1 })
  const started = performance.now()
  editor.press(middle(0, 0), 1, 0, true)
  editor.paintTo(middle(20000, 20000))
  editor.endDrag()
  assert.ok(performance.now() - started < 2000, `${performance.now() - started} ms`)
  assert.deepEqual([...cells(map(editor)).keys()], ['10000 100'])
})
