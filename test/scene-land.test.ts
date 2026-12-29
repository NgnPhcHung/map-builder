import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import { AlwaysDepth, BatchedMesh, Matrix4, Mesh, ShaderLib, ShaderMaterial, Vector3 } from 'three'
import type { BufferAttribute, Material, Object3D, Scene } from 'three'
import { bridgesOf } from '../src/bridges.ts'
import { groundOf, LAND_STEP } from '../src/ground.ts'
import type { LandCorner, MapFile, Road } from '../src/map-file.ts'
import { loadModels } from '../src/models.ts'
import type { ModelFile } from '../src/models.ts'
import { distanceToRoad, lineOf } from '../src/curve.ts'
import type { Point } from '../src/curve.ts'
import { buildScene } from '../src/scene.ts'
import { landOf } from '../src/scene-land.ts'
import { areaOf, distanceToShape } from '../src/walls.ts'

const read = async (file: ModelFile) => new Uint8Array(await readFile(new URL('../public/models/' + file, import.meta.url))).buffer
const models = await loadModels(read)

const mapOf = (patch: Partial<MapFile> = {}): MapFile => ({ version: 1, id: 'test', gates: [], roads: [], objects: [], walls: [], holes: [], ...patch })
// Where the fixed garage stood before the map had its own
const TODAY = { id: 'garage', x: 8, z: 21.5, turn: 0 }
const road = (id: string, points: Road['points'], patch: Partial<Road> = {}): Road => ({ id, surface: 'asphalt', width: 10.6, points, ...patch })
const build = (map: MapFile) => buildScene(map, bridgesOf(map).bridges, models)
const near = (actual: number, expected: number, within = 1e-4) => assert.ok(Math.abs(actual - expected) < within, `${actual} is not ${expected}`)

/** Painted corners from column and row `from` to `to`, both with them. */
const painted = ([left, top]: [number, number], [right, bottom]: [number, number], height: (column: number, row: number) => number): LandCorner[] =>
  Array.from({ length: (right - left + 1) * (bottom - top + 1) }, (_, k): LandCorner => {
    const column = left + Math.floor(k / (bottom - top + 1)), row = top + (k % (bottom - top + 1))
    return [column, row, Math.round(height(column, row) * 10) / 10]
  }).filter(([, , h]) => h !== 0)

// 0.5 m up for each corner to the east, from x = 40 to 120: 12.5 %
const slope = painted([10, -5], [30, 15], (column) => (column - 10) / 2)
const hill: LandCorner[] = [[50, 50, 3], [51, 50, 2], [50, 51, -1], [70, 50, 0.5]]

function meshOf(scene: Scene, name: string): Mesh {
  const found = scene.getObjectByName(name)
  if (!(found instanceof Mesh)) throw new Error(`no mesh ${name}`)
  return found
}

const materialOf = (scene: Scene, name: string): Material => [meshOf(scene, name).material].flat()[0]

/** The triangles of the hills that have an area: an empty square is one place. */
function hillsOf(scene: Scene): Vector3[][] {
  const { geometry } = meshOf(scene, 'hills')
  const position = geometry.getAttribute('position')
  const count = Math.min(position.count, geometry.drawRange.count)
  const corners = Array.from({ length: count }, (_, i) => new Vector3().fromBufferAttribute(position, i))
  return Array.from({ length: count / 3 }, (_, i) => corners.slice(3 * i, 3 * i + 3)).filter(([a, b]) => !a.equals(b))
}

const squaresOf = (triangles: Vector3[][]) =>
  [...new Set(triangles.map((corners) => `${Math.round(Math.min(...corners.map((c) => c.x)) / LAND_STEP)} ${Math.round(Math.min(...corners.map((c) => c.z)) / LAND_STEP)}`))].sort()

/** The squares with a corner that is not at 0. */
function hillSquares(map: MapFile): string[] {
  const squares = new Set<string>()
  for (const [column, row] of groundOf(map).corners()) {
    for (const [c, r] of [[0, 0], [1, 0], [0, 1], [1, 1]]) squares.add(`${column - c} ${row - r}`)
  }
  return [...squares].sort()
}

/** Where all things stand, in the order of their instances. */
function thingsAt(scene: Object3D): Vector3[] {
  const things = scene.getObjectByName('things')
  if (!(things instanceof BatchedMesh)) return []
  const matrix = new Matrix4()
  return Array.from({ length: things.instanceCount }, (_, i) => {
    things.getMatrixAt(i, matrix)
    return new Vector3().setFromMatrixPosition(matrix)
  })
}

const sortedThings = (scene: Object3D) => thingsAt(scene).map((at) => at.toArray().map((v) => v.toFixed(3)).join()).sort()
const sortedHills = (scene: Scene) => (scene.getObjectByName('hills') ? hillsOf(scene).map((triangle) => triangle.flatMap((c) => c.toArray()).map((v) => v.toFixed(3)).join()).sort() : [])

test('a map without land has only the flat board', () => {
  const map = mapOf({ roads: [road('r', [[0, 0], [100, 0]])], objects: [{ id: 'o', asset: 'Rock_Single_A', x: 40, z: 14, turn: 0, scale: 1, seed: 0 }] })
  const { scene, update } = build(map)
  for (const name of ['hills', 'contours', 'hills-depth']) assert.equal(scene.getObjectByName(name), undefined, name)
  update({ ...map, land: hill }, [])
  update(map, [])
  for (const name of ['hills', 'contours', 'hills-depth']) assert.equal(scene.getObjectByName(name), undefined, name)
})

test('the hills are the squares with a corner away from 0, at the heights of the ground', () => {
  const map = mapOf({ land: hill })
  const { scene } = build(map)
  const ground = groundOf(map)
  const triangles = hillsOf(scene)
  assert.deepEqual(squaresOf(triangles), hillSquares(map))
  assert.equal(triangles.length, 2 * hillSquares(map).length)
  for (const corner of triangles.flat()) near(corner.y, ground.cornerAt(corner.x / LAND_STEP, corner.z / LAND_STEP))
  // Both sides of each triangle go the way the game cuts a square: from its corner at the least x and z to the one at the most
  for (const corners of triangles) {
    const xs = corners.map((c) => c.x), zs = corners.map((c) => c.z)
    for (const [x, z] of [[Math.min(...xs), Math.min(...zs)], [Math.max(...xs), Math.max(...zs)]]) assert.ok(corners.some((c) => c.x === x && c.z === z))
  }
})

test('the hills lie on the whole board, and their contour lines over all that is painted', () => {
  const { scene, picture } = build(mapOf({
    garage: TODAY,
    land: hill,
    roads: [road('r', [[-100, -50], [100, -50]])],
    holes: [{ id: 'h', asset: 'Road_Pothole', x: 0, z: -50, turn: 0 }],
    grass: [{ asset: 'Grass_Field_High_A', plates: [[10, 10, 0]] }],
  }))
  const place = { x: 0, z: 0, scale: 1, turn: 0 }
  picture({ image: { width: 10, height: 10 }, place, first: place, opacity: 0.5, shown: true })
  const order = ['ground', 'hills', 'picture', 'grass-ground', 'House_Drive', 'contours', 'road:r:flat', 'hole:h', 'depth', 'hills-depth'].map((name) => meshOf(scene, name).renderOrder)
  assert.deepEqual(order, order.toSorted((a, b) => a - b))
  assert.ok(order.every((n) => n < 0))
})

test('the hills hide nothing: they only take the depth of the board away, so a pit is seen', () => {
  const { scene } = build(mapOf({ land: hill }))
  for (const name of ['hills', 'contours']) {
    const material = materialOf(scene, name)
    assert.deepEqual([material.transparent, material.depthTest, material.depthWrite], [false, false, false], name)
  }
  const clear = materialOf(scene, 'hills-depth')
  assert.ok(clear instanceof ShaderMaterial)
  assert.deepEqual([clear.colorWrite, clear.depthTest, clear.depthWrite, clear.depthFunc], [false, true, true, AlwaysDepth])
  assert.match(clear.vertexShader, /gl_Position\.z = gl_Position\.w/)
  // The hills and the board are one shader, so they meet without a step at 0
  const [hills, board] = [materialOf(scene, 'hills'), materialOf(scene, 'ground')]
  assert.ok(hills instanceof ShaderMaterial && board instanceof ShaderMaterial)
  for (const name of ['paper', 'dots', 'apart', 'pixel']) assert.equal(hills.uniforms[name], board.uniforms[name], name)
})

test('a painted corner near a side makes the board grow', () => {
  const { scene, update } = build(mapOf({ land: [[48_750, -48_750, -2]] }))
  const extent = () => {
    const position = meshOf(scene, 'ground').geometry.getAttribute('position')
    const at = Array.from({ length: position.count }, (_, i) => [position.getX(i), position.getZ(i)])
    return { maxX: Math.max(...at.map(([x]) => x)), minZ: Math.min(...at.map(([, z]) => z)) }
  }
  assert.deepEqual(extent(), { maxX: 400_000, minZ: -400_000 })
  update(mapOf(), [])
  assert.deepEqual(extent(), { maxX: 200_000, minZ: -200_000 })
})

test('objects, gates and unknown holes stand on the land', () => {
  const map = mapOf({
    land: slope,
    gates: [{ id: 'g', x: 100, z: 20, height: 0, turn: 0, width: 8 }],
    objects: [{ id: 'o', asset: 'Rock_Single_A', x: 81, z: 21, turn: 0, scale: 1, seed: 0 }],
    holes: [{ id: 'u', asset: 'Road_Nothing', x: 90, z: 10, turn: 0 }],
  })
  const { scene } = build(map)
  const ground = groundOf(map)
  near(meshOf(scene, 'hills').position.y, 0)
  for (const at of thingsAt(scene)) near(at.y, ground.landAt(at.x, at.z))
  assert.ok(thingsAt(scene).every((at) => at.y > 4))
  near(scene.getObjectByName('gate:g')?.position.y ?? NaN, ground.landAt(100, 20))
  assert.ok(ground.landAt(100, 20) > 6)
})

test('a wall piece stands at the lowest land under it', () => {
  const wall = { id: 'w', asset: 'Wall_Soil', x: 62, z: 30, turn: 0.4, pieces: ['Straight_A', 'Curve_Left'] }
  const map = mapOf({ land: slope, walls: [wall] })
  const ground = groundOf(map)
  const things = thingsAt(build(map).scene)
  // Every 20 cm of each footprint
  const lowest = areaOf(wall).shapes.map((shape) => {
    let low = Infinity
    for (let x = shape.minX; x <= shape.maxX; x += 0.2) {
      for (let z = shape.minZ; z <= shape.maxZ; z += 0.2) if (distanceToShape([x, z], shape) === 0) low = Math.min(low, ground.landAt(x, z))
    }
    return low
  })
  // The things are the pieces and then the two ends; the shapes are the start, the pieces and the finish
  for (const [thing, shape] of [1, 2, 0, 3].entries()) near(things[thing].y, lowest[shape], 0.15)
  assert.ok(lowest.every((low) => low > 1))
})

test('a change of the land moves what is on it, as a map that is built new', () => {
  const bare = mapOf({
    gates: [{ id: 'g', x: 100, z: 20, height: 0, turn: 0, width: 8 }],
    objects: [{ id: 'o', asset: 'Rock_Single_A', x: 81, z: 21, turn: 0, scale: 1, seed: 0 }, { id: 'far', asset: 'Rock_Single_A', x: 700, z: 21, turn: 0, scale: 1, seed: 0 }],
    walls: [{ id: 'w', asset: 'Wall_Soil', x: 62, z: 30, turn: 0.4, pieces: ['Straight_A'] }],
    roads: [road('r', [[0, -10], [140, -10]]), road('up', [[0, 40, 0], [70, 40, 3], [140, 40, 0]])],
    holes: [{ id: 'h', asset: 'Road_Pothole', x: 90, z: -10, turn: 0 }, { id: 'off', asset: 'Road_Pothole', x: 90, z: 55, turn: 0 }],
  })
  const raised = { ...bare, land: slope }
  const more = { ...bare, land: [...slope, [-40, 60, 2] satisfies LandCorner] }
  const { scene, update } = build(bare)
  for (const next of [raised, more, raised, bare, raised]) {
    update(next, [])
    const fresh = build(next).scene
    assert.deepEqual(sortedThings(scene), sortedThings(fresh))
    assert.deepEqual(sortedHills(scene), sortedHills(fresh))
    near(scene.getObjectByName('gate:g')?.position.y ?? NaN, fresh.getObjectByName('gate:g')?.position.y ?? NaN)
    for (const { x, y, z } of [...cornersOf(meshOf(scene, 'hole:h'))]) near(y, next.land ? groundOf(next).landAt(x, z) + 0.01 : 0, 0.2)
    assert.deepEqual(cornersOf(meshOf(scene, 'hole:off')), cornersOf(meshOf(fresh, 'hole:off')))
    assert.ok(edgesOfRoad(scene, 'up').length > 0)
    assert.deepEqual(edgesOfRoad(scene, 'up'), edgesOfRoad(fresh, 'up'))
  }
})

// Here the land changes beside a road and no triangle of the road does: it is below 0, and the land there is never below it
test('a road below the land beside it has the edge lines of a new scene after a change of the land', () => {
  // The narrow road takes the corners along one edge of the wide one
  const roads = [road('low', [[0, 100, -2], [60, 100, -2]], { width: 30, ownHeight: true }), road('narrow', [[0, 116], [60, 116]], { width: 1 })]
  const after = mapOf({ roads, land: painted([-2, 29], [17, 29], () => -1) })
  const { scene, update } = build(mapOf({ roads }))
  const before = edgesOfRoad(scene, 'low')
  update(after, [])
  assert.notDeepEqual(edgesOfRoad(scene, 'low'), before)
  assert.deepEqual(edgesOfRoad(scene, 'low'), edgesOfRoad(build(after).scene, 'low'))
})

test('a corner at the start of a tile also moves the squares of the tiles before it', () => {
  const land = painted([110, 10], [130, 30], () => 2)
  // Column 120 and row 16 are the first of their tile
  const next = mapOf({ land: land.map((corner): LandCorner => (corner[0] === 120 && corner[1] === 16 ? [120, 16, 3] : corner)) })
  const { scene, update } = build(mapOf({ land }))
  update(next, [])
  assert.deepEqual(sortedHills(scene), sortedHills(build(next).scene))
})

const cornersOf = (mesh: Mesh) => Array.from({ length: mesh.geometry.getAttribute('position').count }, (_, i) => new Vector3().fromBufferAttribute(mesh.geometry.getAttribute('position'), i))

test('one step of a stroke writes only the part of the hills around it', () => {
  const land = painted([100, 0], [199, 99], () => 2)
  const { scene, update } = build(mapOf({ land }))
  const attribute = () => meshOf(scene, 'hills').geometry.getAttribute('position') as BufferAttribute
  const before = attribute()
  before.clearUpdateRanges()
  update(mapOf({ land: land.map((corner): LandCorner => (corner[0] === 120 && corner[1] === 20 ? [120, 20, 2.5] : corner)) }), [])
  assert.equal(attribute(), before)
  const written = before.updateRanges.reduce((sum, { count }) => sum + count, 0)
  assert.ok(written > 0 && written < before.array.length / 10, `${written} of ${before.array.length}`)
})

test('the hill mesh gets small again when most of the land goes, not when a little goes', () => {
  // 625 tiles and more
  const land = painted([0, 0], [199, 199], () => 1)
  const { scene, update } = build(mapOf({ land }))
  const attribute = () => meshOf(scene, 'hills').geometry.getAttribute('position')
  const large = attribute()
  assert.ok(large.count >= 625 * 384)
  update(mapOf({ land: land.filter(([column]) => column >= 40) }), [])
  // Not assert.equal: its message would compare millions of numbers
  assert.ok(attribute() === large)
  const little = mapOf({ land: hill })
  update(little, [])
  assert.ok(attribute().count < 16 * 384, `${attribute().count}`)
  assert.deepEqual(sortedHills(scene), sortedHills(build(little).scene))
  update(mapOf({ land }), [])
  assert.deepEqual(sortedHills(scene), sortedHills(build(mapOf({ land })).scene))
})

// Seen from above, a slope that is lit another way looks like another surface
test('a road is lit as a level one, at every slope', () => {
  const { scene } = build(mapOf({ roads: [road('level', [[0, 0], [100, 0]]), road('up', [[0, 40, 0], [50, 40, 9], [100, 40, 0]])] }))
  for (const name of ['road:level:flat', 'road:up:raised']) {
    const material = materialOf(scene, name)
    const shader = { fragmentShader: ShaderLib.lambert.fragmentShader }
    Reflect.apply(material.onBeforeCompile, material, [shader])
    assert.match(shader.fragmentShader, /#include <normal_fragment_begin>\s*normal = .*vec3\(0\.0, 1\.0, 0\.0\)/, name)
  }
})

/** The segments of the edge lines of a road, as pairs of places. */
function edgesOfRoad(scene: Scene, id: string): [Vector3, Vector3][] {
  const edges = scene.getObjectByName(`edges:${id}`)
  if (!(edges instanceof Mesh)) return []
  const start = edges.geometry.getAttribute('instanceStart'), end = edges.geometry.getAttribute('instanceEnd')
  return Array.from({ length: start.count }, (_, i) => [new Vector3().fromBufferAttribute(start, i), new Vector3().fromBufferAttribute(end, i)])
}

test('a road that follows the land has no edge lines, a lifted one has them', () => {
  const along = (id: string, z: number, height?: number) => road(id, height === undefined ? [[0, z], [140, z]] : [[0, z, 0], [70, z, height], [140, z, 0]])
  const { scene } = build(mapOf({ land: slope, roads: [along('follow', -10), along('own', 10, 0), along('lifted', 40, 3), { ...along('fixed', 60, 0), points: [[0, 60, 4], [140, 60, 4]], ownHeight: true }] }))
  for (const id of ['follow', 'own', 'fixed']) assert.equal(edgesOfRoad(scene, id).length, 0, id)
  assert.ok(edgesOfRoad(scene, 'lifted').length > 50)
})

test('an edge line does not cross another road at the same height', () => {
  const crossing = () => [road('a', [[-60, 0, 3], [60, 0, 3]]), road('b', [[0, -60, 3], [0, 60, 3]])]
  for (const map of [{ roads: crossing() }, { roads: crossing(), land: slope }]) {
    const { scene, update } = build(mapOf(map))
    for (const [id, other] of [['a', 'b'], ['b', 'a']]) {
      const line = lineOf(map.roads.find((one) => one.id === other)?.points ?? [])
      const inside = edgesOfRoad(scene, id).filter(([from, to]) => distanceToRoad([(from.x + to.x) / 2, (from.z + to.z) / 2] satisfies Point, line, 100) < 5.3 - 0.5)
      assert.ok(edgesOfRoad(scene, id).length > 50, id)
      assert.equal(inside.length, 0, id)
    }
    // The other road goes: the line is whole again
    update(mapOf({ ...map, roads: [map.roads[0]] }), [])
    assert.ok(edgesOfRoad(scene, 'a').some(([from, to]) => Math.abs((from.x + to.x) / 2) < 3))
  }
})

test('paint far from a raised road changes none of its edge lines', () => {
  const roads = [road('r', [[0, 0, 0], [60, 0, 0.15], [120, 0, 2]])]
  const linesOf = (land: LandCorner[]) => {
    const { scene } = build(mapOf({ roads, land }))
    const colour = meshOf(scene, 'edges:r').geometry.getAttribute('instanceColorStart')
    return { places: edgesOfRoad(scene, 'r'), colours: Array.from({ length: colour.count }, (_, i) => colour.getX(i)) }
  }
  const flat = linesOf([])
  assert.equal(flat.places.length, 240)
  assert.deepEqual(linesOf([[100, 100, 1]]), flat)
})

// The smoothed base of a road goes up a little before the land does: here beside the garage, where the land stays at 0
test('beside a hill a road draws no edge line where it is low and has no height of its own', () => {
  const map = mapOf({ garage: TODAY, land: painted([9, -5], [20, 15], () => 6), roads: [road('r', [[-150, 18, 0], [-130, 18, 2], [-110, 18, 0], [150, 18, 0]])] })
  const ground = groundOf(map)
  // 5 cm is the lift of a line and 20 cm makes a road raised
  const isHigh = ({ x, y, z }: Vector3) => y - ground.landAt(x, z) > 0.25
  const level = edgesOfRoad(build(map).scene, 'r').filter(([from]) => from.x > -100)
  assert.ok(level.length > 0)
  assert.ok(level.every(([from, to]) => isHigh(from) || isHigh(to)))
})

test('the board holds a garage that is far from all else', () => {
  const sides = (x: number) => landOf({ version: 1, id: 'test', gates: [], roads: [], objects: [], walls: [], holes: [], garage: { id: 'g', x, z: 0, turn: 0 } })
  assert.ok(sides(50_000).maxX > 50_007)
  // Near a side of the board, the side moves out
  assert.equal(sides(195_000).maxX, 400_000)
  assert.equal(sides(-195_000).minX, -400_000)
})
