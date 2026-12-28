// The map as a Three.js scene for the 3D view. It needs no canvas, so the tests build it in Node.
import { BatchedMesh, BoxGeometry, BufferAttribute, BufferGeometry, Color, DirectionalLight, DoubleSide, Group, HemisphereLight, InstancedMesh, Material, Matrix4, Mesh, MeshBasicMaterial, MeshLambertMaterial, Object3D, PlaneGeometry, Quaternion, Scene, Vector3 } from 'three'
import { GRASS_SIZE, HOLES } from './assets.ts'
import type { Bridge } from './bridges.ts'
import { distanceToRoad, lineOf } from './curve.ts'
import { SEEDS } from './items.ts'
import type { Found } from './items.ts'
import type { Gate, GrassSquare, Hole, MapFile, Road, Wall } from './map-file.ts'
import type { Models } from './models.ts'
import { plant } from './plant.ts'
import { lengthOf, metresOfHole, roadMesh, roadOfHole, topAt } from './road-shape.ts'
import type { Colour } from './road-shape.ts'
import { createGrass } from './scene-grass.ts'
import { placesOf } from './walls.ts'

export type MapScene = {
  scene: Scene
  /** Changes only what is different. `held`: a drag or a stroke goes on, and the grass is not cut anew for the roads until a call without it. */
  update: (map: MapFile, bridges: readonly Bridge[], held?: boolean) => void
  /** The thing a click would place, half clear. Nothing takes it away. A click does not see it. */
  ghost: (thing: Found | undefined) => void
  /** The id of the object, wall or unknown hole behind an instance of the batch 'things'. */
  thingAt: (batchId: number) => string | undefined
  dispose: () => void
}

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

export function buildScene(map: MapFile, bridges: readonly Bridge[], models: Models): MapScene {
  const scene = new Scene()
  scene.background = new Color('#ecd8bc')
  // From the south-west, as in the game
  const sun = new DirectionalLight('#ffe4c4', 2.6)
  sun.position.set(-41, 37.5, 50)
  scene.add(sun, new HemisphereLight('#dfe9f5', '#8a7d66', 1.6), ...groundOf())

  const grassGround = createGrassGround(scene)
  const grass = createGrass(models.plates)
  const roads = createRoads(scene)
  const holes = createHoles(scene, models.shapes)
  const things = createThings(scene, models)
  const gates = createGates(scene)
  const home = homeOf(models.home)
  const ghost = createGhost(scene, models)

  let cutting = map.roads // the roads the blades are cut by
  let shown = { map, bridges, raised: 0 }
  // A map is never changed in place: what is the same object as before is left as it is
  const update = (map: MapFile, bridges: readonly Bridge[], held = false) => {
    const { changed, raised } = roads.update(map.roads, bridges)
    holes.update(map, bridges, changed, raised)
    shown = { map, bridges, raised }
    things.update(sourcesOf(map, models))
    grassGround.update(map.grass)
    // Cutting the grass beside a dragged road anew takes most of the time of a picture
    if (!held) cutting = map.roads
    grass.update(map.grass ?? [], cutting)
    if (grass.root.children.length) scene.add(grass.root)
    else grass.root.removeFromParent()
    gates.update(map.gates)
    if (map.gates.length) home.removeFromParent()
    else scene.add(home)
  }
  update(map, bridges)

  const dispose = () => {
    // The grass frees its own parts
    grass.root.removeFromParent()
    grass.dispose()
    freeAll([scene, home], [...grassGround.shared, ...roads.shared(), ...holes.shared, ...gates.shared, ...ghost.shared])
  }
  return { scene, update, ghost: (thing) => ghost.show(thing, shown.map, shown.bridges, shown.raised), thingAt: things.thingAt, dispose }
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

function createGrassGround(scene: Scene) {
  const plane = new PlaneGeometry(GRASS_SIZE, GRASS_SIZE).rotateX(-Math.PI / 2)
  const material = new MeshLambertMaterial({ color: '#668c3f', ...FLAT })
  let shown: MapFile['grass']
  let mesh: InstancedMesh | undefined

  const of = (squares: readonly GrassSquare[]) => {
    const made = new InstancedMesh(plane, material, squares.length)
    const matrix = new Matrix4()
    squares.forEach(([column, row], i) => made.setMatrixAt(i, matrix.makeTranslation((column + 0.5) * GRASS_SIZE, 0, (row + 0.5) * GRASS_SIZE)))
    made.name = 'grass-ground'
    made.renderOrder = ORDER.grass
    return made
  }
  const update = (grass: MapFile['grass']) => {
    if (grass === shown) return
    shown = grass
    mesh?.removeFromParent()
    mesh?.dispose()
    const squares = grass?.flatMap(({ plates }) => plates) ?? []
    mesh = squares.length ? of(squares) : undefined
    if (mesh) scene.add(mesh)
  }
  return { update, shared: [plane, material] }
}

// -- Roads and holes --

const linear = (hex: string): Colour => {
  const { r, g, b } = new Color(hex)
  return [r, g, b]
}

const towardCamera = (units: number) => ({ polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -units })

type RoadPart = { own: string; at: number; flat?: Mesh; deck?: Mesh }

function createRoads(scene: Scene) {
  const painted = new MeshLambertMaterial({ vertexColors: true, ...LOOK, ...FLAT })
  // One for each step of the depth offset, kept until the end: a disposed material can make the card compile its shader again
  const steps: MeshLambertMaterial[] = []
  const stepAt = (i: number) => (steps[i] ??= new MeshLambertMaterial({ vertexColors: true, ...LOOK, ...towardCamera(i + 1) }))
  let parts = new Map<Road, RoadPart>()

  const partOf = (road: Road, bridges: readonly Bridge[], own: string, at: number): RoadPart => {
    const shape = roadMesh(road, bridges, { road: linear(ROAD_COLOURS[road.surface]), paint: linear(PAINT), side: linear(SIDE) })
    const position = new BufferAttribute(new Float32Array(shape.position), 3)
    const color = new BufferAttribute(new Float32Array(shape.color), 3)
    const meshOf = (name: string, corners: number[]) => {
      if (!corners.length) return
      const geometry = new BufferGeometry().setAttribute('position', position).setAttribute('color', color).setIndex(new BufferAttribute(new Uint32Array(corners), 1))
      const mesh = new Mesh(geometry, painted)
      mesh.name = `road:${road.id}:${name}`
      scene.add(mesh)
      return mesh
    }
    return { own, at, flat: meshOf('flat', shape.flat), deck: meshOf('raised', shape.raised) }
  }

  /** Returns the roads that were made again, came, went or moved in the list, old and new: the holes look at them. */
  const update = (roads: readonly Road[], bridges: readonly Bridge[]) => {
    const changed: Road[] = []
    const next = new Map<Road, RoadPart>()
    let raised = 0
    roads.forEach((road, at) => {
      const own = JSON.stringify(bridges.filter((bridge) => bridge.road === road.id))
      const old = parts.get(road)
      const part = old?.own === own ? old : partOf(road, bridges, own, at)
      if (part !== old || part.at !== at) changed.push(road)
      part.at = at
      if (part.flat) part.flat.renderOrder = ORDER.road + at
      // Each raised road a step nearer, so that a junction on a hill does not flicker
      if (part.deck) {
        part.deck.renderOrder = raised
        part.deck.material = stepAt(raised++)
      }
      next.set(road, part)
    })
    for (const [road, part] of parts) {
      if (next.get(road) === part) continue
      if (!next.has(road)) changed.push(road)
      for (const mesh of [part.flat, part.deck]) {
        mesh?.removeFromParent()
        mesh?.geometry.dispose()
      }
    }
    parts = next
    return { changed, raised }
  }
  return { update, shared: () => [painted, ...steps] }
}

/** Puts each corner 1 cm above the road at its own place along it. False: the road is on the ground there and the hole stays flat. */
function layOn(shape: BufferGeometry, hole: Hole, road: Road, bridges: readonly Bridge[]): boolean {
  const metresOf = metresOfHole(hole, road)
  const position = shape.getAttribute('position')
  const metres = Array.from({ length: position.count }, (_, i) => metresOf(position.getX(i), position.getZ(i)))
  // The road is drawn in parts of up to 1 m, so its raised part can start up to 1 m before the road leaves the ground
  if (!metres.some((at) => [at - 1, at, at + 1].some((near) => topAt(road, bridges, near) > 0))) return false
  metres.forEach((at, i) => position.setY(i, topAt(road, bridges, at) + 0.01))
  shape.computeBoundingSphere()
  return true
}

/** Whether a hole can be on this road: all of it has to be on the road, so its middle is close to the line. */
function canReach(road: Road, hole: Hole): boolean {
  const size = HOLES.get(hole.asset)
  if (!size || !(lengthOf(road) > 0)) return false
  const limit = road.width / 2 + Math.hypot(size.length, size.width) / 2
  return distanceToRoad([hole.x, hole.z], lineOf(road.points), limit + 1) <= limit
}

/** A hole with an unknown name is not here: it is a red box among the things. */
function createHoles(scene: Object3D, shapes: Models['shapes']) {
  const painted = new MeshLambertMaterial({ color: '#26221f', ...LOOK, ...FLAT })
  const raised = new MeshLambertMaterial({ color: '#26221f', ...LOOK, ...towardCamera(1) })
  let parts = new Map<Hole, Mesh>()

  const meshOf = (hole: Hole, lid: BufferGeometry, roads: readonly Road[], bridges: readonly Bridge[]) => {
    const shape = lid.clone().rotateY(hole.turn).translate(hole.x, 0, hole.z)
    const road = roadOfHole(hole, roads, bridges)
    const isRaised = road !== undefined && layOn(shape, hole, road, bridges)
    const mesh = new Mesh(shape, isRaised ? raised : painted)
    mesh.name = `hole:${hole.id}`
    mesh.renderOrder = isRaised ? 0 : ORDER.hole
    scene.add(mesh)
    return mesh
  }

  const update = ({ holes, roads }: MapFile, bridges: readonly Bridge[], changed: readonly Road[], raisedRoads: number) => {
    // Nearer than every raised road, or the road hides its own hole
    raised.polygonOffsetUnits = -(raisedRoads + 1)
    const next = new Map<Hole, Mesh>()
    for (const hole of holes) {
      const lid = shapes.get(`${hole.asset}_Lid`)
      if (!lid) continue
      const old = parts.get(hole)
      next.set(hole, old && !changed.some((road) => canReach(road, hole)) ? old : meshOf(hole, lid, roads, bridges))
    }
    for (const [hole, mesh] of parts) {
      if (next.get(hole) === mesh) continue
      mesh.removeFromParent()
      mesh.geometry.dispose()
    }
    parts = next
  }
  return { update, shared: [painted, raised] }
}

// -- Things --

type Thing = { name: string; x: number; z: number; turn: number; scale: number; seed: number }
/** What one object, wall, unknown hole or unknown grass square has in the batch. */
type Source = { id?: string; things: () => Thing[] }

/** An unknown name is a red box. */
const thing = (name: string, x: number, z: number, turn: number, scale = 1, seed = 0): Thing => ({ name, x, z, turn, scale, seed })

function wallThings(wall: Wall): Thing[] {
  const places = placesOf(wall)
  const piece = (name: string, at: number) => thing(`${wall.asset}_${name}`, places[at].x, places[at].z, places[at].turn)
  return [...wall.pieces.map(piece), piece('End_Start', 0), piece('End_Finish', wall.pieces.length)]
}

/** By the object of the map that they come from: an id can be there two times. */
function sourcesOf({ objects, walls, holes, grass = [] }: MapFile, models: Models): Map<object, Source> {
  const sources = new Map<object, Source>()
  for (const object of objects) sources.set(object, { id: object.id, things: () => [thing(object.asset, object.x, object.z, object.turn, object.scale, object.seed)] })
  for (const wall of walls) sources.set(wall, { id: wall.id, things: () => wallThings(wall) })
  for (const { asset, plates } of grass) {
    if (models.plates.has(asset)) continue
    for (const square of plates) sources.set(square, { things: () => [thing('', (square[0] + 0.5) * GRASS_SIZE, (square[1] + 0.5) * GRASS_SIZE, 0)] })
  }
  for (const hole of holes) {
    if (!models.shapes.has(`${hole.asset}_Lid`)) sources.set(hole, { id: hole.id, things: () => [thing('', hole.x, hole.z, hole.turn)] })
  }
  return sources
}

function redBox(): BufferGeometry {
  const box = new BoxGeometry(1, 1, 1).translate(0, 0.5, 0).deleteAttribute('normal').deleteAttribute('uv')
  const red = new Color('#d21f1f')
  const colour = Array.from({ length: box.getAttribute('position').count }, () => [red.r, red.g, red.b]).flat()
  return box.setAttribute('color', new BufferAttribute(new Float32Array(colour), 3))
}

/** One mesh for all objects and walls, with one shape for each name. A plant has one for each name and seed. */
function createThings(scene: Object3D, models: Models, name = 'things') {
  let batch: BatchedMesh | undefined
  const shapeIds = new Map<string, number>() // a shape stays in the batch until the end
  const placed = new Map<object, number[]>() // the instances of each source
  const ids: (string | undefined)[] = [] // by instance

  /** The batch with room for `count` more instances and these shapes. */
  const withRoom = (count: number, shapes: readonly BufferGeometry[]): BatchedMesh => {
    const vertices = shapes.reduce((sum, shape) => sum + shape.getAttribute('position').count, 0)
    const indices = shapes.reduce((sum, shape) => sum + (shape.index?.count ?? 0), 0)
    if (!batch) {
      batch = new BatchedMesh(count, vertices, indices, new MeshLambertMaterial({ vertexColors: true, ...LOOK }))
      batch.name = name
      batch.sortObjects = false
      scene.add(batch)
      return batch
    }
    // At least twice the size, so that a long stroke does not copy the batch at each step
    const grown = (size: number, unused: number, more: number) => (more > unused ? Math.max(2 * size, size - unused + more) : size)
    const free = batch.maxInstanceCount - batch.instanceCount
    // Even to the same size it makes the textures again
    if (count > free) batch.setInstanceCount(grown(batch.maxInstanceCount, free, count))
    if (vertices > batch.unusedVertexCount || indices > batch.unusedIndexCount) {
      batch.setGeometrySize(grown(batch.geometry.getAttribute('position').count, batch.unusedVertexCount, vertices), grown(batch.geometry.index?.count ?? 0, batch.unusedIndexCount, indices))
    }
    return batch
  }

  const add = (sources: readonly [object, Source][]) => {
    const shapes = new Map<string, BufferGeometry>() // the ones that are not in the batch yet
    const added = sources.map(([source, { id, things }]) => ({
      source,
      id,
      things: things().map((item) => {
        const isPlant = models.plants.has(item.name)
        // A map with a bad seed still opens, and it must not build one shape for each object
        const seed = Math.abs(Math.trunc(item.seed)) % SEEDS
        const key = isPlant ? `${item.name} ${seed}` : item.name
        if (!shapeIds.has(key) && !shapes.has(key)) shapes.set(key, isPlant ? plant(models.kit, item.name, { seed }).deleteAttribute('_sway') : (models.shapes.get(item.name) ?? redBox()))
        // The red box of an unknown name is 1 m: the scale of the map is for a model that is not there
        return { ...item, key, scale: isPlant || models.shapes.has(item.name) ? item.scale : 1 }
      }),
    }))
    const into = withRoom(added.reduce((sum, { things }) => sum + things.length, 0), [...shapes.values()])
    for (const [key, shape] of shapes) shapeIds.set(key, into.addGeometry(shape))
    const matrix = new Matrix4(), at = new Vector3(), turned = new Quaternion(), size = new Vector3()
    for (const { source, id, things } of added) {
      placed.set(source, things.map(({ key, x, z, turn, scale }) => {
        const instance = into.addInstance(shapeIds.get(key) ?? 0)
        into.setMatrixAt(instance, matrix.compose(at.set(x, 0, z), turned.setFromAxisAngle(UP, turn), size.setScalar(scale)))
        ids[instance] = id
        return instance
      }))
    }
  }

  const update = (sources: ReadonlyMap<object, Source>) => {
    let removed = false
    for (const [source, instances] of placed) {
      if (sources.has(source)) continue
      for (const instance of instances) {
        batch?.deleteInstance(instance)
        ids[instance] = undefined
      }
      placed.delete(source)
      removed = true
    }
    const fresh = [...sources].filter(([source]) => !placed.has(source))
    if (fresh.length) add(fresh)
    if (batch && (removed || fresh.length)) {
      // Three.js keeps these from before the change, for a ray and for the camera
      batch.boundingSphere = null
      batch.boundingBox = null
    }
  }
  return { update, thingAt: (instance: number) => ids[instance] }
}

// -- Gates and home --

function createGates(scene: Object3D) {
  const material = new MeshLambertMaterial({ color: '#d9822b' })
  const post = new BoxGeometry(GATE_THICK, GATE_HEIGHT, GATE_THICK)
  let parts = new Map<Gate, { frame: Group; beam: BufferGeometry }>()

  const partOf = ({ id, x, z, height, turn, width }: Gate) => {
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
    scene.add(frame.add(...posts, beam))
    return { frame, beam: beam.geometry }
  }

  const update = (gates: readonly Gate[]) => {
    const next = new Map(gates.map((gate) => [gate, parts.get(gate) ?? partOf(gate)]))
    for (const [gate, { frame, beam }] of parts) {
      if (next.has(gate)) continue
      frame.removeFromParent()
      beam.dispose()
    }
    parts = next
  }
  return { update, shared: [material, post] }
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

// -- The thing at the mouse --

const HALF = { transparent: true, opacity: 0.5, forceSinglePass: true }

/** Built as a placed thing is, so both are in the same place. It has its own batch and materials, and its own names, so no click finds it. */
function createGhost(scene: Scene, models: Models) {
  const root = new Group()
  root.name = 'ghost'
  scene.add(root)
  const things = createThings(root, models, 'ghost-things')
  const holes = createHoles(root, models.shapes)
  const gates = createGates(root)
  // Half clear things are drawn after the depth plane, so a flat hole is tested against it and pulled in front of it
  Object.assign(holes.shared[0], { depthTest: true }, towardCamera(4))

  const show = (thing: Found | undefined, { roads }: MapFile, bridges: readonly Bridge[], raised: number) => {
    const only: MapFile = { version: 1, id: '', roads, gates: [], objects: thing?.kind === 'object' ? [thing.value] : [], walls: thing?.kind === 'wall' ? [thing.value] : [], holes: thing?.kind === 'hole' ? [thing.value] : [] }
    things.update(sourcesOf(only, models))
    holes.update(only, bridges, [], raised)
    gates.update(thing?.kind === 'gate' ? [thing.value] : [])
    root.traverse((object) => {
      if (object instanceof Mesh) for (const material of [object.material].flat()) Object.assign(material, HALF)
    })
  }
  return { show, shared: [...holes.shared, ...gates.shared] }
}

// -- Free the graphics card --

function freeAll(roots: readonly Object3D[], shared: readonly (BufferGeometry | Material)[]) {
  const owned = new Set(shared)
  for (const root of roots) {
    root.traverse((object) => {
      if (!(object instanceof Mesh)) return
      for (const material of [object.material].flat()) owned.add(material)
      if (object instanceof BatchedMesh || object instanceof InstancedMesh) object.dispose()
      // A BatchedMesh frees its geometry by itself
      if (!(object instanceof BatchedMesh)) owned.add(object.geometry)
    })
  }
  for (const one of owned) one.dispose()
}
