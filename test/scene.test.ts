import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import { BatchedMesh, Box3, BufferAttribute, Color, CustomBlending, InstancedMesh, Material, Matrix4, Mesh, MeshBasicMaterial, MeshLambertMaterial, Object3D, OneFactor, OneMinusSrcAlphaFactor, Quaternion, Raycaster, ShaderMaterial, SrcAlphaFactor, SRGBColorSpace, Vector3 } from 'three'
import type { BufferGeometry, Scene } from 'three'
import { LineMaterial } from 'three/addons/lines/LineMaterial.js'
import { LineSegments2 } from 'three/addons/lines/LineSegments2.js'
import { bridgesOf } from '../src/bridges.ts'
import { FLAT } from '../src/ground.ts'
import type { Found } from '../src/items.ts'
import type { GrassSquare, LandCorner, MapFile, Road } from '../src/map-file.ts'
import { LIMITS } from '../src/map-file.ts'
import { loadModels } from '../src/models.ts'
import type { ModelFile } from '../src/models.ts'
import { seenAt } from '../src/pick.ts'
import type { Loaded } from '../src/picture-store.ts'
import { toWorld } from '../src/picture.ts'
import type { Place, Size } from '../src/picture.ts'
import { plant } from '../src/plant.ts'
import { topAt } from '../src/road-shape.ts'
import { buildScene } from '../src/scene.ts'
import { landOf } from '../src/scene-land.ts'
import type { MapScene } from '../src/scene.ts'
import { placesOf, toWorld as fromOwn } from '../src/walls.ts'

const read = async (file: ModelFile) => new Uint8Array(await readFile(new URL('../public/models/' + file, import.meta.url))).buffer
const models = await loadModels(read)

const mapOf = (patch: Partial<MapFile> = {}): MapFile => ({ version: 1, id: 'test', gates: [], roads: [], objects: [], walls: [], holes: [], ...patch })
const road = (id: string, points: Road['points'], patch: Partial<Road> = {}): Road => ({ id, surface: 'asphalt', width: 10.6, points, ...patch })
const TODAY = { id: 'garage', x: 8, z: 21.5, turn: 0 }
const build = (map: MapFile) => buildScene(map, bridgesOf(map).bridges, models)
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
    garage: TODAY,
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
    const above = y - topAt(hill, [], x, FLAT)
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

test('the ground of a grass square has its middle at 4 times column and row, plus 2', () => {
  const ground = meshOf(build(mapOf({ grass: [{ asset: 'Grass_Plate_Low_A', plates: [[10, -3, 0]] }] })).scene, 'grass-ground')
  assert.ok(ground instanceof InstancedMesh)
  assert.deepEqual(instanceOf(ground, 0).at.toArray(), [42, 0, -10])
})

test('painted grass is one flat colour for each kind, with no light on it', () => {
  const kinds: [string, string][] = [
    ['Grass_Field_High_A', '8fc05a'], ['Grass_Plate_High_A', '8fc05a'], ['Grass_Field_Mix_A', 'a9cf72'], ['Grass_Plate_Mix_A', 'a9cf72'],
    ['Grass_Field_Low_A', 'c3dd92'], ['Grass_Plate_Low_A', 'c3dd92'], ['Grass_Nothing', 'c3dd92'],
  ]
  const { scene } = build(mapOf({ grass: kinds.map(([asset], i) => ({ asset, plates: [[i, 0, 0]] })) }))
  const ground = meshOf(scene, 'grass-ground')
  assert.ok(ground instanceof InstancedMesh)
  const material = materialOf(ground)
  // White, so that the colour of each square is the colour on the screen
  assert.ok(material instanceof MeshBasicMaterial && material.color.getHexString() === 'ffffff')
  const colour = new Color()
  assert.deepEqual(kinds.map((_, i) => (ground.getColorAt(i, colour), colour.getHexString())), kinds.map(([, hex]) => hex))
})

test('the house only with a garage, a frame for each gate', () => {
  assert.ok(!build(mapOf()).scene.getObjectByName('home'), 'no garage, no house')
  const gates = [{ id: 'g1', x: 50, z: 20, height: 0, turn: 0, width: 10 }, { id: 'g2', x: -50, z: 0, height: 2, turn: Math.PI / 2, width: 8 }]
  const { scene } = build(mapOf({ gates }))
  assert.equal(scene.getObjectByName('home'), undefined)
  scene.updateMatrixWorld(true)
  const boxOf = (name: string) => {
    const frame = scene.getObjectByName(name)
    assert.ok(frame)
    // The arrow reaches out past the posts: it has its own tests
    frame.getObjectByName('arrow')?.removeFromParent()
    const { min, max } = new Box3().setFromObject(frame)
    return [...min.toArray(), ...max.toArray()]
  }
  boxOf('gate:g1').forEach((value, i) => near(value, [49.85, 0, 14.85, 50.15, 5, 25.15][i]))
  boxOf('gate:g2').forEach((value, i) => near(value, [-54.15, 2, -0.15, -45.85, 7, 0.15][i]))
})

test('an empty map has a ground and a house', (t) => {
  const errors = t.mock.method(console, 'error')
  const { scene } = build(mapOf({ garage: TODAY }))
  assert.equal(errors.mock.callCount(), 0)
  for (const name of ['ground', 'depth', 'home', 'House_Drive']) assert.ok(scene.getObjectByName(name), name)
  for (const name of ['things', 'grass-ground']) assert.equal(scene.getObjectByName(name), undefined, name)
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
  build(mapOf({ garage: TODAY })).dispose()
  const drive = meshOf(build(mapOf({ garage: TODAY })).scene, 'House_Drive')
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
  for (const map of [{ ...full, garage: TODAY }, { ...full, gates: [{ id: 'g', x: 50, z: 20, height: 0, turn: 0, width: 10 }] }]) {
    const { scene, update, dispose } = build(map)
    // After changes: more things than there was room for, then nothing, then the first map again
    for (const other of [base, mapOf(), map]) update(other, bridgesOf(other).bridges)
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
    assert.ok(meshes.size >= 2 && freed.length >= 20)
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

/** The hills keep a place for each tile, so their order and their empty places can differ: the triangles that are drawn count. */
function hillShapeOf({ drawRange, attributes: { position } }: BufferGeometry): string {
  const corners = Array.from({ length: Math.min(position.count, drawRange.count) }, (_, i) => [position.getX(i), position.getY(i), position.getZ(i)])
  const triangles = Array.from({ length: corners.length / 3 }, (_, i) => corners.slice(3 * i, 3 * i + 3))
    .filter(([a, b]) => a.join() !== b.join())
    .map((triangle) => round(triangle.flat()))
  return createHash('sha1').update(triangles.sort().join(';')).digest('hex').slice(0, 12)
}

const lookOf = (material: Material) => `${material.polygonOffset ? material.polygonOffsetUnits : '-'} ${'color' in material && material.color instanceof Color ? material.color.getHexString() : '-'}`

function instancesOf(mesh: InstancedMesh): string {
  const matrix = new Matrix4(), colour = new Color()
  return Array.from({ length: mesh.count }, (_, i) => {
    mesh.getMatrixAt(i, matrix)
    if (mesh.instanceColor) mesh.getColorAt(i, colour)
    return `${round(matrix.premultiply(mesh.matrixWorld).elements)} ${colour.getHexString()}`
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
    if (object instanceof BatchedMesh) lines.push(...batchedOf(object, thingAt))
    else if (object instanceof Mesh) {
      const where = object instanceof InstancedMesh ? instancesOf(object) : round(object.matrixWorld.elements)
      const shape = ['hills', 'contours', 'hills-depth'].includes(object.name) ? hillShapeOf(object.geometry) : shapeOf(object.geometry)
      lines.push(`${object.parent?.name}/${object.name} ${object.renderOrder} ${lookOf(materialOf(object))} ${shape} ${where}`)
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
    kept.update(map, bridgesOf(map).bridges)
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
  const { bridges } = bridgesOf(base)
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

test('the second gate went; the last gate went and a garage came: the house is back', () => {
  const [first, second] = base.gates
  same(base, { ...base, gates: [first] })
  same({ ...base, gates: [first] }, { ...base, gates: [], garage: TODAY })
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
  same(base, { ...base, grass: [{ asset: 'Grass_Plate_Mix_A', plates: high.plates }, low] })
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
  }, bridgesOf(base).bridges)
  const after = owned()
  for (const part of before.keys()) assert.equal(freed.get(part) ?? 0, after.has(part) ? 0 : 1)
  assert.ok(freed.size >= 5)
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
  garage: { kind: 'garage', index: 0, value: { id: 'garage', x: -40, z: 70, turn: 2 } },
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

// -- The arrow of a gate --

function arrowOf(scene: Scene, id: string): Mesh {
  const found = scene.getObjectByName(`gate:${id}`)?.getObjectByName('arrow')
  assert.ok(found instanceof Mesh, `no arrow on gate ${id}`)
  return found
}

/** The corners of the arrow of a gate, in metres ahead of the middle of the gate and to its side. */
function arrowAt(scene: Scene, { id, x, z, turn }: { id: string; x: number; z: number; turn: number }) {
  scene.updateMatrixWorld(true)
  const [dx, dz] = [Math.cos(turn), -Math.sin(turn)]
  return cornersOf(arrowOf(scene, id)).map((corner) => ({ along: (corner.x - x) * dx + (corner.z - z) * dz, across: (corner.z - z) * dx - (corner.x - x) * dz, y: corner.y }))
}

const longOf = (corners: readonly { along: number }[]) => Math.max(...corners.map(({ along }) => along)) - Math.min(...corners.map(({ along }) => along))

test('each gate has a flat arrow in its middle that points the way of riding', () => {
  const gates = [{ id: 'g1', x: 50, z: 20, height: 0, turn: 0, width: 10 }, { id: 'g2', x: -50, z: 0, height: 2, turn: 2.5, width: 8 }]
  const { scene } = build(mapOf({ gates }))
  for (const gate of gates) {
    const corners = arrowAt(scene, gate)
    for (const { y } of corners) near(y, gate.height)
    const tip = Math.max(...corners.map(({ along }) => along))
    for (const { across } of corners.filter(({ along }) => along > tip - 0.01)) near(across, 0)
    const wide = Math.max(...corners.map(({ across }) => Math.abs(across)))
    const barbs = corners.filter(({ across }) => Math.abs(across) > wide - 0.01)
    assert.ok(barbs.length && barbs.every(({ along }) => along > 0), 'the head is ahead of the middle')
  }
})

test('the arrow of a gate is seen over all of the map: one colour with a white rim', () => {
  const roads = [road('low', [[-200, 0], [200, 0]]), road('high', [[0, -200], [0, 200]])]
  const { scene } = build(mapOf({ roads, gates: [{ id: 'g', x: 0, z: 0, height: 0, turn: 0, width: 10 }] }))
  const arrow = arrowOf(scene, 'g')
  const material = materialOf(arrow)
  assert.deepEqual([material.transparent, material.depthTest, material.depthWrite, material.vertexColors], [false, false, false, true])
  assert.ok(arrow.renderOrder > meshOf(scene, 'road:high:raised').renderOrder)
  const colour = arrow.geometry.getAttribute('color')
  // In the order that it is painted: the rim under the arrow
  const used = new Set(Array.from({ length: colour.count }, (_, i) => new Color(colour.getX(i), colour.getY(i), colour.getZ(i)).getHexString()))
  assert.deepEqual([...used], ['ffffff', '7b1fa2'])
})

test('the arrow of a gate is at least 24 pixels long at each zoom, also on the gate at the mouse', () => {
  const gate = { id: 'g', x: 0, z: 0, height: 0, turn: 0, width: 10 }
  const { scene, fit, ghost } = build(mapOf({ gates: [gate] }))
  fit(45)
  near(longOf(arrowAt(scene, gate)), 4.65)
  fit(2.25)
  const far = longOf(arrowAt(scene, gate))
  assert.ok(far * 2.25 >= 24 && far * 2.25 < 32, `${far * 2.25} pixels`)
  // A gate that comes after the zoom has the same size
  ghost({ kind: 'gate', index: 1, value: { ...gate, id: 'next', x: 30 } })
  const shown = ghostOf(scene).filter(({ name }) => name === 'arrow')
  assert.equal(shown.length, 1)
  near(new Box3().setFromObject(shown[0]).getSize(new Vector3()).x, far)
})

test('a click on the arrow of a gate or on an edge of a raised road finds what is under it', (t) => {
  const errors = t.mock.method(console, 'error')
  const gate = { id: 'g', x: 0, z: 0, height: 0, turn: 0, width: 10 }
  const scene = build(mapOf({ roads: [road('r', [[-40, 0], [40, 0]]), road('up', [[-40, -50, 4], [40, -50, 4]])], gates: [gate, { ...gate, id: 'alone', z: 50 }] }))
  const down = (x: number, z: number) => seenAt(scene, new Raycaster(new Vector3(x, 100, z), new Vector3(0, -1, 0)))?.selection
  // The tail of the arrow, clear of the posts and the beam
  assert.deepEqual(down(-1.5, 0), { road: 'r' })
  assert.equal(down(-1.5, 50), undefined)
  assert.deepEqual(down(0, 0), { item: 'g' })
  // Just outside the road, on its edge line
  assert.deepEqual(down(10, -50), { road: 'up' })
  assert.equal(down(10, -55.34), undefined)
  assert.equal(errors.mock.callCount(), 0)
})

// -- The edges of raised roads --

/** The straight pieces of the edge lines of a road, with their colour. */
function edgesIn(scene: Scene, id: string) {
  const { attributes } = meshOf(scene, `edges:${id}`).geometry
  const at = (name: string, i: number) => new Vector3().fromBufferAttribute(attributes[name], i)
  return Array.from({ length: attributes.instanceStart.count }, (_, i) => {
    const colour = at('instanceColorStart', i)
    return { a: at('instanceStart', i), b: at('instanceEnd', i), colour: new Color(colour.x, colour.y, colour.z).getHexString() }
  })
}

const LEVEL = '141518', SLOPE = '8d939c'

test('a raised part of a road has an edge on both sides: dark where it is level, light where it climbs', () => {
  const hill = road('r', [[0, 0], [40, 0, 5], [80, 0, 5], [120, 0]])
  const { scene } = build(mapOf({ roads: [hill, road('flat', [[0, 50], [100, 50]])] }))
  assert.equal(scene.getObjectByName('edges:flat'), undefined)
  const pieces = edgesIn(scene, 'r')
  for (const side of [-5.3, 5.3]) {
    const own = pieces.filter(({ a }) => Math.abs(a.z - side) < 1e-3)
    // From one foot of the hill to the other, without a gap
    near(Math.min(...own.map(({ a }) => a.x)), 0, 0.01)
    near(Math.max(...own.map(({ b }) => b.x)), 120, 0.01)
    for (let i = 1; i < own.length; i++) near(own[i].a.x, own[i - 1].b.x)
  }
  for (const { a, b, colour } of pieces) {
    near(a.y, topAt(hill, [], a.x, FLAT) + 0.05, 0.001)
    assert.equal(colour, a.x > 39.5 && b.x < 80.5 ? LEVEL : SLOPE, `${a.x}`)
  }
  const line = meshOf(scene, 'edges:r')
  assert.ok(line instanceof LineSegments2 && line.material instanceof LineMaterial)
  // A higher road covers them
  assert.deepEqual([line.material.transparent, line.material.depthTest, line.material.linewidth], [false, true, 2])
  // The decks are pulled to the camera, more the steeper they are: without the same pull a ramp hides half of its edge
  const deck = meshOf(scene, 'road:r:raised').material
  assert.ok(deck instanceof MeshLambertMaterial)
  assert.deepEqual([line.material.polygonOffset, line.material.polygonOffsetFactor], [true, deck.polygonOffsetFactor])
  // And they are painted after the decks, which would else paint over them
  assert.ok(line.renderOrder > meshOf(scene, 'road:r:raised').renderOrder)
})

test('a bridge has edges from foot to foot, and they go with it', () => {
  const low = road('low', [[-200, 0], [200, 0]]), high = road('high', [[0, -200], [0, 200]])
  const { scene, update } = build(mapOf({ roads: [low, high] }))
  assert.equal(scene.getObjectByName('edges:low'), undefined)
  const [{ from, to, ramp }] = bridgesOf({ roads: [low, high] }).bridges
  const pieces = edgesIn(scene, 'high')
  near(Math.min(...pieces.map(({ a }) => a.z)), from - ramp - 200, 1)
  near(Math.max(...pieces.map(({ b }) => b.z)), to + ramp - 200, 1)
  for (const { a, b, colour } of pieces) assert.equal(colour, a.z > from - 200.001 && b.z < to - 199.999 ? LEVEL : SLOPE, `${a.z}`)
  let freed = 0
  meshOf(scene, 'edges:high').geometry.addEventListener('dispose', () => freed++)
  update(mapOf({ roads: [low] }), [])
  assert.equal(scene.getObjectByName('edges:high'), undefined)
  assert.equal(freed, 1)
})

// -- The board --

const START = { minX: -200_000, maxX: 200_000, minZ: -200_000, maxZ: 200_000 }
const rockAt = (id: string, x: number, z: number, patch: { turn?: number; scale?: number; asset?: string } = {}) => ({ id, asset: 'Rock_Single_A', x, z, turn: 0, scale: 1, seed: 0, ...patch })

test('each side grows on its own when the map comes within 10 km', () => {
  const sides = (points: [number, number][]) => landOf(mapOf({ objects: points.map(([x, z], i) => rockAt(String(i), x, z)) }))
  assert.deepEqual(sides([]), START)
  assert.deepEqual(sides([[189_000, 0]]), START)
  assert.deepEqual(sides([[190_000, 0]]), { ...START, maxX: 400_000 })
  assert.deepEqual(sides([[390_000, 0]]), { ...START, maxX: 600_000 })
  assert.deepEqual(sides([[-190_000, 0]]), { ...START, minX: -400_000 })
  assert.deepEqual(sides([[0, 190_000]]), { ...START, maxZ: 400_000 })
  assert.deepEqual(sides([[0, -190_000]]), { ...START, minZ: -400_000 })
})

test('every kind of thing makes the board grow', () => {
  const grown = { ...START, maxX: 400_000 }
  const far: Partial<MapFile>[] = [
    { roads: [road('r', [[0, 0], [195_000, 0]])] },
    { walls: [{ id: 'w', asset: 'Wall_Soil', x: 195_000, z: 0, turn: 0, pieces: ['Straight_A'] }] },
    { gates: [{ id: 'g', x: 195_000, z: 0, height: 0, turn: 0, width: 10 }] },
    { holes: [{ id: 'h', asset: 'Road_Pothole', x: 195_000, z: 0, turn: 0 }] },
    { grass: [{ asset: 'Grass_Plate_Low_A', plates: [[48_750, 0, 0]] }] },
    { land: [[48_750, 0, 1]] },
    { garage: { id: 'garage', x: 195_000, z: 0, turn: 0 } },
  ]
  for (const patch of far) assert.deepEqual(landOf(mapOf(patch)), grown, Object.keys(patch)[0])
  // A corner of the screenshot
  assert.deepEqual(landOf(mapOf(), [[195_000, 0]]), grown)
  // A road without points is in an opened file
  assert.deepEqual(landOf(mapOf({ roads: [road('none', [])] })), START)
})

test('the most land corners an opened file may have are counted', () => {
  const land = Array.from({ length: LIMITS.land }, (_, i): LandCorner => [i === 0 ? 48_750 : 0, 0, 1])
  assert.equal(landOf(mapOf({ land })).maxX, 400_000)
})

const extentOf = (mesh: Mesh) => new Box3().setFromBufferAttribute(new BufferAttribute(new Float32Array(mesh.geometry.getAttribute('position').array), 3))

test('the board and the depth plane are as large as the land, also after a change', () => {
  const far = mapOf({ objects: [rockAt('a', 195_000, -195_000)] })
  const { scene, update } = build(mapOf())
  for (const map of [mapOf(), far, mapOf()]) {
    update(map, [])
    const { minX, maxX, minZ, maxZ } = landOf(map)
    for (const name of ['ground', 'depth']) {
      const { min, max } = extentOf(meshOf(scene, name))
      ;[min.x, max.x, min.y, max.y, min.z, max.z].forEach((value, i) => near(value, [minX, maxX, 0, 0, minZ, maxZ][i]))
    }
  }
})

test('the land stays drawable when an opened file has a wrong width', () => {
  // The widest that the check of a file allows is 50, the least is 0
  // Each place grows the board only when its width is clamped: down to 50 from above, up to 0 from below
  for (const [width, far] of [[1e39, 189_990], [-1e39, 190_000]]) {
    const map = mapOf({ gates: [{ id: 'g', x: far, z: 0, height: 0, turn: 0, width }], roads: [road('r', [[0, 0], [0, far]], { width })] })
    assert.deepEqual(landOf(map), { ...START, maxX: 400_000, maxZ: 400_000 })
    const { scene } = build(map)
    for (const name of ['ground', 'depth']) {
      const { min, max } = extentOf(meshOf(scene, name))
      assert.ok([...min.toArray(), ...max.toArray()].every(Number.isFinite), name)
    }
  }
})

test('the board that a larger land replaces is freed', () => {
  const { scene, update } = build(mapOf())
  const ground = meshOf(scene, 'ground').geometry
  let freed = 0
  ground.addEventListener('dispose', () => freed++)
  update(mapOf({ objects: [rockAt('a', 195_000, 0)] }), [])
  assert.equal(freed, 1)
  assert.equal(meshOf(scene, 'ground').geometry, meshOf(scene, 'depth').geometry)
})

function boardOf(scene: Scene): ShaderMaterial {
  const material = materialOf(meshOf(scene, 'ground'))
  assert.ok(material instanceof ShaderMaterial)
  return material
}

test('the board is flat paper with dots and no edge, on a ground of the same colour, and nothing has a shadow', () => {
  const { scene } = build(mapOf({ objects: [rockAt('o', 10, 20)] }))
  const material = boardOf(scene)
  for (const [name, colour] of [['paper', 'fdfefb'], ['dots', 'c9d3c6']]) assert.equal(material.uniforms[name].value.getHexString(), colour, name)
  for (const name of ['edge', 'angle', 'low', 'high']) assert.equal(material.uniforms[name], undefined, name)
  assert.deepEqual([material.transparent, material.depthTest, material.depthWrite], [false, false, false])
  assert.ok(scene.background instanceof Color)
  assert.equal(scene.background.getHexString(), 'fdfefb')
  for (const name of ['shadows', 'land', 'grass']) assert.equal(scene.getObjectByName(name), undefined, name)
})

test('the dots are whole steps of metres apart, at least 24 pixels', () => {
  const { scene, fit } = build(mapOf())
  const { uniforms } = boardOf(scene)
  // Pixels for a metre with 20, 100, 400 and 4,000 m from top to bottom of 900 pixels
  for (const [pixels, apart] of [[45, 1], [9, 5], [2.25, 20], [0.225, 200]]) {
    fit(pixels)
    assert.equal(uniforms.apart.value, apart, `${pixels}`)
    assert.equal(uniforms.pixel.value, 1 / pixels)
  }
})

test('the board is drawn only around the camera, so that its dots stay sharp', () => {
  // A triangle of 400 km has no precision for dots of a few millimetres
  assert.match(boardOf(build(mapOf()).scene).vertexShader, /clamp\(world\.xz, cameraPosition\.xz - reach, cameraPosition\.xz \+ reach\)/)
})

test('a ray from above finds the same things as before, never the board', () => {
  const scene = build(mapOf({
    roads: [road('r', [[-40, -50], [40, -50]])],
    objects: [rockAt('o', 30, 40)],
    holes: [{ id: 'h', asset: 'Road_Pothole', x: 0, z: -50, turn: 0 }],
    gates: [{ id: 'g', x: -40, z: 30, height: 0, turn: 0, width: 10 }],
  }))
  const above = (x: number, z: number, y = 0) => seenAt(scene, new Raycaster(new Vector3(x, 40, z + 0.1), new Vector3(x, y, z).sub(new Vector3(x, 40, z + 0.1)).normalize()))?.selection
  assert.deepEqual(above(30, 40), { item: 'o' })
  assert.deepEqual(above(20, -50), { road: 'r' })
  assert.deepEqual(above(0, -50), { item: 'h' })
  assert.deepEqual(above(-40, 35, 5), { item: 'g' })
  // Just past the rock
  assert.equal(above(31.2, 39), undefined)
  // On a dot of the board and on places far from all things
  assert.equal(above(0, 0), undefined)
  assert.equal(above(-200, -200), undefined)
  assert.equal(above(-600, 600), undefined)
})

// -- The screenshot --

const IMAGE = { width: 400, height: 200 }
const loadedOf = (patch: Partial<Place> = {}, more: Partial<Loaded<Size>> = {}): Loaded<Size> => {
  const place = { x: 0, z: 0, scale: 0.5, turn: 0, ...patch }
  return { image: IMAGE, place, first: place, opacity: 0.6, shown: true, ...more }
}

function pictureOf(scene: Scene) {
  const mesh = meshOf(scene, 'picture')
  const material = materialOf(mesh)
  assert.ok(material instanceof MeshBasicMaterial && material.map)
  return { mesh, material, texture: material.map }
}

test('the screenshot lies on the ground with each corner of the image at its place', () => {
  const { scene, picture } = build(mapOf())
  assert.equal(scene.getObjectByName('picture'), undefined)
  for (const place of [{ x: 0, z: 0, scale: 0.5, turn: 0 }, { x: 30, z: -20, scale: 0.25, turn: 0.7 }, { x: -5, z: 8, scale: 2, turn: -2.5 }]) {
    picture(loadedOf(place))
    scene.updateMatrixWorld(true)
    const { mesh, texture } = pictureOf(scene)
    const uv = mesh.geometry.getAttribute('uv')
    // An ImageBitmap cannot be flipped, so v = 0 is the first row of the image
    assert.equal(texture.flipY, false)
    const seen = cornersOf(mesh).map((corner, i) => {
      const [x, z] = toWorld(place, IMAGE, [uv.getX(i) * IMAGE.width, uv.getY(i) * IMAGE.height])
      near(corner.x, x)
      near(corner.y, 0)
      near(corner.z, z)
      return `${uv.getX(i)} ${uv.getY(i)}`
    })
    assert.deepEqual(seen.sort(), ['0 0', '0 1', '1 0', '1 1'])
  }
})

// Three.js sets no flip for an ImageBitmap. One that is too big for the card is drawn small into a canvas, which takes the flip of the texture before it
test('the screenshot is drawn with no flip, also after other textures', () => {
  const { scene, picture } = build(mapOf())
  picture(loadedOf())
  const { mesh } = pictureOf(scene)
  const set: unknown[] = []
  const renderer = { getContext: () => ({ UNPACK_FLIP_Y_WEBGL: 37440 }), state: { pixelStorei: (...values: unknown[]) => set.push(values) } }
  Reflect.apply(mesh.onBeforeRender, mesh, [renderer])
  assert.deepEqual(set, [[37440, false]])
})

test('the screenshot is half clear, over the ground and under all that is painted on it', () => {
  const { scene, picture } = build(mapOf({ roads: [road('r', [[-20, 0], [20, 0]])], grass: [{ asset: 'Grass_Plate_Low_A', plates: [[0, 0, 0]] }] }))
  picture(loadedOf({}, { opacity: 0.35 }))
  const { mesh, material, texture } = pictureOf(scene)
  assert.equal(material.opacity, 0.35)
  assert.equal(texture.image, IMAGE)
  assert.equal(texture.colorSpace, SRGBColorSpace)
  assert.ok(texture.version > 0)
  assert.deepEqual([material.transparent, material.blending, material.blendSrc, material.blendDst, material.blendSrcAlpha], [false, CustomBlending, SrcAlphaFactor, OneMinusSrcAlphaFactor, OneFactor])
  assert.deepEqual([material.depthTest, material.depthWrite], [false, false])
  const order = (name: string) => meshOf(scene, name).renderOrder
  assert.ok(order('ground') < mesh.renderOrder)
  for (const name of ['grass-ground', 'road:r:flat', 'depth']) assert.ok(mesh.renderOrder < order(name), name)
})

test('another place keeps the texture, another image gets a new one, and a hidden screenshot is gone', () => {
  const { scene, picture } = build(mapOf())
  let freed = 0
  const watch = () => {
    const { texture } = pictureOf(scene)
    texture.addEventListener('dispose', () => freed++)
    return texture
  }
  picture(loadedOf())
  const first = watch()
  picture(loadedOf({ x: 10, turn: 1 }, { opacity: 0.2 }))
  assert.equal(pictureOf(scene).texture, first)
  assert.deepEqual([pictureOf(scene).material.opacity, freed], [0.2, 0])

  const image = { width: 100, height: 100 }
  picture(loadedOf({}, { image }))
  assert.equal(freed, 1)
  assert.equal(watch().image, image)

  picture(loadedOf({}, { image, shown: false }))
  assert.deepEqual([scene.getObjectByName('picture'), freed], [undefined, 2])

  picture(loadedOf())
  watch()
  picture(undefined)
  assert.deepEqual([scene.getObjectByName('picture'), freed], [undefined, 3])
})

test('the land holds the shown screenshot and grows for it, also after a change of the map', () => {
  const { scene, update, picture } = build(mapOf())
  const sides = () => {
    const { min, max } = extentOf(meshOf(scene, 'ground'))
    return [min.x, max.x, min.z, max.z]
  }
  // 200 x 100 m around x 195 km, z -195 km
  picture(loadedOf({ x: 195_000, z: -195_000 }))
  assert.deepEqual(sides(), [-200_000, 400_000, -400_000, 200_000])
  update(mapOf({ objects: [rockAt('a', -195_000, 0)] }), [])
  assert.deepEqual(sides(), [-400_000, 400_000, -400_000, 200_000])
  picture(loadedOf({ x: 195_000, z: -195_000 }, { shown: false }))
  assert.deepEqual(sides(), [-400_000, 200_000, -200_000, 200_000])
  picture(loadedOf({ x: 195_000, z: -195_000 }))
  picture(undefined)
  assert.deepEqual(sides(), [-400_000, 200_000, -200_000, 200_000])
})

test('a ray never finds the screenshot', () => {
  const scene = build(mapOf({ roads: [road('r', [[-40, 0], [40, 0]])] }))
  scene.picture(loadedOf())
  const above = (x: number, z: number) => seenAt(scene, new Raycaster(new Vector3(x, 40, z), new Vector3(0, -1, 0)))?.selection
  assert.deepEqual(above(10, 0), { road: 'r' })
  assert.equal(above(10, 30), undefined)
})

test('dispose frees the screenshot', () => {
  const { scene, picture, dispose } = build(mapOf())
  picture(loadedOf())
  const { mesh, material, texture } = pictureOf(scene)
  const freed = [0, 0, 0]
  mesh.geometry.addEventListener('dispose', () => freed[0]++)
  material.addEventListener('dispose', () => freed[1]++)
  texture.addEventListener('dispose', () => freed[2]++)
  dispose()
  assert.deepEqual(freed, [1, 1, 1])

  // Also a screenshot that was hidden before
  const other = build(mapOf())
  other.picture(loadedOf())
  const parts = pictureOf(other.scene)
  let count = 0
  parts.mesh.geometry.addEventListener('dispose', () => count++)
  parts.material.addEventListener('dispose', () => count++)
  other.picture(loadedOf({}, { shown: false }))
  other.dispose()
  assert.equal(count, 2)
})

// Painted 5 m from x = -40 to 140 and z = -140 to -60
const plateau: LandCorner[] = Array.from({ length: 46 * 21 }, (_, k): LandCorner => [Math.floor(k / 21) - 10, (k % 21) - 35, 5])

test('the land moves the roads on it and their holes, and only them', () => {
  const a = road('a', [[0, -100], [100, -100]]), b = road('b', [[0, 500], [100, 500]])
  const map = mapOf({ roads: [a, b], holes: [{ id: 'h', asset: 'Road_Pothole', x: 50, z: -100, turn: 0 }] })
  const { scene, update } = build(map)
  const kept = meshOf(scene, 'road:b:flat').geometry
  update({ ...map, land: plateau }, [])
  assert.equal(scene.getObjectByName('road:a:flat'), undefined)
  for (const { y } of cornersOf(meshOf(scene, 'road:a:raised'))) near(y, 5)
  for (const { y } of cornersOf(meshOf(scene, 'hole:h'))) near(y, 5.01, 0.001)
  assert.equal(meshOf(scene, 'road:b:flat').geometry, kept)
  update(map, [])
  assert.ok(scene.getObjectByName('road:a:flat'))
  assert.equal(meshOf(scene, 'road:b:flat').geometry, kept)
  same(map, { ...map, land: plateau })
  same({ ...map, land: plateau }, map)
})

// -- The garage --

function homeOf(scene: Scene) {
  const found = scene.getObjectByName('home')
  assert.ok(found)
  return found
}

test('the house stands at the garage with its turn, the door on the side of the door zone, and follows a change', () => {
  const garage = { id: 'garage', x: 100, z: -40, turn: 0.7 }
  const { scene, update } = build(mapOf({ garage }))
  const standsAt = (place: typeof garage) => {
    const home = homeOf(scene)
    near(home.position.x, place.x)
    near(home.position.z, place.z)
    near(home.rotation.y, Math.PI / 2 + place.turn)
    scene.updateMatrixWorld(true)
    const door = home.getObjectByName('House_Door_1')
    assert.ok(door)
    const middle = new Box3().setFromObject(door).getCenter(new Vector3())
    const [x, z] = fromOwn(place, [0, -8.135])
    near(middle.x, x, 0.1)
    near(middle.z, z, 0.1)
  }
  standsAt(garage)
  const moved = { ...garage, x: -300, z: 250, turn: 4 }
  update(mapOf({ garage: moved }), [])
  standsAt(moved)
  update(mapOf(), [])
  assert.equal(scene.getObjectByName('home'), undefined)
  update(mapOf({ garage }), [])
  standsAt(garage)
})

test('a garage that moved, turned or went leaves nothing at its old place, also under painted land and grass', () => {
  const map = { ...base, land: [[2, 5, 3], [3, 5, 3], [-25, 30, 2]] satisfies LandCorner[] }
  same({ ...map, garage: TODAY }, { ...map, garage: { ...TODAY, x: -100, z: 120, turn: 0.7 } })
  same({ ...map, garage: TODAY }, { ...map, garage: { ...TODAY, turn: Math.PI / 2 } })
  same({ ...map, garage: TODAY }, map)
})

test('the ghost of the garage is a half clear house at the mouse; the placed house stays solid', () => {
  const { scene, ghost } = build(mapOf({ garage: TODAY }))
  const materialsOf = (root: Object3D) => {
    const found: Material[] = []
    root.traverse((object) => {
      if (object instanceof Mesh) found.push(...[object.material].flat())
    })
    return found
  }
  assert.deepEqual(ghostOf(scene), [])
  // The glass of the model is half clear by itself, so the placed house is compared with how it was
  const looks = () => materialsOf(homeOf(scene)).map(({ opacity, transparent }) => [opacity, transparent])
  const before = looks()
  ghost(ghosts.garage)
  const shown = scene.getObjectByName('ghost-home')
  assert.ok(shown)
  near(shown.position.x, -40)
  near(shown.position.z, 70)
  near(shown.rotation.y, Math.PI / 2 + 2)
  assert.ok(ghostOf(scene).length > 1)
  assert.ok(materialsOf(shown).every(({ transparent, opacity }) => transparent && opacity === 0.5))
  assert.deepEqual(looks(), before)
  assert.ok(before.some(([opacity, transparent]) => opacity === 1 && !transparent))
  assert.equal(materialOf(meshOf(scene, 'House_Drive')).depthWrite, false)
  near(homeOf(scene).position.x, TODAY.x)
  for (const other of [ghosts.hole, undefined]) {
    ghost(ghosts.garage)
    ghost(other)
    assert.equal(scene.getObjectByName('ghost-home'), undefined)
  }
})

test('the ghost of the garage is above the hill that the land has there until the click', () => {
  const land: LandCorner[] = []
  for (let column = -13; column <= -7; column++) for (let row = 14; row <= 21; row++) land.push([column, row, 20])
  const { scene, ghost } = build(mapOf({ land }))
  ghost(ghosts.garage)
  const shown = scene.getObjectByName('ghost-home')
  assert.ok(shown && shown.position.y > 20)
})
