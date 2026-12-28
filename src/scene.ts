// The map as a Three.js scene for the 3D view. It needs no canvas, so the tests build it in Node.
import { BatchedMesh, BoxGeometry, BufferAttribute, BufferGeometry, Color, DirectionalLight, DoubleSide, Group, HemisphereLight, InstancedMesh, Material, Matrix4, Mesh, MeshBasicMaterial, MeshLambertMaterial, Object3D, PlaneGeometry, Quaternion, Scene, Vector3 } from 'three'
import { GRASS_SIZE } from './assets.ts'
import type { Bridge } from './bridges.ts'
import { lineOf } from './curve.ts'
import { SEEDS } from './items.ts'
import type { Gate, GrassSquare, Hole, MapFile, Road } from './map-file.ts'
import type { Models } from './models.ts'
import { plant } from './plant.ts'
import { nearestOn, roadMesh, roadOfHole, topAt } from './road-shape.ts'
import type { Colour } from './road-shape.ts'
import { buildGrass } from './scene-grass.ts'
import { placesOf } from './walls.ts'

export type MapScene = { scene: Scene; dispose: () => void }

// Everything flat at height 0 lies in one plane: it is painted in this order without depth, then the invisible plane writes the depth
const ORDER = { ground: -1000, grass: -900, drive: -850, road: -800, hole: -600, depth: -500 }
const FLAT = { depthWrite: false, depthTest: false }
// The models of the game have no normals
const LOOK = { flatShading: true, side: DoubleSide }

const GROUND = 20000 // metres
const GATE_HEIGHT = 5
const GATE_THICK = 0.3
// The floor of the garage is 0.1 mm below 0 in the model, so the invisible plane would hide it
const HOME_LIFT = 0.005
const UP = new Vector3(0, 1, 0)

const ROAD_COLOURS: Record<Road['surface'], string> = { asphalt: '#55585e', dirt: '#7d5140', sand: '#89765a', wet: '#5a4636' }
const PAINT = '#ece9df'
const SIDE = '#8b8173'

type Thing = { name: string; x: number; z: number; turn: number; scale: number; seed: number }

/** An unknown name is a red box. */
const thing = (name: string, x: number, z: number, turn: number, scale = 1, seed = 0): Thing => ({ name, x, z, turn, scale, seed })

export function buildScene(map: MapFile, bridges: readonly Bridge[], models: Models): MapScene {
  const scene = new Scene()
  scene.background = new Color('#ecd8bc')
  // From the south-west, as in the game
  const sun = new DirectionalLight('#ffe4c4', 2.6)
  sun.position.set(-41, 37.5, 50)

  const grass = map.grass ?? []
  const squares = grass.flatMap(({ plates }) => plates)
  if (squares.length) scene.add(grassGroundOf(squares), buildGrass(grass, map.roads, models.plates))

  const roads = roadsOf(map.roads, bridges)
  const holes = holesOf(map, bridges, models.shapes, roads.raised)
  // One call: Three.js logs an error for an add of nothing
  scene.add(sun, new HemisphereLight('#dfe9f5', '#8a7d66', 1.6), ...groundOf(), ...roads.meshes, ...holes.meshes)

  const things = map.objects.map(({ asset, x, z, turn, scale, seed }) => thing(asset, x, z, turn, scale, seed))
  for (const wall of map.walls) {
    const places = placesOf(wall)
    const piece = (name: string, at: number) => things.push(thing(`${wall.asset}_${name}`, places[at].x, places[at].z, places[at].turn))
    wall.pieces.forEach(piece)
    piece('End_Start', 0)
    piece('End_Finish', wall.pieces.length)
  }
  for (const { asset, plates } of grass) {
    if (!models.plates.has(asset)) for (const [column, row] of plates) things.push(thing('', (column + 0.5) * GRASS_SIZE, (row + 0.5) * GRASS_SIZE, 0))
  }
  things.push(...holes.unknown)
  if (things.length) scene.add(batchOf(things, models))

  if (map.gates.length) scene.add(...gatesOf(map.gates))
  else scene.add(homeOf(models.home))
  return { scene, dispose: () => freeAll(scene) }
}

// -- Ground --

function groundOf(): Mesh[] {
  const plane = new PlaneGeometry(GROUND, GROUND).rotateX(-Math.PI / 2)
  const ground = new Mesh(plane, new MeshLambertMaterial({ color: '#7d8a68', ...FLAT }))
  ground.name = 'ground'
  ground.renderOrder = ORDER.ground
  const depth = new Mesh(plane, new MeshBasicMaterial({ colorWrite: false }))
  depth.name = 'depth'
  depth.renderOrder = ORDER.depth
  return [ground, depth]
}

function grassGroundOf(squares: readonly GrassSquare[]): InstancedMesh {
  const mesh = new InstancedMesh(new PlaneGeometry(GRASS_SIZE, GRASS_SIZE).rotateX(-Math.PI / 2), new MeshLambertMaterial({ color: '#668c3f', ...FLAT }), squares.length)
  const matrix = new Matrix4()
  squares.forEach(([column, row], i) => mesh.setMatrixAt(i, matrix.makeTranslation((column + 0.5) * GRASS_SIZE, 0, (row + 0.5) * GRASS_SIZE)))
  mesh.name = 'grass-ground'
  mesh.renderOrder = ORDER.grass
  return mesh
}

// -- Roads and holes --

const linear = (hex: string): Colour => {
  const { r, g, b } = new Color(hex)
  return [r, g, b]
}

const towardCamera = (units: number) => ({ polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -units })

function roadsOf(roads: readonly Road[], bridges: readonly Bridge[]): { meshes: Mesh[]; raised: number } {
  const painted = new MeshLambertMaterial({ vertexColors: true, ...LOOK, ...FLAT })
  const meshes: Mesh[] = []
  let raised = 0
  roads.forEach((road, i) => {
    const shape = roadMesh(road, bridges, { road: linear(ROAD_COLOURS[road.surface]), paint: linear(PAINT), side: linear(SIDE) })
    const position = new BufferAttribute(new Float32Array(shape.position), 3)
    const color = new BufferAttribute(new Float32Array(shape.color), 3)
    const add = (part: string, corners: number[], material: Material, order: number) => {
      const geometry = new BufferGeometry().setAttribute('position', position).setAttribute('color', color).setIndex(new BufferAttribute(new Uint32Array(corners), 1))
      const mesh = new Mesh(geometry, material)
      mesh.name = `road:${road.id}:${part}`
      mesh.renderOrder = order
      meshes.push(mesh)
    }
    if (shape.flat.length) add('flat', shape.flat, painted, ORDER.road + i)
    // Each raised road a step nearer, so that a junction on a hill does not flicker
    if (shape.raised.length) add('raised', shape.raised, new MeshLambertMaterial({ vertexColors: true, ...LOOK, ...towardCamera(++raised) }), 0)
  })
  return { meshes, raised }
}

/** Puts each corner 1 cm above the road at its own place along it. False: the road is on the ground there and the hole stays flat. */
function layOn(shape: BufferGeometry, hole: Hole, road: Road, bridges: readonly Bridge[]): boolean {
  const line = lineOf(road.points)
  // The hole is fully on the road, so every corner is inside its width. A limit keeps the search short
  const metresAt = (x: number, z: number, otherwise: number) => nearestOn([x, z], line, road.width)?.metres ?? otherwise
  const middle = metresAt(hole.x, hole.z, 0)
  const position = shape.getAttribute('position')
  const metres = Array.from({ length: position.count }, (_, i) => metresAt(position.getX(i), position.getZ(i), middle))
  // The road is drawn in parts of up to 1 m, so its raised part can start up to 1 m before the road leaves the ground
  if (!metres.some((at) => [at - 1, at, at + 1].some((near) => topAt(road, bridges, near) > 0))) return false
  metres.forEach((at, i) => position.setY(i, topAt(road, bridges, at) + 0.01))
  shape.computeBoundingSphere()
  return true
}

function holesOf({ holes, roads }: MapFile, bridges: readonly Bridge[], shapes: Models['shapes'], raisedRoads: number): { meshes: Mesh[]; unknown: Thing[] } {
  const painted = new MeshLambertMaterial({ color: '#26221f', ...LOOK, ...FLAT })
  // Nearer than every raised road, or the road hides its own hole
  const raised = new MeshLambertMaterial({ color: '#26221f', ...LOOK, ...towardCamera(raisedRoads + 1) })
  const meshes: Mesh[] = []
  const unknown: Thing[] = []
  for (const hole of holes) {
    const lid = shapes.get(`${hole.asset}_Lid`)
    if (!lid) {
      unknown.push(thing('', hole.x, hole.z, hole.turn))
      continue
    }
    const shape = lid.clone().rotateY(hole.turn).translate(hole.x, 0, hole.z)
    const road = roadOfHole(hole, roads, bridges)
    const isRaised = road !== undefined && layOn(shape, hole, road, bridges)
    const mesh = new Mesh(shape, isRaised ? raised : painted)
    mesh.name = `hole:${hole.id}`
    mesh.renderOrder = isRaised ? 0 : ORDER.hole
    meshes.push(mesh)
  }
  return { meshes, unknown }
}

// -- Things --

function redBox(): BufferGeometry {
  const box = new BoxGeometry(1, 1, 1).translate(0, 0.5, 0).deleteAttribute('normal').deleteAttribute('uv')
  const red = new Color('#d21f1f')
  const colour = Array.from({ length: box.getAttribute('position').count }, () => [red.r, red.g, red.b]).flat()
  return box.setAttribute('color', new BufferAttribute(new Float32Array(colour), 3))
}

/** One mesh for all objects and walls, with one shape for each name. A plant has one for each name and seed. */
function batchOf(things: readonly Thing[], models: Models): BatchedMesh {
  const shapes = new Map<string, BufferGeometry>()
  const placed = things.map((item) => {
    const isPlant = models.plants.has(item.name)
    // A map with a bad seed still opens, and it must not build one shape for each object
    const seed = Math.abs(Math.trunc(item.seed)) % SEEDS
    const key = isPlant ? `${item.name} ${seed}` : item.name
    let shape = shapes.get(key)
    if (!shape) shapes.set(key, (shape = isPlant ? plant(models.kit, item.name, { seed }).deleteAttribute('_sway') : (models.shapes.get(item.name) ?? redBox())))
    // The red box of an unknown name is 1 m: the scale of the map is for a model that is not there
    const scale = isPlant || models.shapes.has(item.name) ? item.scale : 1
    return { ...item, shape, scale }
  })

  const all = [...shapes.values()]
  const corners = all.reduce((sum, shape) => sum + shape.getAttribute('position').count, 0)
  const indices = all.reduce((sum, shape) => sum + (shape.index?.count ?? 0), 0)
  const batch = new BatchedMesh(placed.length, corners, indices, new MeshLambertMaterial({ vertexColors: true, ...LOOK }))
  batch.name = 'things'
  batch.sortObjects = false
  const ids = new Map(all.map((shape) => [shape, batch.addGeometry(shape)]))
  const matrix = new Matrix4(), at = new Vector3(), turned = new Quaternion(), size = new Vector3()
  for (const { shape, x, z, turn, scale } of placed) {
    matrix.compose(at.set(x, 0, z), turned.setFromAxisAngle(UP, turn), size.setScalar(scale))
    batch.setMatrixAt(batch.addInstance(ids.get(shape) ?? 0), matrix)
  }
  return batch
}

// -- Gates and home --

function gatesOf(gates: readonly Gate[]): Group[] {
  const material = new MeshLambertMaterial({ color: '#d9822b' })
  const post = new BoxGeometry(GATE_THICK, GATE_HEIGHT, GATE_THICK)
  return gates.map(({ id, x, z, height, turn, width }) => {
    const frame = new Group()
    frame.name = `gate:${id}`
    frame.position.set(x, height, z)
    frame.rotation.y = turn
    const posts = [-1, 1].map((side) => {
      const mesh = new Mesh(post, material)
      mesh.position.set(0, GATE_HEIGHT / 2, (side * width) / 2)
      return mesh
    })
    const beam = new Mesh(new BoxGeometry(GATE_THICK, GATE_THICK, width + GATE_THICK), material)
    beam.position.y = GATE_HEIGHT - GATE_THICK / 2
    return frame.add(...posts, beam)
  })
}

function homeOf(home: Group): Object3D {
  const copy = home.clone()
  copy.name = 'home'
  copy.position.y += HOME_LIFT
  // The drive lies flat on the ground. Its material is also on the house, so it gets its own
  const drive = copy.getObjectByName('House_Drive')
  if (drive instanceof Mesh && drive.material instanceof Material) {
    drive.material = Object.assign(drive.material.clone(), FLAT)
    drive.renderOrder = ORDER.drive
  }
  return copy
}

// -- Free the graphics card --

function freeAll(scene: Scene) {
  const geometries = new Set<BufferGeometry>()
  const materials = new Set<Material>()
  scene.traverse((object) => {
    if (!(object instanceof Mesh)) return
    for (const material of [object.material].flat()) materials.add(material)
    if (object instanceof BatchedMesh || object instanceof InstancedMesh) object.dispose()
    // A BatchedMesh frees its geometry by itself
    if (!(object instanceof BatchedMesh)) geometries.add(object.geometry)
  })
  for (const owned of [...geometries, ...materials]) owned.dispose()
}
