import assert from 'node:assert/strict'
import { test } from 'node:test'
import { ASSETS } from '../src/assets.ts'
import { distanceToRoad, lineOf } from '../src/curve.ts'
import type { Point } from '../src/curve.ts'
import { createEditor, emptyMap } from '../src/editor.ts'
import type { Editor, Tool } from '../src/editor.ts'
import { garageArea, wallAtGarage } from '../src/garage.ts'
import { readMap, roadUnder } from '../src/map-file.ts'
import type { Garage, MapFile } from '../src/map-file.ts'
import { HOLE_COUNT, HOLE_RADIUS, RANDOM_RANGES, WALL_PIECES, nearestRoad } from '../src/random.ts'
import { areaOf, areasOverlap, circleInArea, onPiece, placesOf, toWorld } from '../src/walls.ts'

const seeded = (seed = 1) => () => (seed = (seed * 48271) % 2147483647) / 2147483647
const roadOf = (points: Point[]): MapFile['roads'][number] => ({ id: 'r', surface: 'asphalt', width: 10, points })
const straight = roadOf([[-80, -40], [80, -40]])
const TODAY: Garage = { id: 'garage', x: 8, z: 21.5, turn: 0 }
const far: Garage = { id: 'garage', x: 5000, z: -3000, turn: 0.5 }
const atGarage = (at: Point, radius: number, garage: Garage = TODAY) => circleInArea(garageArea(garage), at, radius)
const start = (tool: Tool, patch: Partial<MapFile> = {}, seed = 1) => {
  const editor = createEditor({ ...emptyMap(), roads: [straight], ...patch }, seeded(seed))
  editor.setTool(tool)
  editor.setRandom(true)
  return editor
}
const map = (editor: Editor) => editor.getSnapshot().map
const errors = (editor: Editor) => readMap(map(editor)).problems.filter(({ level }) => level === 'error')

test('a random click places objects inside the ranges, off the road and the garage, as one step', () => {
  for (const group of ['tree', 'rock', 'bush', 'small'] as const) {
    for (let seed = 1; seed <= 10; seed++) {
      const editor = start('object', { garage: TODAY }, seed * 999)
      editor.setScatterGroup(group)
      editor.press([8, -28], 1, 0)
      const { objects } = map(editor)
      const { radius, count } = RANDOM_RANGES[group]
      assert.ok(objects.length >= 1 && objects.length <= count[1])
      for (const { asset, x, z, scale } of objects) {
        const known = ASSETS.get(asset)!
        assert.equal(known.group, group)
        assert.ok(Math.hypot(x - 8, z + 28) <= radius[1])
        assert.ok(!atGarage([x, z], known.radius * scale))
        assert.ok(!roadUnder([x, z], known.radius * scale, [{ half: 5, line: lineOf(straight.points) }]))
      }
      assert.deepEqual(errors(editor), [])
      editor.undo()
      assert.equal(map(editor).objects.length, 0)
      assert.equal(editor.getSnapshot().canUndo, false)
    }
  }
})

test('a random click with no room adds nothing', () => {
  // A seed whose two circles stay where nothing is allowed
  const editor = start('object', { garage: TODAY }, 2)
  editor.press([8, 20], 1, 0)
  editor.setScatterGroup('small')
  editor.press([8, 20], 1, 1000)
  assert.equal(map(editor).objects.length, 0)
  assert.equal(editor.getSnapshot().canUndo, false)
  assert.match(editor.getSnapshot().notice, /No room/)
})

test('a random click keeps off a turned, far garage; without a garage the ground is free', () => {
  const at = toWorld(far, [0, 0])
  let onIt = 0
  for (let seed = 1; seed <= 20; seed++) {
    const editor = start('object', { garage: far }, seed * 999)
    const bare = start('object', {}, seed * 999)
    for (const one of [editor, bare]) {
      one.setScatterGroup('small')
      one.press(at, 1, 0)
    }
    for (const { asset, x, z, scale } of map(editor).objects) assert.ok(!atGarage([x, z], ASSETS.get(asset)!.radius * scale, far))
    onIt += map(bare).objects.filter(({ x, z }) => atGarage([x, z], 0, far)).length
  }
  assert.ok(onIt > 0)
})

test('a random wall keeps out of a turned, far garage', () => {
  // The click is between the road and the door side of the garage, so the hill of a wall goes to the garage
  const road = roadOf([toWorld(far, [-60, -30]), toWorld(far, [60, -30])])
  let onIt = 0
  for (let seed = 1; seed <= 20; seed++) {
    const editor = start('wall', { roads: [road], garage: far }, seed * 999)
    const bare = start('wall', { roads: [road] }, seed * 999)
    for (const one of [editor, bare]) one.press(toWorld(far, [0, -18]), 1, 0)
    for (const wall of map(editor).walls) assert.ok(!wallAtGarage(far, areaOf(wall)))
    onIt += map(bare).walls.filter((wall) => wallAtGarage(far, areaOf(wall))).length
  }
  assert.ok(onIt > 0)
  // Today's place is free: the same click there puts walls on it
  const today = roadOf([toWorld(TODAY, [-60, -30]), toWorld(TODAY, [60, -30])])
  let there = 0
  for (let seed = 1; seed <= 20; seed++) {
    const editor = start('wall', { roads: [today], garage: far }, seed * 999)
    editor.press(toWorld(TODAY, [0, -18]), 1, 0)
    there += map(editor).walls.filter((wall) => wallAtGarage(TODAY, areaOf(wall))).length
  }
  assert.ok(there > 0)
})

test('a random stroke uses the shown brush and keeps the settings of the user', () => {
  const editor = start('brush')
  const before = editor.getSnapshot().brush
  for (let n = 0; n < 8; n++) {
    const { painting } = editor.getSnapshot()
    const { radius: range } = RANDOM_RANGES.tree
    assert.ok(painting.radius >= range[0] && painting.radius <= range[1])
    assert.ok(painting.kinds.length > 0 && painting.kinds.every((kind) => before.kinds.includes(kind)))
    const at: Point = [-150 + n * 45, 60]
    editor.press(at, 1, 0)
    assert.equal(editor.getSnapshot().painting, painting)
    editor.endDrag()
    const added = map(editor).objects.filter(({ x, z }) => Math.hypot(x - at[0], z - at[1]) <= painting.radius)
    assert.ok(added.length > 0)
    assert.ok(added.every(({ asset }) => painting.kinds.some((kind) => asset.startsWith(kind))))
    editor.press(at, 1, 0, true)
    editor.endDrag()
  }
  assert.equal(editor.getSnapshot().brush, before)
  editor.setRandom(false)
  assert.equal(editor.getSnapshot().painting, before)
})

test('a random stroke is one step; a cancelled one adds nothing', () => {
  const editor = start('brush')
  editor.press([0, 60], 1, 0)
  editor.paintTo([20, 60])
  editor.escape()
  assert.equal(map(editor).objects.length, 0)
  assert.equal(editor.getSnapshot().canUndo, false)
  editor.press([0, 60], 1, 0)
  editor.paintTo([20, 60])
  editor.endDrag()
  editor.undo()
  assert.equal(map(editor).objects.length, 0)
  assert.equal(editor.getSnapshot().canUndo, false)
})

test('random holes are on the road, near the click and never overlap', () => {
  for (let seed = 1; seed <= 20; seed++) {
    const editor = start('hole', {}, seed * 999)
    editor.press([0, -40], 1, 0)
    const first = map(editor).holes.length
    assert.ok(first >= HOLE_COUNT[0] && first <= HOLE_COUNT[1])
    editor.press([0, -40], 1, 1000)
    const { holes } = map(editor)
    assert.ok(holes.every(({ x, z }) => Math.hypot(x, z + 40) <= HOLE_RADIUS[1]))
    holes.forEach((a, i) => holes.slice(i + 1).forEach((b) => assert.ok(Math.hypot(a.x - b.x, a.z - b.z) > 1)))
    assert.deepEqual(errors(editor), [])
    editor.undo()
    if (holes.length > first) assert.equal(map(editor).holes.length, first)
  }
  const off = start('hole')
  off.press([0, 40], 1, 0)
  assert.equal(map(off).holes.length, 0)
  assert.match(off.getSnapshot().notice, /hole/)
})

test('a random wall faces the road on both sides, in both drawing orders, and keeps off it', () => {
  const lines: Point[][] = [[[-80, -40], [80, -40]], [[-40, -100], [-40, 100]], [[-80, -40], [-30, -55], [30, -55], [80, -40]]]
  for (const line of lines) {
    for (const points of [line, line.toReversed()]) {
      const road = roadOf(points)
      for (const side of [-1, 1]) {
        const [x, z] = line.length > 2 ? [-20, -55] : line[0][0] === line[1][0] ? [-40, -20] : [-20, -40]
        const near = nearestRoad([road], [x, z])!.point
        const click: Point = line[0][0] === line[1][0] ? [near[0] + side * 8, near[1]] : [near[0], near[1] + side * 8]
        let placed = 0
        for (let seed = 1; seed <= 10; seed++) {
          const editor = start('wall', { roads: [road], gates: [{ id: 'a', x: 0, z: 0, height: 0, turn: 0, width: 10 }, { id: 'b', x: 0, z: 0, height: 0, turn: 0, width: 10 }] }, seed * 999)
          editor.press(click, 1, 0)
          const [wall] = map(editor).walls
          if (!wall) continue
          placed++
          assert.ok(wall.pieces.length >= WALL_PIECES[0] && wall.pieces.length <= WALL_PIECES[1])
          assert.equal(editor.getSnapshot().selection?.item, wall.id)
          const places = placesOf(wall)
          wall.pieces.forEach((piece, i) => {
            const [mx, mz] = onPiece(places[i], piece, 0.5)
            const turn = (places[i].turn + places[i + 1].turn) / 2
            const found = nearestRoad([road], [mx, mz])!
            const dot = (-Math.sin(turn) * (found.point[0] - mx) - Math.cos(turn) * (found.point[1] - mz)) / found.away
            assert.ok(dot > 0.8)
            assert.ok(Math.abs(Math.sin(turn - found.turn)) < 0.3)
          })
          assert.ok(errors(editor).every(({ message }) => !message.includes('wall') && !message.includes('road')))
          editor.undo()
          assert.equal(map(editor).walls.length, 0)
          assert.equal(editor.getSnapshot().canUndo, false)
        }
        assert.ok(placed > 0, `${JSON.stringify(points)} side ${side}`)
      }
    }
  }
})

test('a random wall with no road near, or on the road, adds nothing', () => {
  const far = start('wall')
  far.press([0, 60], 1, 0)
  assert.match(far.getSnapshot().notice, /closer to a road/)
  const on = start('wall')
  on.press([0, -40], 1, 0)
  assert.match(on.getSnapshot().notice, /No room/)
  for (const editor of [far, on]) {
    assert.equal(map(editor).walls.length, 0)
    assert.equal(editor.getSnapshot().canUndo, false)
  }
  assert.ok(distanceToRoad([0, 60], lineOf(straight.points)) > 30)
})

test('random walls never overlap; a covered spot adds nothing', () => {
  const editor = start('wall')
  for (let i = 0; i < 100; i++) editor.press([-70 + ((i * 37) % 140), i % 2 ? -30 - (i % 3) * 4 : -50 - (i % 3) * 4], 1, i * 1000)
  const { walls } = map(editor)
  assert.ok(walls.length > 2)
  walls.forEach((a, i) => walls.slice(i + 1).forEach((b) => assert.ok(!areasOverlap(areaOf(a), areaOf(b)))))

  const one = start('wall')
  one.press([0, -30], 1, 0)
  const [wall] = map(one).walls
  one.press([0, -30], 1, 1000)
  assert.deepEqual(map(one).walls, [wall])
  assert.match(one.getSnapshot().notice, /No room/)
  one.undo()
  assert.equal(one.getSnapshot().canUndo, false)

  // Touching is fine: the same row again, one total length of its ends further
  assert.ok(areasOverlap(areaOf(wall), areaOf(wall)))
  const row = { ...wall, asset: 'Wall_Stone', x: 0, z: 0, turn: 0, pieces: ['Straight'] }
  assert.ok(!areasOverlap(areaOf(row), areaOf({ ...row, x: 4 + 2 * 5.9 })))
  assert.ok(areasOverlap(areaOf(row), areaOf({ ...row, x: 4 + 2 * 5.9 - 0.01 })))
})

test('with Random off a click places one thing, as before', () => {
  const editor = start('object')
  editor.setRandom(false)
  editor.press([0, 60], 1, 0)
  editor.setTool('hole')
  editor.press([0, -40], 1, 1000)
  editor.setTool('wall')
  editor.press([0, 80], 1, 2000)
  const { objects, holes, walls } = map(editor)
  assert.deepEqual([objects.length, objects[0].asset.startsWith('Tree_Pine'), holes.length, holes[0].asset], [1, true, 1, 'Road_Pothole'])
  assert.deepEqual([walls[0].asset, walls[0].turn, walls[0].pieces.length], ['Wall_Stone', 0, 1])
})

test('the nearest road is the first nearest sample of all roads, also a road of one point', () => {
  const roads = [roadOf([[-80, -40], [80, -40]]), roadOf([[0, -100], [0, 100]]), roadOf([[33, 33]]), roadOf([])]
  for (let x = -90; x <= 90; x += 9) {
    for (let z = -110; z <= 110; z += 11) {
      let away = Infinity, point: Point | undefined
      for (const sample of roads.flatMap(({ points }) => lineOf(points).samples)) {
        const next = Math.hypot(sample[0] - x, sample[1] - z)
        if (next < away) [away, point] = [next, sample]
      }
      const found = nearestRoad(roads, [x, z])
      assert.deepEqual([found?.away, found?.point], [away, point])
    }
  }
})
