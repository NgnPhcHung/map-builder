import assert from 'node:assert/strict'
import { test } from 'node:test'
import { bridgesOf } from '../src/bridges.ts'
import type { Point } from '../src/curve.ts'
import { createEditor, emptyMap } from '../src/editor.ts'
import { endHandles, handleAt, handlesOf, turnHandle, turnTo } from '../src/handles.ts'
import { findItem } from '../src/items.ts'
import type { MapFile, Road } from '../src/map-file.ts'
import { topAt } from '../src/road-shape.ts'
import { HIT } from '../src/view.ts'

const mapOf = (patch: Partial<MapFile> = {}): MapFile => ({ ...emptyMap(), ...patch })
const road = (id: string, points: Road['points'], width = 10.6): Road => ({ id, surface: 'asphalt', width, points })
const near = (actual: Point, [x, z]: Point, within = 1e-6) => assert.ok(Math.hypot(actual[0] - x, actual[1] - z) <= within, `${actual} is not ${[x, z]}`)

function handleOf(map: MapFile, id: string, pixel: number) {
  const found = findItem(map, id)
  assert.ok(found)
  return turnHandle(found, pixel)
}

test('the turn handle is 24 pixels outside the mark, in the direction of the turn', () => {
  const map = mapOf({
    objects: [{ id: 'o', asset: 'Tree_Pine', x: 10, z: 5, turn: Math.PI / 2, scale: 1, seed: 0 }],
    holes: [{ id: 'h', asset: 'Road_Pothole', x: 0, z: 0, turn: Math.PI }],
    gates: [{ id: 'g', x: 0, z: -30, turn: 0, height: 0, width: 10.6 }],
    walls: [{ id: 'w', asset: 'Wall_Stone', x: 20, z: 20, turn: 0, pieces: ['Straight'] }],
  })
  // The crown of the tree, 2.9 m
  near(handleOf(map, 'o', 0.1), [10, 5 - (2.9 + 2.4)])
  // Far out, the mark is never smaller than 10 pixels
  near(handleOf(map, 'o', 1), [10, 5 - 34])
  near(handleOf(map, 'h', 0.05), [-(0.5 + 1.2), 0])
  near(handleOf(map, 'g', 0.1), [5.3 + 2.4, -30])
  // A wall turns around its start; the finish end is 4 + 5.9 m along it
  near(handleOf(map, 'w', 0.1), [20 + 9.9 + 2.4, 20])
  const up = mapOf({ walls: [{ ...map.walls[0], turn: Math.PI / 2 }] })
  near(handleOf(up, 'w', 0.1), [20, 20 - 12.3])
})

test('the (+) handles are 26 pixels outside the two ends, along the road', () => {
  const straight = endHandles(road('a', [[0, 0], [100, 0]]), 0.5)
  near(straight.start, [-13, 0])
  near(straight.end, [113, 0])
  const bent = endHandles(road('b', [[0, 0], [40, 0], [40, 40]]), 1)
  assert.ok(bent.start[0] < -25)
  assert.ok(bent.end[1] > 65)
})

const picked = (map: MapFile, id: string) => {
  const editor = createEditor(map)
  editor.select(id)
  return editor
}
const flat = () => 0.1

test('a selected road has two handles, at the height of its ends; a thing has one for the turn', () => {
  const hill = road('a', [[0, 0], [60, 0], [120, 0, 4]])
  const map = mapOf({
    roads: [hill],
    objects: [{ id: 'o', asset: 'Rock_Single_A', x: 0, z: 50, turn: 0, scale: 1, seed: 0 }],
    holes: [{ id: 'h', asset: 'Road_Pothole', x: 90, z: 0, turn: 0 }],
    gates: [{ id: 'g', x: 0, z: -30, turn: 0, height: 3, width: 10.6 }],
  })
  const { bridges } = bridgesOf(map.roads)
  const of = (id: string) => handlesOf(picked(map, id).getSnapshot(), bridges, flat).map(({ kind, level }) => [kind, Math.round(level * 100) / 100])
  assert.deepEqual(of('a'), [['start', 0], ['end', 4]])
  assert.deepEqual(of('o'), [['turn', 0]])
  assert.deepEqual(of('g'), [['turn', 3]])
  const onRoad = topAt(hill, bridges, 90)
  assert.ok(onRoad > 1)
  const [[, level]] = of('h')
  assert.ok(Math.abs(Number(level) - onRoad) < 0.1, `${level}`)
})

test('there are no handles with nothing selected, with another tool, and while a road is drawn or gets longer', () => {
  const map = mapOf({ roads: [road('a', [[0, 0], [60, 0]])] })
  const editor = createEditor(map)
  const count = () => handlesOf(editor.getSnapshot(), [], flat).length
  assert.equal(count(), 0)
  editor.select('a')
  assert.equal(count(), 2)
  editor.extend('end')
  assert.equal(count(), 0)
  editor.escape()
  assert.equal(count(), 2)
  editor.setTool('wall')
  assert.equal(count(), 0)
})

test('handleAt: a handle is hit, but a point of the selected road comes first', () => {
  const map = mapOf({ roads: [road('a', [[0, 0], [100, 0]])] })
  const state = picked(map, 'a').getSnapshot()
  assert.equal(handleAt(state, [], [102.6, 0], 0.1)?.kind, 'end')
  assert.equal(handleAt(state, [], [-2.6, 0.5], 0.1)?.kind, 'start')
  assert.equal(handleAt(state, [], [102.6 + 1.2, 0], 0.1), undefined)
  // Far out, the (+) is 26 m from the end; a point of the road that lies there comes before it
  const loop = road('b', [[-20, 0], [-20, 40], [60, 40], [60, 0], [0, 0], [20, 0]])
  const at = endHandles(loop, 1).end
  const under = road('b', [at, ...loop.points.slice(1)])
  const busy = picked(mapOf({ roads: [under] }), 'b').getSnapshot()
  const { end } = endHandles(under, 1)
  assert.ok(Math.hypot(end[0] - at[0], end[1] - at[1]) < HIT, 'the point is under the handle')
  assert.equal(handleAt(busy, [], end, 1), undefined)
})

test('turnTo: the angle of the mouse around the thing, with Shift in steps of 15 degrees', () => {
  assert.equal(turnTo([1, 1], [11, 1], false), 0)
  assert.equal(turnTo([0, 0], [0, -10], false), Math.PI / 2)
  const twenty: Point = [Math.cos((20 * Math.PI) / 180), -Math.sin((20 * Math.PI) / 180)]
  assert.ok(Math.abs(turnTo([0, 0], twenty, false) - (20 * Math.PI) / 180) < 1e-9)
  assert.equal(turnTo([0, 0], twenty, true), Math.PI / 12)
  assert.equal(turnTo([0, 0], [10, 0.5], true), 0)
})
