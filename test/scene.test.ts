import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import { BatchedMesh, Box3, Color, InstancedMesh, LOD, Material, Matrix4, Mesh, MeshLambertMaterial, Object3D, Quaternion, Raycaster, ShaderLib, Vector3 } from 'three'
import type { BufferGeometry, Scene } from 'three'
import { bridgesOf } from '../src/bridges.ts'
import { lineOf } from '../src/curve.ts'
import type { Point } from '../src/curve.ts'
import type { Found } from '../src/items.ts'
import type { Grass, GrassSquare, MapFile, Road } from '../src/map-file.ts'
import { loadModels } from '../src/models.ts'
import type { ModelFile } from '../src/models.ts'
import { seenAt } from '../src/pick.ts'
import { plant } from '../src/plant.ts'
import { topAt } from '../src/road-shape.ts'
import { bladesOf, createGrass, cutsOf } from '../src/scene-grass.ts'
import { buildScene } from '../src/scene.ts'
import type { MapScene } from '../src/scene.ts'
import { placesOf } from '../src/walls.ts'

const read = async (file: ModelFile) => new Uint8Array(await readFile(new URL('../public/models/' + file, import.meta.url))).buffer
const models = await loadModels(read)

const mapOf = (patch: Partial<MapFile> = {}): MapFile => ({ version: 1, id: 'test', gates: [], roads: [], objects: [], walls: [], holes: [], ...patch })
const road = (id: string, points: Road['points'], patch: Partial<Road> = {}): Road => ({ id, surface: 'asphalt', width: 10.6, points, ...patch })
const build = (map: MapFile) => buildScene(map, bridgesOf(map.roads).bridges, models)
const near = (actual: number, expected: number, within = 1e-4) => assert.ok(Math.abs(actual - expected) < within, `${actual} is not ${expected}`)

function meshOf(scene: Scene, name: string): Mesh {
  const found = scene.getObjectByName(name)
  if (!(found instanceof Mesh)) throw new Error(`no mesh ${name}`)
  return found
}

function materialOf(mesh: Mesh): Material {
  const [material] = [mesh.material].flat()
  return material
}

function thingsOf(scene: Scene): BatchedMesh {
  const found = scene.getObjectByName('things')
  if (!(found instanceof BatchedMesh)) throw new Error('no things')
  return found
}

/** Where an instance stands: its place, the way its +X points and its size. */
function instanceOf(mesh: BatchedMesh | InstancedMesh, i: number) {
  const matrix = new Matrix4()
  mesh.getMatrixAt(i, matrix)
  const at = new Vector3(), turn = new Quaternion(), size = new Vector3()
  matrix.decompose(at, turn, size)
  return { at, ahead: new Vector3(1, 0, 0).applyQuaternion(turn), size }
}

const RED_BOX = new Box3(new Vector3(-0.5, 0, -0.5), new Vector3(0.5, 1, 0.5))

/** The box of the model that an instance shows. */
function boxAt(things: BatchedMesh, i: number): Box3 {
  const box = things.getBoundingBoxAt(things.getGeometryIdAt(i), new Box3())
  assert.ok(box)
  return box
}

function stands(things: BatchedMesh, i: number, x: number, z: number, turn: number, scale = 1) {
  const { at, ahead, size } = instanceOf(things, i)
  near(at.x, x)
  near(at.y, 0)
  near(at.z, z)
  near(ahead.x, Math.cos(turn))
  near(ahead.z, -Math.sin(turn))
  near(size.x, scale)
  near(size.y, scale)
}

const cornersOf = (mesh: Mesh) => Array.from({ length: mesh.geometry.getAttribute('position').count }, (_, i) => new Vector3().fromBufferAttribute(mesh.geometry.getAttribute('position'), i).applyMatrix4(mesh.matrixWorld))

test('each thing stands where the map has it', () => {
  const { scene } = build(mapOf({ objects: [{ id: 'a', asset: 'Rock_Single_A', x: 40, z: 14, turn: 1.57, scale: 1.1, seed: 0 }, { id: 'b', asset: 'Tree_Pine', x: -30, z: 60, turn: 0, scale: 0.8, seed: 7 }] }))
  const things = thingsOf(scene)
  assert.equal(things.instanceCount, 2)
  assert.equal(things.sortObjects, false)
  stands(things, 0, 40, 14, 1.57, 1.1)
  stands(things, 1, -30, 60, 0, 0.8)
})

test('a wall is its pieces and both ends, each with its own model', () => {
  const wall = { id: 'w', asset: 'Wall_Soil', x: 20, z: 30, turn: 0.5, pieces: ['Straight_A', 'Curve_Left', 'Curve_Right', 'Straight_B'] }
  const things = thingsOf(build(mapOf({ walls: [wall] })).scene)
  assert.equal(things.instanceCount, 6)
  const places = placesOf(wall)
  const parts = [['Straight_A', 0], ['Curve_Left', 1], ['Curve_Right', 2], ['Straight_B', 3], ['End_Start', 0], ['End_Finish', 4]] satisfies [string, number][]
  for (const [i, [name, at]] of parts.entries()) {
    stands(things, i, places[at].x, places[at].z, places[at].turn)
    const model = models.shapes.get(`Wall_Soil_${name}`)?.clone()
    assert.ok(model)
    model.computeBoundingBox()
    assert.deepEqual(boxAt(things, i), model.boundingBox, name)
    assert.ok(!boxAt(things, i).equals(RED_BOX), name)
  }
})

test('an unknown thing is a box of 1 m whatever its scale', () => {
  const lost = (id: string, scale: number) => ({ id, asset: 'Tree_Nothing', x: 0, z: 0, turn: 0, scale, seed: 0 })
  const things = thingsOf(build(mapOf({ objects: [lost('a', 100), lost('b', 0)] })).scene)
  for (const i of [0, 1]) {
    assert.ok(boxAt(things, i).equals(RED_BOX))
    assert.deepEqual(instanceOf(things, i).size.toArray(), [1, 1, 1])
  }
})

test('the same kind and seed is one shape, a seed above 58 is its rest', () => {
  const tree = (id: string, seed: number) => ({ id, asset: 'Tree_Pine', x: 0, z: 0, turn: 0, scale: 2, seed })
  const things = thingsOf(build(mapOf({ objects: [tree('a', 3), tree('b', 3), tree('c', 62)] })).scene)
  assert.equal(things.instanceCount, 3)
  assert.equal(new Set([0, 1, 2].map((i) => things.getGeometryIdAt(i))).size, 1)
  const shape = plant(models.kit, 'Tree_Pine', { seed: 3 })
  assert.equal(things.geometry.getAttribute('position').count, shape.getAttribute('position').count)
  assert.deepEqual(Object.keys(things.geometry.attributes).sort(), ['color', 'position'])
  assert.equal(new Set([0, 1].map((i) => thingsOf(build(mapOf({ objects: [tree('a', 3), tree('b', 4)] })).scene).getGeometryIdAt(i))).size, 2)
})

test('a seed that is a fraction or negative is the shape of its whole positive part', () => {
  const tree = (id: string, seed: number) => ({ id, asset: 'Tree_Pine', x: 0, z: 0, turn: 0, scale: 2, seed })
  const things = thingsOf(build(mapOf({ objects: [tree('a', 3), tree('b', 3.4), tree('c', 3.9), tree('d', -3)] })).scene)
  assert.equal(things.instanceCount, 4)
  assert.equal(new Set([0, 1, 2, 3].map((i) => things.getGeometryIdAt(i))).size, 1)
  const shape = plant(models.kit, 'Tree_Pine', { seed: 3 })
  assert.equal(things.geometry.getAttribute('position').count, shape.getAttribute('position').count)
})

test('the flat parts are painted in the order of the map', () => {
  const { scene } = build(mapOf({
    roads: [road('r1', [[-100, -50], [100, -50]]), road('r2', [[-100, -80], [100, -80]], { surface: 'dirt' })],
    holes: [{ id: 'h', asset: 'Road_Pothole', x: 0, z: -50, turn: 0 }],
    grass: [{ asset: 'Grass_Field_High_A', plates: [[10, 10, 0]] }],
  }))
  const flat = ['ground', 'grass-ground', 'House_Drive', 'road:r1:flat', 'road:r2:flat', 'hole:h', 'depth'].map((name) => meshOf(scene, name))
  const order = flat.map((mesh) => mesh.renderOrder)
  assert.deepEqual(order, [...order].sort((a, b) => a - b))
  assert.equal(new Set(order).size, order.length)
  assert.ok(order[order.length - 1] < 0)
  for (const mesh of flat.slice(0, -1)) {
    assert.equal(materialOf(mesh).depthWrite, false, mesh.name)
    assert.equal(materialOf(mesh).depthTest, false, mesh.name)
    assert.equal(materialOf(mesh).transparent, false, mesh.name)
  }
  assert.equal(materialOf(meshOf(scene, 'depth')).depthWrite, true)
  assert.equal(materialOf(meshOf(scene, 'depth')).colorWrite, false)
  assert.equal(scene.getObjectByName('road:r1:raised'), undefined)
  const house: Mesh[] = []
  meshOf(scene, 'House_Drive').parent?.traverse((object) => void (object instanceof Mesh && object.name !== 'House_Drive' && house.push(object)))
  assert.ok(house.length > 3)
  for (const mesh of house) {
    const drawn = models.home.getObjectByName(mesh.name)
    assert.ok(drawn instanceof Mesh)
    assert.equal(materialOf(mesh), materialOf(drawn), mesh.name)
    // The glass of the house writes no depth in the model itself
    if (!materialOf(mesh).transparent) assert.equal(materialOf(mesh).depthWrite, true, mesh.name)
    assert.equal(mesh.renderOrder, 0, mesh.name)
  }
})

test('a hole on a hill lies on the road', () => {
  const hill = road('r1', [[0, 0], [100, 0, 8], [200, 0]])
  const { scene } = build(mapOf({ roads: [hill], holes: [{ id: 'h', asset: 'Road_Pothole_Giant', x: 50, z: 2, turn: 0.4 }] }))
  const hole = meshOf(scene, 'hole:h')
  for (const { x, y, z } of cornersOf(hole)) {
    const above = y - topAt(hill, [], x)
    assert.ok(above > 0 && above < 0.03, `${above} above the road`)
    assert.ok(Math.abs(x - 50) < 1.4 && Math.abs(z - 2) < 1.4)
  }
  assert.equal(hole.renderOrder, 0)
  assert.equal(materialOf(hole).depthTest, true)
  assert.equal(materialOf(hole).polygonOffset, true)
})

test('a pothole on a crossing lies on the deck, and wins against every raised road', () => {
  const roads = [road('low', [[-200, 0], [200, 0]]), road('over', [[0, -200], [0, 200]]), road('hill', [[0, 300], [100, 300, 5], [200, 300]])]
  const { scene } = build(mapOf({ roads, holes: [{ id: 'h', asset: 'Road_Pothole', x: 0, z: 0, turn: 0 }] }))
  for (const { y } of cornersOf(meshOf(scene, 'hole:h'))) assert.ok(y > 6.2 && y < 6.23, `${y}`)
  const units = ['road:over:raised', 'road:hill:raised', 'hole:h'].map((name) => {
    const material = materialOf(meshOf(scene, name))
    assert.ok(material.polygonOffset && material.polygonOffsetFactor === -1, name)
    return material.polygonOffsetUnits
  })
  assert.deepEqual(units, [-1, -2, -3])
  assert.equal(meshOf(scene, 'road:over:raised').renderOrder, 0)
  assert.equal(materialOf(meshOf(scene, 'road:over:flat')).depthTest, false)
})

test('a hole just outside the feet of a hill is not under the raised road', () => {
  // The feet are at 100.6 m and 159.4 m, but the raised part of the road goes from 100 m to 160 m
  const hill = road('r1', [[0, 0], [100.6, 0], [130, 0, 8], [159.4, 0], [200, 0]])
  const hole = (id: string, x: number) => ({ id, asset: 'Road_Pothole', x, z: 0, turn: 0 })
  const { scene } = build(mapOf({ roads: [hill], holes: [hole('near-foot', 100), hole('far-foot', 160), hole('before', 97)] }))
  const { index, attributes } = meshOf(scene, 'road:r1:raised').geometry
  assert.ok(index)
  const raised = Array.from(index.array, (corner) => attributes.position.getX(corner))
  near(Math.min(...raised), 100)
  near(Math.max(...raised), 160)
  for (const name of ['hole:near-foot', 'hole:far-foot']) {
    const atFoot = meshOf(scene, name)
    assert.equal(atFoot.renderOrder, 0, name)
    assert.equal(materialOf(atFoot).depthTest, true)
    assert.equal(materialOf(atFoot).polygonOffset, true)
    for (const { y } of cornersOf(atFoot)) near(y, 0.01)
  }
  assert.ok(meshOf(scene, 'hole:before').renderOrder < meshOf(scene, 'depth').renderOrder)
})

test('a hole is turned as the map has it', () => {
  const { scene } = build(mapOf({ holes: [{ id: 'h', asset: 'Road_Pothole_Giant', x: 30, z: 40, turn: 0.4 }] }))
  const lid = models.shapes.get('Road_Pothole_Giant_Lid')
  assert.ok(lid)
  cornersOf(meshOf(scene, 'hole:h')).forEach((corner, i) => {
    const { x, z } = new Vector3().fromBufferAttribute(lid.getAttribute('position'), i).applyAxisAngle(new Vector3(0, 1, 0), 0.4)
    near(corner.x, 30 + x)
    near(corner.z, 40 + z)
  })
})

test('blades have no ground part and know their foot', () => {
  const plate = models.plates.get('Grass_Field_High_A')
  assert.ok(plate?.index)
  const blades = bladesOf(plate)
  assert.equal(bladesOf(plate), blades)
  assert.deepEqual(Object.keys(blades.attributes).sort(), ['color', 'foot', 'position'])
  assert.ok(blades.index)
  assert.equal(blades.index.count / 3, 2673 - 32)
  assert.equal(plate.index.count / 3, 2673)
  const foot = blades.getAttribute('foot')
  for (let i = 0; i < foot.count; i++) assert.ok(Math.abs(foot.getX(i)) < 2.4 && Math.abs(foot.getY(i)) < 2.4)
  const footAt = (geometry: BufferGeometry, corner: number) => `${geometry.getAttribute('foot').getX(corner)} ${geometry.getAttribute('foot').getY(corner)}`
  for (let i = 0; i < blades.index.count; i += 3) assert.equal(new Set([0, 1, 2].map((k) => footAt(blades, blades.index?.getX(i + k) ?? 0))).size, 1)
})

test('a loose seed head stands on the foot of its stem', () => {
  const plate = models.plates.get('Grass_Plate_Mix_B')
  assert.ok(plate)
  const blades = bladesOf(plate)
  assert.ok(blades.index)
  const lowest = new Map<string, number>()
  for (const corner of blades.index.array) {
    const key = `${blades.getAttribute('foot').getX(corner)} ${blades.getAttribute('foot').getY(corner)}`
    lowest.set(key, Math.min(lowest.get(key) ?? Infinity, blades.getAttribute('position').getY(corner)))
  }
  for (const [key, low] of lowest) assert.ok(low < 0.3, `nothing near the ground at ${key}: ${low}`)
})

test('blades on the road are cut', () => {
  const roads = [{ half: 5.3, line: lineOf([[-20, 0], [20, 0]]) }]
  const [first, second] = cutsOf([2, 2], roads)
  near(first[0], 0)
  near(Math.abs(first[1]), 1)
  near(first[2], 0)
  near(first[3], 5.7)
  assert.equal(second[3], 0)
  const outside: Point[] = [[2, 30], [30, 2]]
  for (const middle of outside) assert.deepEqual(cutsOf(middle, roads).map((cut) => cut[3]), [0, 0])
})

test('a cut is the line of its road, whichever way its points go', () => {
  // The road goes 50 m from (10, 30), 0.6 along X and 0.8 along Z: (22, 50) is 2.4 m beside its middle line
  const ends: Point[] = [[10, 30], [40, 70]]
  for (const points of [ends, ends.toReversed()]) {
    const [[nx, nz, offset, reach]] = cutsOf([22, 50], [{ half: 5.3, line: lineOf(points) }])
    near(Math.hypot(nx, nz), 1)
    near(Math.abs(nx * 22 + nz * 50 - offset), 2.4)
    // On the middle line, 15 m from (10, 30)
    near(Math.abs(nx * 19 + nz * 42 - offset), 0)
    near(reach, 5.7)
  }
})

test('the two nearest road edges cut a square', () => {
  const along = (z: number, half: number) => ({ half, line: lineOf([[-20, z], [20, z]]) })
  const reaches = cutsOf([0, 0], [along(8, 5.3), along(-4, 1.5), along(3, 2)]).map((cut) => cut[3])
  assert.deepEqual(reaches, [2.4, 1.9])
})

function grassOf(grass: readonly Grass[], roads: readonly Road[]): Object3D {
  const { root, update } = createGrass(models.plates)
  update(grass, roads)
  return root
}

test('grass squares are in pieces of 32 m with a near, a far and no shape', () => {
  const grass = grassOf([{ asset: 'Grass_Field_High_A', plates: [[0, 0, 1], [7, 7, 0], [-1, 0, 0]] }, { asset: 'Grass_Plate_Low_A', plates: [[0, 0, 0]] }], [road('r', [[-100, 2], [100, 2]])])
  grass.updateMatrixWorld(true)
  const pieces = grass.children.map((piece) => {
    if (!(piece instanceof LOD)) throw new Error('not a LOD')
    return { at: piece.position.toArray(), levels: piece.levels.map(({ distance }) => distance), shapes: piece.levels.map(({ object }) => object) }
  })
  assert.deepEqual(pieces.map(({ at, levels }) => ({ at, levels })), [
    { at: [16, 0, 16], levels: [0, 45, 200] },
    { at: [-16, 0, 16], levels: [0, 45, 200] },
    { at: [16, 0, 16], levels: [0, 200] },
  ])
  const [close, far, nothing] = pieces[0].shapes
  assert.equal(nothing.children.length, 0)
  assert.ok(!(nothing instanceof Mesh))
  assert.ok(close instanceof InstancedMesh && far instanceof InstancedMesh)
  assert.ok(far.geometry.getAttribute('position').count < close.geometry.getAttribute('position').count)
  for (const mesh of [close, far]) {
    assert.equal(mesh.count, 2)
    const { at, ahead } = instanceOf(mesh, 0)
    assert.deepEqual(at.add(new Vector3(16, 0, 16)).toArray(), [2, 0, 2])
    near(ahead.z, -1)
    assert.equal(mesh.geometry.getAttribute('cutA').getW(0), Math.fround(5.7))
    assert.equal(mesh.geometry.getAttribute('cutA').getW(1), 0)
    assert.equal(mesh.geometry.getAttribute('cutB').getW(0), 0)
  }
})

test('far away a mixed field is the low field', () => {
  const [piece] = grassOf([{ asset: 'Grass_Field_Mix_A', plates: [[0, 0, 0]] }], []).children
  assert.ok(piece instanceof LOD)
  const far = piece.levels[1].object
  assert.ok(far instanceof Mesh)
  assert.equal(far.geometry.getAttribute('position'), models.plates.get('Grass_Field_Low_Far')?.getAttribute('position'))
})

test('the ground of a grass square has its middle at 4 times column and row, plus 2', () => {
  const ground = meshOf(build(mapOf({ grass: [{ asset: 'Grass_Plate_Low_A', plates: [[10, -3, 0]] }] })).scene, 'grass-ground')
  assert.ok(ground instanceof InstancedMesh)
  assert.deepEqual(instanceOf(ground, 0).at.toArray(), [42, 0, -10])
})

test('a road that only clips the corner square of a piece cuts it', () => {
  const grass = grassOf([{ asset: 'Grass_Plate_Low_A', plates: [[0, 0, 0], [7, 7, 0]] }], [road('r', [[-1.5, -100], [-1.5, 100]], { width: 2 })])
  const mesh = grass.getObjectByProperty('isInstancedMesh', true)
  assert.ok(mesh instanceof InstancedMesh)
  assert.deepEqual([0, 1].map((i) => mesh.geometry.getAttribute('cutA').getW(i)), [Math.fround(1.4), 0])
})

test('the blade shader changes parts that the lambert shader has', () => {
  const { vertexShader, fragmentShader } = ShaderLib.lambert
  assert.ok(vertexShader.includes('#include <common>') && vertexShader.includes('#include <begin_vertex>'))
  assert.ok(fragmentShader.includes('#include <normal_fragment_begin>'))
  const grass = grassOf([{ asset: 'Grass_Plate_High_A', plates: [[0, 0, 0]] }], [])
  const mesh = grass.getObjectByProperty('isInstancedMesh', true)
  assert.ok(mesh instanceof Mesh)
  const material = materialOf(mesh)
  assert.ok(material instanceof MeshLambertMaterial && material.flatShading)
  const shader = { vertexShader, fragmentShader, uniforms: {} }
  Reflect.apply(material.onBeforeCompile, material, [shader])
  assert.match(shader.vertexShader, /attribute vec4 cutA;\nattribute vec4 cutB;\nattribute vec2 foot;/)
  assert.match(shader.vertexShader, /#include <begin_vertex>\n[^]*transformed = vec3\(foot\.x/)
  assert.match(shader.fragmentShader, /#include <normal_fragment_begin>\nnormal = normalize\(mix\(/)
})

test('the house only without gates, a frame for each gate', () => {
  const gates = [{ id: 'g1', x: 50, z: 20, height: 0, turn: 0, width: 10 }, { id: 'g2', x: -50, z: 0, height: 2, turn: Math.PI / 2, width: 8 }]
  const { scene } = build(mapOf({ gates }))
  assert.equal(scene.getObjectByName('home'), undefined)
  scene.updateMatrixWorld(true)
  const boxOf = (name: string) => {
    const frame = scene.getObjectByName(name)
    assert.ok(frame)
    const { min, max } = new Box3().setFromObject(frame)
    return [...min.toArray(), ...max.toArray()]
  }
  boxOf('gate:g1').forEach((value, i) => near(value, [49.85, 0, 14.85, 50.15, 5, 25.15][i]))
  boxOf('gate:g2').forEach((value, i) => near(value, [-54.15, 2, -0.15, -45.85, 7, 0.15][i]))
})

test('an empty map has a ground and a house', (t) => {
  const errors = t.mock.method(console, 'error')
  const { scene } = build(mapOf())
  assert.equal(errors.mock.callCount(), 0)
  for (const name of ['ground', 'depth', 'home', 'House_Drive']) assert.ok(scene.getObjectByName(name), name)
  for (const name of ['things', 'grass', 'grass-ground']) assert.equal(scene.getObjectByName(name), undefined, name)
  // The floor of the garage is 0.1 mm below 0 in the model: it has to stay above the invisible ground
  const home = scene.getObjectByName('home')
  assert.ok(home && home.position.y - 0.0001 > meshOf(scene, 'depth').position.y)
})

test('a second scene from the same models is right, the models are not changed', () => {
  const house = () => {
    const found = models.home.getObjectByName('House_Drive')
    if (!(found instanceof Mesh)) throw new Error('no drive')
    return found
  }
  const material = materialOf(house()), y = models.home.position.y
  build(mapOf()).dispose()
  const drive = meshOf(build(mapOf()).scene, 'House_Drive')
  assert.equal(materialOf(drive).depthWrite, false)
  assert.notEqual(materialOf(drive), material)
  assert.equal(material.depthWrite, true)
  assert.equal(material.depthTest, true)
  assert.equal(materialOf(house()), material)
  assert.equal(house().renderOrder, 0)
  assert.equal(models.home.position.y, y)
  assert.equal(models.home.parent, null)
})

test('a map with mistakes still opens', () => {
  const { scene } = build(mapOf({
    objects: [{ id: 'o', asset: 'Tree_Nothing', x: 10, z: 20, turn: 0, scale: 1, seed: 0 }],
    walls: [{ id: 'w', asset: 'Wall_Soil', x: 100, z: 100, turn: 0, pieces: ['Nothing'] }],
    holes: [{ id: 'h1', asset: 'Hole_Nothing', x: 30, z: 40, turn: 0 }, { id: 'h2', asset: 'Road_Pothole', x: -50, z: -60, turn: 0 }],
    roads: [road('none', []), road('one', [[0, 0]]), road('two', [[5, 5], [5, 5]]), road('thin', [[0, -100], [100, -100]], { width: -1 })],
    grass: [{ asset: 'Grass_Nothing', plates: [[20, 20, 0]] }],
  }))
  for (const id of ['none', 'one', 'two', 'thin']) for (const part of ['flat', 'raised']) assert.equal(scene.getObjectByName(`road:${id}:${part}`), undefined)
  const things = thingsOf(scene)
  const boxes = Array.from({ length: things.instanceCount }, (_, i) => i).flatMap((i) => {
    const { x, z } = instanceOf(things, i).at
    return boxAt(things, i).equals(RED_BOX) ? [`${x} ${z}`] : []
  })
  assert.deepEqual(boxes.sort(), ['10 20', '100 100', '30 40', '82 82'])
  const beside = meshOf(scene, 'hole:h2')
  scene.updateMatrixWorld(true)
  for (const { y } of cornersOf(beside)) assert.ok(y >= 0 && y < 0.02)
  assert.ok(beside.renderOrder < meshOf(scene, 'depth').renderOrder)
})

test('dispose frees everything', () => {
  const full = mapOf({
    roads: [road('flat', [[-100, -50], [100, -50]]), road('hill', [[0, 300], [100, 300, 5], [200, 300]])],
    objects: [{ id: 'o', asset: 'Tree_Pine', x: 10, z: 20, turn: 0, scale: 1, seed: 1 }],
    holes: [{ id: 'h1', asset: 'Road_Pothole', x: 0, z: -50, turn: 0 }, { id: 'h2', asset: 'Road_Pothole', x: 100, z: 300, turn: 0 }],
    grass: [{ asset: 'Grass_Field_High_A', plates: [[10, 10, 0], [30, 10, 0]] }],
  })
  for (const map of [full, { ...full, gates: [{ id: 'g', x: 50, z: 20, height: 0, turn: 0, width: 10 }] }]) {
    const { scene, update, dispose } = build(map)
    // After changes: more things than there was room for, then nothing, then the first map again
    for (const other of [base, mapOf(), map]) update(other, bridgesOf(other.roads).bridges)
    const freed: number[] = []
    const watch = (listen: (on: () => void) => void) => {
      const i = freed.push(0) - 1
      listen(() => freed[i]++)
    }
    const geometries = new Set<BufferGeometry>(), materials = new Set<Material>(), meshes = new Set<Object3D>()
    scene.traverse((object) => {
      if (object instanceof BatchedMesh || object instanceof InstancedMesh) meshes.add(object)
      if (!(object instanceof Mesh)) return
      geometries.add(object.geometry)
      for (const material of [object.material].flat()) materials.add(material)
    })
    for (const geometry of geometries) watch((on) => geometry.addEventListener('dispose', on))
    for (const material of materials) watch((on) => material.addEventListener('dispose', on))
    for (const mesh of meshes) watch((on) => mesh.addEventListener('dispose', on))
    assert.ok(meshes.size >= 5 && freed.length > 20)
    dispose()
    assert.deepEqual(freed, freed.map(() => 1))
  }
})

// -- Changes in parts --

const round = (values: ArrayLike<number>) => Array.from(values, (value) => Math.round(value * 1000) / 1000).join(',')

/** The corners of the triangles in their order: where each is and its colour. */
function shapeOf(geometry: BufferGeometry, from = 0, count = geometry.index?.count ?? geometry.getAttribute('position').count): string {
  const corners = Array.from({ length: count }, (_, i) => geometry.index?.getX(from + i) ?? from + i)
  return ['position', 'color']
    .filter((name) => geometry.hasAttribute(name))
    .map((name) => {
      const attribute = geometry.getAttribute(name)
      return createHash('sha1').update(round(corners.flatMap((i) => [attribute.getX(i), attribute.getY(i), attribute.getZ(i)]))).digest('hex').slice(0, 12)
    })
    .join(' ')
}

const lookOf = (material: Material) => `${material.polygonOffset ? material.polygonOffsetUnits : '-'} ${'color' in material && material.color instanceof Color ? material.color.getHexString() : '-'}`

function instancesOf(mesh: InstancedMesh): string {
  const matrix = new Matrix4()
  const cuts = ['cutA', 'cutB'].filter((name) => mesh.geometry.hasAttribute(name)).map((name) => mesh.geometry.getAttribute(name))
  return Array.from({ length: mesh.count }, (_, i) => {
    mesh.getMatrixAt(i, matrix)
    return `${round(matrix.premultiply(mesh.matrixWorld).elements)} ${round(cuts.flatMap((cut) => [cut.getX(i), cut.getY(i), cut.getZ(i), cut.getW(i)]))}`
  }).sort().join(';')
}

/** A line for each thing in the batch: its shape, its place and the id behind it. */
function batchedOf(batch: BatchedMesh, thingAt?: MapScene['thingAt']): string[] {
  const shapes = new Map<number, string>()
  const matrix = new Matrix4()
  const lines: string[] = []
  for (let i = 0; i < batch.maxInstanceCount; i++) {
    let id: number
    try {
      id = batch.getGeometryIdAt(i)
    } catch {
      continue // a number without a thing
    }
    let shape = shapes.get(id)
    if (!shape) {
      const range = batch.getGeometryRangeAt(id)
      assert.ok(range)
      shapes.set(id, (shape = shapeOf(batch.geometry, range.indexStart, range.indexCount)))
    }
    batch.getMatrixAt(i, matrix)
    lines.push(`thing ${shape} ${round(matrix.elements)} ${thingAt?.(i)}`)
  }
  assert.equal(lines.length, batch.instanceCount)
  return lines
}

/** A sorted line for each part that is seen, so that two scenes can be compared. */
function contentOf(scene: Scene, thingAt?: MapScene['thingAt']): string[] {
  scene.updateMatrixWorld(true)
  const lines: string[] = []
  scene.traverseVisible((object) => {
    if (object instanceof LOD) lines.push(`lod ${round(object.matrixWorld.elements)} ${object.levels.map(({ distance }) => distance)}`)
    if (object instanceof BatchedMesh) lines.push(...batchedOf(object, thingAt))
    else if (object instanceof Mesh) {
      const level = object.parent instanceof LOD ? object.parent.levels.find((found) => found.object === object)?.distance : ''
      const where = object instanceof InstancedMesh ? instancesOf(object) : round(object.matrixWorld.elements)
      lines.push(`${object.parent?.name}/${object.name} ${level} ${object.renderOrder} ${lookOf(materialOf(object))} ${shapeOf(object.geometry)} ${where}`)
    }
  })
  return lines.sort()
}

const seen = ({ scene, thingAt }: MapScene) => contentOf(scene, thingAt)

/** From one map to the other by update, and back: always equal to a scene built new. */
function same(before: MapFile, after: MapFile) {
  assert.notDeepEqual(seen(build(after)), seen(build(before)), 'the change is not seen')
  const kept = build(before)
  for (const map of [after, before]) {
    kept.update(map, bridgesOf(map.roads).bridges)
    assert.deepEqual(seen(kept), seen(build(map)))
  }
}

const rock = (id: string, x: number, z: number) => ({ id, asset: 'Rock_Single_A', x, z, turn: 0, scale: 1, seed: 0 })
const pine = (id: string, x: number, z: number, seed: number) => ({ id, asset: 'Tree_Pine', x, z, turn: 0, scale: 1, seed })
const gate = (id: string, x: number) => ({ id, x, z: -80, height: 0, turn: 0, width: 10 })

// 'low' and 'over' cross, 'hill' has heights. The grass lies beside 'low', from x 0 to 80 and z 4 to 16
const roads = {
  low: road('low', [[-200, 0], [200, 0]]),
  over: road('over', [[0, -200], [0, 200]]),
  hill: road('hill', [[40, 100], [120, 100, 6], [200, 100]]),
}
const squares: GrassSquare[] = Array.from({ length: 60 }, (_, i) => [i % 20, 1 + Math.floor(i / 20), i % 4])
const grassLists = {
  high: { asset: 'Grass_Field_High_A', plates: squares.slice(0, 30) },
  low: { asset: 'Grass_Plate_Low_A', plates: squares.slice(30) },
}
const base = mapOf({
  roads: [roads.low, roads.over, roads.hill],
  objects: [rock('a', 10, -20), rock('b', 20, -30), pine('c', 30, -40, 1), pine('d', 40, -50, 7)],
  walls: [
    { id: 'w', asset: 'Wall_Soil', x: 20, z: 40, turn: 0.5, pieces: ['Straight_A', 'Curve_Left'] },
    { id: 'v', asset: 'Wall_Soil', x: -60, z: 60, turn: 0, pieces: ['Straight_B'] },
  ],
  holes: [
    { id: 'cross', asset: 'Road_Pothole', x: 0, z: 0, turn: 0 },
    { id: 'flat', asset: 'Road_Pothole', x: -60, z: 0, turn: 0 },
    { id: 'up', asset: 'Road_Pothole_Giant', x: 120, z: 100, turn: 0.3 },
  ],
  gates: [gate('g', -100), gate('f', 100)],
  grass: [grassLists.high, grassLists.low],
})

test('an object that moved, turned, came or went', () => {
  const [a, b, c, d] = base.objects
  for (const objects of [[{ ...a, x: 15 }, b, c, d], [a, { ...b, turn: 1 }, c, d], [a, b, c, d, rock('e', 50, -20)], [a, c, d]]) same(base, { ...base, objects })
})

test('an object of another kind or seed', () => {
  const [a, b, c, d] = base.objects
  same(base, { ...base, objects: [{ ...a, asset: 'Tree_Pine' }, b, c, d] })
  same(base, { ...base, objects: [a, b, { ...c, seed: 9 }, d] })
})

test('a wall with one piece more, and a wall that went', () => {
  const [w, v] = base.walls
  same(base, { ...base, walls: [{ ...w, pieces: [...w.pieces, 'Straight_B'] }, v] })
  same(base, { ...base, walls: [v] })
})

test('a road point that moved, with its bridge, holes and grass', () => {
  same(base, { ...base, roads: [{ ...roads.low, points: [[-200, 0], [200, 5]] }, roads.over, roads.hill] })
  // The road leaves the holes and the grass
  same(base, { ...base, roads: [{ ...roads.low, points: [[-200, -30], [200, -30]] }, roads.over, roads.hill] })
})

test('while a thing is held the grass keeps the cut of the roads; after that the cut follows', () => {
  const moved = { ...base, roads: [road('low', [[-200, -30], [200, -30]]), roads.over, roads.hill] }
  const { bridges } = bridgesOf(moved.roads)
  const kept = build(base)
  const pieces = () => [...(kept.scene.getObjectByName('grass')?.children ?? [])]
  const cut = pieces()
  kept.update(moved, bridges, true)
  assert.equal(pieces().length, cut.length)
  assert.ok(pieces().every((piece, i) => piece === cut[i]))
  kept.update(moved, bridges)
  assert.deepEqual(seen(kept), seen(build(moved)))
  // A grass stroke holds too: its squares are seen at once
  const painted = { ...moved, grass: [grassLists.high] }
  kept.update(painted, bridges, true)
  assert.deepEqual(seen(kept), seen(build(painted)))
})

test('a road over the others instead of under', () => {
  same(base, { ...base, roads: [roads.over, roads.low, roads.hill] })
})

test('a road that went, and one that came', () => {
  same(base, { ...base, roads: [roads.low, roads.hill] })
  same(base, { ...base, roads: [roads.over, roads.hill] })
  same(base, { ...base, roads: [roads.low, roads.over, roads.hill, road('new', [[0, 10], [80, 10]])] })
})

test('a bridge that comes later', () => {
  const kept = build(base)
  const { bridges } = bridgesOf(base.roads)
  assert.ok(bridges.length)
  for (const found of [[], bridges]) {
    kept.update(base, found)
    assert.deepEqual(seen(kept), seen(buildScene(base, found, models)))
  }
})

test('a hole that moved from a flat road to a deck', () => {
  const [cross, flat, up] = base.holes
  same(base, { ...base, holes: [cross, { ...flat, x: 0.5, z: 1.5 }, up] })
  same(base, { ...base, holes: [cross, up] })
})

test('the second gate went; the last gate went: the house is back', () => {
  const [first, second] = base.gates
  same(base, { ...base, gates: [first] })
  same({ ...base, gates: [first] }, { ...base, gates: [] })
  same(base, { ...base, gates: [first, { ...second, turn: 1, width: 12 }] })
})

test('grass painted, erased, and of another kind', () => {
  const { high, low } = grassLists
  const { grass: _, ...bare } = base
  // Painted in a piece that is there and in a new one
  same(base, { ...base, grass: [{ ...high, plates: [...high.plates, [3, 5, 0], [40, 1, 0]] }, low] })
  same(base, { ...base, grass: [high, { ...low, plates: low.plates.slice(5) }] })
  same(base, { ...base, grass: [low] })
  same(base, bare)
  same(base, { ...base, grass: [{ asset: 'Grass_Plate_High_A', plates: high.plates }, low] })
  same(base, { ...base, grass: [{ asset: 'Grass_Nothing', plates: high.plates.slice(0, 3) }, { ...high, plates: high.plates.slice(3) }, low] })
})

test('another map: full to empty and back', () => {
  same(base, mapOf())
  same(mapOf(), base)
})

test('a map with mistakes that is changed', () => {
  const lost = { ...rock('o', 10, 20), asset: 'Tree_Nothing' }
  const wall = { id: 'w', asset: 'Wall_Soil', x: 100, z: 100, turn: 0, pieces: ['Nothing'] }
  const unknown = { id: 'h1', asset: 'Hole_Nothing', x: 30, z: 40, turn: 0 }
  const pothole = (id: string, x: number, z: number) => ({ id, asset: 'Road_Pothole', x, z, turn: 0 })
  const none = road('none', []), one = road('one', [[0, 0]]), two = road('two', [[5, 5], [5, 5]])
  const thin = road('thin', [[0, -100], [100, -100]], { width: -1 })
  const first = road('dup', [[-50, -150], [50, -150]]), second = road('dup', [[0, -200], [0, -120]])
  const nothing = { asset: 'Grass_Nothing', plates: [[20, 20, 0] satisfies GrassSquare] }
  // The same name in two lists, both in one piece
  const twice = [{ asset: 'Grass_Plate_Low_A', plates: [[0, 0, 0] satisfies GrassSquare] }, { asset: 'Grass_Plate_Low_A', plates: [[1, 0, 0] satisfies GrassSquare] }]
  const broken = mapOf({
    objects: [lost, rock('twin', 1, 1), rock('twin', 2, 2)],
    walls: [wall],
    holes: [unknown, pothole('h2', -50, -60), pothole('dup', -20, -150), pothole('dup', 20, -150)],
    roads: [none, one, two, thin, first, second],
    gates: [gate('g', -100), gate('g', 100)],
    grass: [nothing, ...twice],
  })
  const [, twin, other] = broken.objects
  same(broken, { ...broken, objects: [lost, twin, { ...other, x: 4 }] })
  same(broken, { ...broken, roads: [{ ...none, points: [[0, 30], [20, 30]] }, { ...one, points: [[0, 0], [30, 0]] }, two, { ...thin, width: 8 }, first, second] })
  same(broken, { ...broken, roads: [none, one, two, thin, { ...first, points: [[-50, -160], [50, -160]] }, second] })
  same(broken, { ...broken, holes: [{ ...unknown, x: 35 }, pothole('dup', -20, -150)], gates: [], walls: [], grass: [twice[1]] })
})

test('more things and shapes than there was room for', () => {
  const kinds = [...models.plants].slice(0, 4)
  const many = Array.from({ length: 600 }, (_, i) => ({ id: `p${i}`, asset: kinds[i % kinds.length], x: (i % 30) * 10, z: Math.floor(i / 30) * 10, turn: i, scale: 1, seed: i % 59 }))
  same(mapOf({ objects: many.slice(0, 1) }), mapOf({ objects: many }))
})

test('a change keeps the other parts and frees the old one', () => {
  const a = road('a', [[0, 0], [100, 0]]), b = road('b', [[0, 500], [100, 500]])
  const { scene, update } = build(mapOf({ roads: [a, b] }))
  const kept = meshOf(scene, 'road:a:flat').geometry, old = meshOf(scene, 'road:b:flat').geometry
  let freed = 0
  old.addEventListener('dispose', () => freed++)
  update(mapOf({ roads: [a, { ...b, points: [[0, 500], [100, 510]] }] }), [])
  assert.equal(meshOf(scene, 'road:a:flat').geometry, kept)
  assert.notEqual(meshOf(scene, 'road:b:flat').geometry, old)
  assert.equal(freed, 1)
})

test('what leaves the scene is freed, and nothing else', () => {
  const [cross, flat, up] = base.holes
  const [first, second] = base.gates
  const { scene, update } = build(base)
  const owned = () => {
    const found = new Map<object, (on: () => void) => void>()
    scene.traverse((object) => {
      if (!(object instanceof Mesh)) return
      const geometry: BufferGeometry = object.geometry
      found.set(geometry, (on) => geometry.addEventListener('dispose', on))
      const material = materialOf(object)
      found.set(material, (on) => material.addEventListener('dispose', on))
      if (object instanceof InstancedMesh) found.set(object, (on) => object.addEventListener('dispose', on))
    })
    return found
  }
  const before = owned(), freed = new Map<object, number>()
  for (const [part, listen] of before) listen(() => freed.set(part, (freed.get(part) ?? 0) + 1))
  update({
    ...base,
    roads: [roads.low, roads.over, { ...roads.hill, surface: 'dirt' }],
    holes: [cross, { ...flat, x: -50 }, up],
    gates: [first, { ...second, x: 90 }],
    grass: [{ ...grassLists.high, plates: grassLists.high.plates.slice(1) }, grassLists.low],
  }, bridgesOf(base.roads).bridges)
  const after = owned()
  for (const part of before.keys()) assert.equal(freed.get(part) ?? 0, after.has(part) ? 0 : 1)
  assert.ok(freed.size >= 8)
})

test('the grass far from a changed road is not made again', () => {
  const { root, update } = createGrass(models.plates)
  const plates: GrassSquare[] = [[0, 1, 0], [40, 1, 0]]
  const paint = (points: Road['points']) => update([{ asset: 'Grass_Plate_Low_A', plates: [...plates] }], [road('r', points)])
  paint([[-10, 2], [20, 2]])
  const [close, far] = root.children
  // A height does not move the cut
  paint([[-10, 2, 3], [20, 2]])
  assert.equal(root.children[0], close)
  assert.equal(root.children[1], far)
  paint([[-10, 3], [20, 3]])
  assert.equal(root.children.length, 2)
  assert.ok(root.children.includes(far))
  assert.ok(!root.children.includes(close))
})

test('an instance knows its thing', () => {
  const wall = { id: 'w', asset: 'Wall_Soil', x: 20, z: 30, turn: 0.5, pieces: ['Straight_A', 'Curve_Left'] }
  const map = mapOf({ objects: [rock('a', 1, 1)], walls: [wall], holes: [{ id: 'h', asset: 'Hole_Nothing', x: 0, z: 0, turn: 0 }] })
  const { thingAt, update } = build(map)
  assert.deepEqual([0, 1, 2, 3, 4, 5, 6].map((i) => thingAt(i)), ['a', 'w', 'w', 'w', 'w', 'h', undefined])
  update({ ...map, objects: [] }, [])
  assert.equal(thingAt(0), undefined)
  update({ ...map, objects: [rock('b', 2, 2)] }, [])
  assert.equal(thingAt(0), 'b')
})

// -- The thing at the mouse --

/** What the ghost shows now: the meshes of holes and gates, and the batch of objects and walls if it holds something. */
function ghostOf(scene: Scene): Mesh[] {
  const meshes: Mesh[] = []
  scene.updateMatrixWorld(true)
  scene.getObjectByName('ghost')?.traverse((object) => {
    if (object instanceof Mesh && !(object instanceof BatchedMesh && !object.instanceCount)) meshes.push(object)
  })
  return meshes
}

const ghosts = {
  tree: { kind: 'object', index: 0, value: { id: 'o', asset: 'Tree_Pine', x: 10, z: 20, turn: 1, scale: 1.2, seed: 3 } },
  wall: { kind: 'wall', index: 0, value: { id: 'w', asset: 'Wall_Soil', x: 20, z: 30, turn: 0.5, pieces: ['Straight_A'] } },
  hole: { kind: 'hole', index: 0, value: { id: 'h', asset: 'Road_Pothole', x: 0, z: 0, turn: 0 } },
  gate: { kind: 'gate', index: 0, value: { id: 'g', x: 30, z: 0, height: 0, turn: 0.3, width: 10 } },
} satisfies Record<string, Found>
const hill = road('hill', [[-50, 0, 4], [50, 0, 4]])

test('the thing at the mouse is half clear and stands where the placed one does', () => {
  const { scene, ghost } = build(mapOf({ roads: [hill] }))
  assert.deepEqual(ghostOf(scene), [])
  const clear = () => ghostOf(scene).flatMap((mesh) => [mesh.material].flat()).every(({ transparent, opacity }) => transparent && opacity === 0.5)

  ghost(ghosts.tree)
  const [tree] = ghostOf(scene)
  assert.ok(tree instanceof BatchedMesh)
  stands(tree, 0, 10, 20, 1, 1.2)
  const shape = plant(models.kit, 'Tree_Pine', { seed: 3 })
  shape.computeBoundingBox()
  assert.ok(shape.boundingBox && boxAt(tree, 0).equals(shape.boundingBox))
  assert.ok(clear())
  // It moves with the mouse: one thing, not one more each time
  ghost({ ...ghosts.tree, value: { ...ghosts.tree.value, id: 'next', x: 11 } })
  assert.equal(tree.instanceCount, 1)

  ghost(ghosts.wall)
  assert.equal(tree.instanceCount, 3)
  assert.ok(clear())

  for (const thing of [ghosts.hole, ghosts.gate]) {
    ghost(thing)
    const list = thing.kind === 'hole' ? { holes: [thing.value] } : { gates: [thing.value] }
    const placed = build(mapOf({ roads: [hill], ...list })).scene
    placed.updateMatrixWorld(true)
    const own = placed.getObjectByName(`${thing.kind}:${thing.value.id}`)
    const meshes: Mesh[] = []
    own?.traverse((object) => {
      if (object instanceof Mesh) meshes.push(object)
    })
    assert.ok(meshes.length)
    assert.deepEqual(ghostOf(scene).flatMap(cornersOf), meshes.flatMap(cornersOf))
    assert.ok(clear())
  }

  ghost(undefined)
  assert.deepEqual(ghostOf(scene), [])
  // The things of the map are as solid as before
  const solid = build(mapOf({ objects: [ghosts.tree.value] }))
  solid.ghost(ghosts.tree)
  assert.equal(materialOf(thingsOf(solid.scene)).transparent, false)
})

test('the thing at the mouse is not picked and is freed with the scene', () => {
  const built = build(mapOf({ roads: [hill] }))
  const down = (scene: typeof built, x: number, z: number) => seenAt(scene, new Raycaster(new Vector3(x, 100, z), new Vector3(0, -1, 0)))?.selection
  const freed = new Map<object, number>()
  const count = (part: object) => {
    freed.set(part, 0)
    return () => freed.set(part, (freed.get(part) ?? 0) + 1)
  }
  // The listeners go on when a part is first seen: the next thing frees the hole and the beam of the last one
  const show = (thing: Found) => {
    built.ghost(thing)
    for (const mesh of ghostOf(built.scene)) {
      const { geometry } = mesh, material = materialOf(mesh)
      if (!freed.has(geometry)) geometry.addEventListener('dispose', count(geometry))
      if (!freed.has(material)) material.addEventListener('dispose', count(material))
    }
  }
  for (const thing of Object.values(ghosts)) show(thing)
  show(ghosts.tree)
  assert.equal(down(built, 10, 20), undefined)
  show(ghosts.hole)
  assert.deepEqual(down(built, 0, 0), { road: 'hill' })
  show(ghosts.gate)
  // A ray down a post of the gate: it finds a placed gate, and goes through the ghost to the road
  const post = [30 - Math.sin(0.3) * 5, -Math.cos(0.3) * 5] as const
  assert.deepEqual(down(build(mapOf({ roads: [hill], gates: [ghosts.gate.value] })), ...post), { item: 'g' })
  assert.deepEqual(down(built, ...post), { road: 'hill' })

  built.dispose()
  assert.ok(freed.size)
  // The hole and the old beam were freed when the next one came, the rest is freed now: each part once
  for (const times of freed.values()) assert.equal(times, 1)
})
