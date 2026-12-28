import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import { Ray, Raycaster, Vector3 } from 'three'
import { bridgesOf } from '../src/bridges.ts'
import type { MapFile, Road } from '../src/map-file.ts'
import { loadModels } from '../src/models.ts'
import type { ModelFile } from '../src/models.ts'
import { heightOn, onLevel, seenAt } from '../src/pick.ts'
import { buildScene } from '../src/scene.ts'
import type { MapScene } from '../src/scene.ts'

const read = async (file: ModelFile) => new Uint8Array(await readFile(new URL('../public/models/' + file, import.meta.url))).buffer
const models = await loadModels(read)

const mapOf = (patch: Partial<MapFile> = {}): MapFile => ({ version: 1, id: 'test', gates: [], roads: [], objects: [], walls: [], holes: [], ...patch })
const road = (id: string, points: Road['points'], patch: Partial<Road> = {}): Road => ({ id, surface: 'asphalt', width: 10.6, points, ...patch })
const rock = (id: string, x: number, z: number) => ({ id, asset: 'Rock_Single_A', x, z, turn: 0, scale: 1, seed: 0 })
const pothole = (id: string, x: number, z: number) => ({ id, asset: 'Road_Pothole', x, z, turn: 0 })
const build = (map: MapFile) => buildScene(map, bridgesOf(map.roads).bridges, models)

type Xyz = [number, number, number]
const from = (eye: Xyz, to: Xyz) => new Raycaster(new Vector3(...eye), new Vector3(...to).sub(new Vector3(...eye)).normalize())
const seen = (scene: MapScene, eye: Xyz, to: Xyz) => seenAt(scene, from(eye, to))?.selection
/** Almost straight down. */
const above = (scene: MapScene, x: number, z: number, y = 0) => seen(scene, [x, 40, z + 0.1], [x, y, z])
const near = (actual: number, expected: number, within: number) => assert.ok(Math.abs(actual - expected) <= within, `${actual} is not ${expected}`)

test('a ray to the crown of a tree finds the tree, not the ground behind it', () => {
  const behind = road('b', [[-20, -14], [20, -14]])
  const tree = { id: 't', asset: 'Tree_Pine', x: 0, z: 0, turn: 0, scale: 1, seed: 0 }
  const eye: Xyz = [0, 12, 20], crown: Xyz = [0, 5, 0]
  assert.deepEqual(seen(build(mapOf({ roads: [behind] })), eye, crown), { road: 'b' })
  const hit = seenAt(build(mapOf({ roads: [behind], objects: [tree] })), from(eye, crown))
  assert.deepEqual(hit?.selection, { item: 't' })
  assert.ok(hit.y > 3)
})

test('a ray to a piece and to the end of a wall finds the wall', () => {
  const scene = build(mapOf({ walls: [{ id: 'w', asset: 'Wall_Soil', x: 0, z: 0, turn: 0, pieces: ['Straight_A', 'Straight_B'] }] }))
  for (const x of [-2, 2, 6, 10]) assert.deepEqual(seen(scene, [x, 10, -10], [x, 0.8, 4]), { item: 'w' }, `at ${x}`)
  assert.equal(seen(scene, [30, 10, -10], [30, 0.8, 4]), undefined)
})

test('a ray to a raised road finds its place on the map', () => {
  const scene = build(mapOf({ roads: [road('a:1', [[-40, 0, 10], [40, 0, 10]])] }))
  const hit = seenAt(scene, from([3, 30, 40], [3, 10, 1]))
  assert.deepEqual(hit?.selection, { road: 'a:1' })
  near(hit.at[0], 3, 0.01)
  near(hit.at[1], 1, 0.01)
  near(hit.y, 10, 0.05)
})

test('the lower road under a bridge, from the side; the upper road from above', () => {
  const roads = [road('low', [[-200, 0], [200, 0]]), road('high', [[0, -200], [0, 200]])]
  assert.equal(bridgesOf(roads).bridges[0].road, 'high')
  // Partly under the deck, so it stays on the lower road
  const scene = build(mapOf({ roads, holes: [pothole('h', 5.2, 0)] }))
  const hit = seenAt(scene, from([30, 2, 1], [2, 0, 1]))
  assert.deepEqual(hit?.selection, { road: 'low' })
  near(hit.at[0], 2, 0.05)
  near(hit.y, 0, 0.01)
  assert.deepEqual(seen(scene, [30, 2, 0], [5, 0, 0]), { item: 'h' })
  assert.deepEqual(above(scene, 1, 1), { road: 'high' })
  // The hole is 6 m behind the deck: too far to win
  assert.deepEqual(above(scene, 5, 0), { road: 'high' })
})

test('of two flat roads the last one in the map', () => {
  const a = road('a', [[-20, 0], [20, 0]], { surface: 'dirt' })
  const b = road('b', [[0, -20], [0, 20]], { surface: 'sand' })
  assert.deepEqual(above(build(mapOf({ roads: [a, b] })), 1, 1), { road: 'b' })
  assert.deepEqual(above(build(mapOf({ roads: [b, a] })), 1, 1), { road: 'a' })
})

test('of two raised roads at one height the last one too', () => {
  const a = road('a', [[-20, 0, 4], [20, 0, 4]], { surface: 'dirt' })
  const b = road('b', [[0, -20, 4], [0, 20, 4]], { surface: 'sand' })
  const scene = build(mapOf({ roads: [a, b] }))
  assert.deepEqual(above(scene, 1, 1, 4), { road: 'b' })
  scene.update(mapOf({ roads: [b, a] }), [])
  assert.deepEqual(above(scene, 1, 1, 4), { road: 'a' })
})

test('a hole wins against the road it lies on, on the ground and on a deck; a rock on the road wins against the road', () => {
  const flat = build(mapOf({ roads: [road('a', [[-40, 0], [40, 0]])], holes: [pothole('h:1', 0, 0)], objects: [rock('o', 10, 0)] }))
  assert.deepEqual(above(flat, 0, 0), { item: 'h:1' })
  assert.deepEqual(above(flat, 10, 0, 0.5), { item: 'o' })
  assert.deepEqual(above(flat, 5, 0), { road: 'a' })

  const deck = build(mapOf({ roads: [road('a', [[-40, 0, 8], [40, 0, 8]])], holes: [pothole('h', 0, 0)] }))
  assert.deepEqual(above(deck, 0, 0, 8), { item: 'h' })

  // In a steep hollow the straight parts of the road lie above the hole
  const hollow = build(mapOf({ roads: [road('a', [[-20, 0, 20], [0, 0, 0], [20, 0, 20]])], holes: [pothole('h', -0.5, 0)] }))
  const down = from([-0.5, 40, 0], [-0.5, 0, 0])
  hollow.scene.updateMatrixWorld()
  const distanceTo = (name: string) => {
    const mesh = hollow.scene.getObjectByName(name)
    assert.ok(mesh)
    return down.intersectObject(mesh)[0].distance
  }
  assert.ok(distanceTo('road:a:raised') < distanceTo('hole:h'), 'the road must be nearer, or this case shows nothing')
  assert.deepEqual(seenAt(hollow, down)?.selection, { item: 'h' })
})

test('a raised road that covers a hole wins against it', () => {
  const low = road('low', [[-40, 0], [40, 0]])
  const covered = (height: number) => build(mapOf({ roads: [low, road('top', [[0.5, -20, height], [0.5, 20, height]], { width: 1, surface: 'dirt' })], holes: [pothole('h', 0, 0)] }))
  const scene = covered(0.3)
  assert.deepEqual(above(scene, 0.2, 0, 0.3), { road: 'top' })
  // The part of the hole that is not covered
  assert.deepEqual(above(scene, -0.2, 0), { item: 'h' })
  // The smallest height step of a road
  assert.deepEqual(above(covered(0.1), 0.2, 0, 0.1), { road: 'top' })
})

test('the red box of a hole with an unknown name is that hole', () => {
  const scene = build(mapOf({ holes: [{ id: 'h', asset: 'Hole_Nothing', x: 5, z: 5, turn: 0 }] }))
  assert.deepEqual(above(scene, 5, 5, 1), { item: 'h' })
})

test('grass, ground and sky are nothing', () => {
  const scene = build(mapOf({ grass: [{ asset: 'Grass_Field_High_A', plates: [[0, 0, 0]] }, { asset: 'Grass_Nothing', plates: [[5, 5, 0]] }] }))
  assert.equal(above(scene, 2, 2), undefined)
  assert.equal(above(scene, 22, 22, 0.5), undefined)
  assert.equal(above(scene, -30, -30), undefined)
  assert.equal(seen(scene, [0, 10, 0], [0, 20, -10]), undefined)
})

test('after an update the ray finds the thing at its new place and not at the old one', () => {
  const gate = { id: 'g:1', x: 0, z: 20, height: 0, turn: 0, width: 8 }
  const before = mapOf({ roads: [road('r', [[-40, 0], [40, 0]])], holes: [pothole('h', -10, 0)], objects: [rock('o', 10, 0)], gates: [gate] })
  const after = mapOf({ roads: [road('r', [[-40, -30], [40, -30]])], holes: [pothole('h', -30, -30)], objects: [rock('o', 10, 30)], gates: [{ ...gate, z: 40 }] })
  const scene = build(before)
  const post = (z: number) => seen(scene, [10, 2.5, z], [0, 2.5, z])
  const look = (dz: number, x: number, holeX: number, holeZ: number, roadZ: number) => [post(24 + dz), above(scene, x, dz ? 30 : 0, 0.5), above(scene, holeX, holeZ), above(scene, 0, roadZ)]
  const all = [{ item: 'g:1' }, { item: 'o' }, { item: 'h' }, { road: 'r' }]
  const none = [undefined, undefined, undefined, undefined]
  assert.deepEqual(look(0, 10, -10, 0, 0), all)
  scene.update(after, bridgesOf(after.roads).bridges)
  assert.deepEqual(look(20, 10, -30, -30, -30), all)
  assert.deepEqual(look(0, 10, -10, 0, 0), none)
})

test('onLevel', () => {
  const ray = (eye: Xyz, direction: Xyz) => new Ray(new Vector3(...eye), new Vector3(...direction).normalize())
  const at = (y: number, eye: Xyz = [0, 10, 0], direction: Xyz = [1, -1, 0]) => onLevel(ray(eye, direction), y)?.map((value) => Math.round(value * 1000) / 1000)
  assert.deepEqual(at(0), [10, 0])
  assert.deepEqual(at(5), [5, 0])
  assert.equal(at(20), undefined)
  assert.equal(at(0, [0, 10, 0], [1, 1, 0]), undefined)
  assert.equal(at(0, [0, 10, 0], [1, -0.01, 0]), undefined)
  assert.ok(at(0, [0, 10, 0], [1, -0.03, 0]))
  assert.deepEqual(at(0, [1985, 10, 0]), [1995, 0])
  assert.equal(at(0, [1995, 10, 0]), undefined)
  assert.equal(at(0, [0, 10, -1995], [0, -1, -1]), undefined)
})

test('heightOn', () => {
  const height = (to: Xyz) => heightOn(from([0, 10, 20], to).ray, [0, 0])
  near(height([0, 7, 0]) ?? NaN, 7, 1e-9)
  near(height([3, 7, 0]) ?? NaN, 7, 0.2)
  assert.equal(height([0, 0, 20]), undefined)
  // The line is behind the camera
  assert.equal(height([0, 7, 40]), undefined)
})
