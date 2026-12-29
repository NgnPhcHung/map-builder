// The map as a Three.js scene, seen from above. It needs no canvas, so the tests build it in Node.
import { BatchedMesh, BoxGeometry, BufferAttribute, BufferGeometry, Color, CustomBlending, DirectionalLight, DoubleSide, Float32BufferAttribute, Group, HemisphereLight, InstancedMesh, Material, Matrix4, Mesh, MeshBasicMaterial, MeshLambertMaterial, Object3D, OneFactor, PlaneGeometry, Quaternion, Scene, SRGBColorSpace, Texture, Vector3 } from 'three'
import type { MeshLambertMaterialParameters } from 'three'
import { LineMaterial } from 'three/addons/lines/LineMaterial.js'
import { LineSegments2 } from 'three/addons/lines/LineSegments2.js'
import { LineSegmentsGeometry } from 'three/addons/lines/LineSegmentsGeometry.js'
import { GATE_COLOUR, GRASS, GRASS_SIZE, HOLES, ROAD_COLOURS } from './assets.ts'
import type { GrassKind } from './assets.ts'
import type { Bridge } from './bridges.ts'
import { distanceToRoad, lineOf } from './curve.ts'
import type { Box, Point } from './curve.ts'
import { FLAT as NO_LAND, groundOf, LAND_STEP } from './ground.ts'
import type { Ground } from './ground.ts'
import { hasHeights } from './heights.ts'
import { SEEDS } from './items.ts'
import type { Found } from './items.ts'
import { LIMITS } from './map-file.ts'
import type { Garage, Gate, Grass, Hole, MapFile, Road, Wall } from './map-file.ts'
import type { Models } from './models.ts'
import type { Loaded } from './picture-store.ts'
import { toWorld } from './picture.ts'
import type { Size } from './picture.ts'
import { plant } from './plant.ts'
import { edgesOf, lengthOf, metresOfHole, nearestOn, roadMesh, roadOfHole, topAt } from './road-shape.ts'
import type { Colour, Point3, RoadMesh } from './road-shape.ts'
import { createLand, FLAT, halfOf, ORDER, PAPER } from './scene-land.ts'
import { areaOf, distanceToShape, placesOf } from './walls.ts'
import type { Shape } from './walls.ts'

export type MapScene = {
  scene: Scene
  /** Changes only what is different. */
  update: (map: MapFile, bridges: readonly Bridge[]) => void
  /** Before each picture. `pixels`: CSS pixels for a metre. The dots of the board keep their size on the screen, the arrows of the gates a least size. */
  fit: (pixels: number) => void
  /** The screenshot that is traced: none when it is removed or hidden. To be called as soon as it changes. */
  picture: (loaded: Loaded<Size> | undefined) => void
  /** The thing a click would place, half clear. Nothing takes it away. A click does not see it. */
  ghost: (thing: Found | undefined) => void
  /** The id of the object, wall or unknown hole behind an instance of the batch 'things'. */
  thingAt: (batchId: number) => string | undefined
  dispose: () => void
}

// The models of the game have no normals
const LOOK = { flatShading: true, side: DoubleSide }

const GATE_HEIGHT = 5
const GATE_THICK = 0.3
// The floor of the garage is 0.1 mm below 0 in the model, so the invisible plane would hide it
const HOME_LIFT = 0.005
const UP = new Vector3(0, 1, 0)

const PAINT = '#ece9df'
const SIDE = '#8b8173'
// The edge lines of a raised road, both easy to see on the white board
const EDGE_LEVEL = '#141518', EDGE_SLOPE = '#8d939c'
const EDGE_LIFT = 0.05
// Metres above the land beside it: only so high has a road edge lines on hills. Less is how the land meets a road that follows it
const RAISED = 0.2
const ARROW_COLOUR = '#7b1fa2'
const ARROW_LENGTH = 4 // metres
const ARROW_PIXELS = 24 // at least so long on the screen, so that the way is read from far away
// Flat greens for the painted grass
const HIGH_GRASS = '#8fc05a', MIX_GRASS = '#a9cf72', LOW_GRASS = '#c3dd92'
const GRASS_COLOURS: Record<GrassKind, string> = { Field_High: HIGH_GRASS, Plate_High: HIGH_GRASS, Field_Mix: MIX_GRASS, Plate_Mix: MIX_GRASS, Field_Low: LOW_GRASS, Plate_Low: LOW_GRASS }

export function buildScene(map: MapFile, bridges: readonly Bridge[], models: Models): MapScene {
  const scene = new Scene()
  scene.background = new Color(PAPER)
  // From the south-west, as in the game
  const sun = new DirectionalLight('#ffe4c4', 2.6)
  sun.position.set(-41, 37.5, 50)
  scene.add(sun, new HemisphereLight('#dfe9f5', '#8a7d66', 1.6))
  const land = createLand(scene, map)
  const shot = createShot(scene)
  let corners: Point[] = [] // of the screenshot on the ground

  const grass = createGrass(scene)
  const roads = createRoads(scene)
  const holes = createHoles(scene, models.shapes)
  const things = createThings(scene, models)
  const gates = createGates(scene)
  const home = homeOf(models.home)
  const ghost = createGhost(scene, models)

  let shown = { map, bridges, raised: 0, ground: groundOf(map) }
  // A map is never changed in place: what is the same object as before is left as it is
  const update = (map: MapFile, bridges: readonly Bridge[]) => {
    const ground = groundOf(map)
    const moved = land.update(map, ground, corners)
    const { changed, raised } = roads.update(map.roads, bridges, ground, moved)
    holes.update(map, bridges, changed, raised, ground, moved)
    shown = { map, bridges, raised, ground }
    things.update(sourcesOf(map, models), ground, moved)
    grass.update(map.grass)
    gates.update(map.gates, ground)
    if (map.garage) scene.add(standAt(home, map.garage))
    else home.removeFromParent()
  }
  update(map, bridges)

  const picture = (loaded: Loaded<Size> | undefined) => {
    shot.update(loaded)
    corners = loaded?.shown ? cornersOf(loaded) : []
    land.update(shown.map, shown.ground, corners)
  }

  const dispose = () => {
    // Frees the texture of the screenshot
    shot.update(undefined)
    freeAll([scene, home, ghost.home], [...shot.shared, ...grass.shared, ...roads.shared(), ...holes.shared, ...gates.shared, ...ghost.shared, ...land.shared()])
  }
  const fit = (pixels: number) => {
    land.fit(pixels)
    gates.fit(pixels)
    ghost.fit(pixels)
  }
  return { scene, update, fit, picture, ghost: (thing) => ghost.show(thing, shown.map, shown.bridges, shown.raised, shown.ground), thingAt: things.thingAt, dispose }
}

// -- Screenshot --

const cornersOf = ({ place, image: { width, height } }: Loaded<Size>): Point[] =>
  [[0, 0], [width, 0], [0, height], [width, height]].map(([x, y]) => toWorld(place, { width, height }, [x, y]))

/** The screenshot that is traced, flat on the ground. */
function createShot(scene: Scene) {
  const plane = new PlaneGeometry(1, 1).rotateX(-Math.PI / 2)
  // An ImageBitmap ignores flipY, so the first row of the image is put at the north by hand
  plane.setAttribute('uv', new Float32BufferAttribute([0, 0, 1, 0, 0, 1, 1, 1], 2))
  // Half clear, but with the other flat parts in the opaque list. The alpha of the canvas stays full
  const material = new MeshBasicMaterial({ ...FLAT, blending: CustomBlending, blendSrcAlpha: OneFactor })
  const mesh = new Mesh(plane, material)
  mesh.name = 'picture'
  mesh.renderOrder = ORDER.picture
  // Three.js sets no flip for an ImageBitmap. One that is too big for the card is drawn small into a canvas, which would take the flip of the texture before
  mesh.onBeforeRender = (renderer) => renderer.state.pixelStorei(renderer.getContext().UNPACK_FLIP_Y_WEBGL, false)
  let texture: Texture<Size> | undefined

  const textureOf = (image: Size) => {
    const made = new Texture(image)
    made.flipY = false
    made.colorSpace = SRGBColorSpace
    made.needsUpdate = true
    return made
  }

  const update = (loaded: Loaded<Size> | undefined) => {
    const image = loaded?.shown ? loaded.image : undefined
    if (image !== texture?.image) {
      // The old image is closed now: its texture goes before the next picture is drawn
      texture?.dispose()
      texture = image && textureOf(image)
      material.map = texture ?? null
      material.needsUpdate = true
    }
    if (!loaded?.shown) return void mesh.removeFromParent()
    const { place: { x, z, scale, turn }, image: { width, height }, opacity } = loaded
    material.opacity = opacity
    mesh.position.set(x, 0, z)
    mesh.rotation.y = turn
    mesh.scale.set(width * scale, 1, height * scale)
    scene.add(mesh)
  }
  return { update, shared: [plane, material] }
}

// -- Painted grass --

/** Each square in the flat colour of its kind. An unknown kind also has a red box, from `sourcesOf`. */
function createGrass(scene: Scene) {
  const plane = new PlaneGeometry(GRASS_SIZE, GRASS_SIZE).rotateX(-Math.PI / 2)
  const material = new MeshBasicMaterial(FLAT)
  let shown: MapFile['grass']
  let mesh: InstancedMesh | undefined

  const of = (grass: readonly Grass[], count: number) => {
    const made = new InstancedMesh(plane, material, count)
    const matrix = new Matrix4(), colour = new Color()
    let i = 0
    for (const { asset, plates } of grass) {
      colour.set(GRASS_COLOURS[GRASS.get(asset) ?? 'Field_Low'])
      for (const [column, row] of plates) {
        made.setMatrixAt(i, matrix.makeTranslation((column + 0.5) * GRASS_SIZE, 0, (row + 0.5) * GRASS_SIZE))
        made.setColorAt(i++, colour)
      }
    }
    made.name = 'grass-ground'
    made.renderOrder = ORDER.grass
    return made
  }
  const update = (grass: MapFile['grass']) => {
    if (grass === shown) return
    shown = grass
    mesh?.removeFromParent()
    mesh?.dispose()
    const count = grass?.reduce((sum, { plates }) => sum + plates.length, 0) ?? 0
    mesh = grass && count ? of(grass, count) : undefined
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

const around = ({ minX, maxX, minZ, maxZ }: Box, by: number): Box => ({ minX: minX - by, maxX: maxX + by, minZ: minZ - by, maxZ: maxZ + by })
const atPoint = (x: number, z: number): Box => ({ minX: x, maxX: x, minZ: z, maxZ: z })

/** Whether the land under a box changed. */
type Moved = (box: Box) => boolean

/** Whether the land changed under any part of the road, or close beside it. */
const movedUnder = ({ points, width }: Road, moved: Moved) => lineOf(points).chunks.some((chunk) => moved(around(chunk, halfOf(width) + 2 * LAND_STEP)))

/** Whether two roads can share a place. */
function canTouch(one: Road, two: Road): boolean {
  const a = around(lineOf(one.points), halfOf(one.width)), b = around(lineOf(two.points), halfOf(two.width))
  return a.minX <= b.maxX && a.maxX >= b.minX && a.minZ <= b.maxZ && a.maxZ >= b.minZ
}

// A road without heights and bridges lies on the land: it has no edge lines
const canHaveEdges = (road: Road, bridges: readonly Bridge[]) => hasHeights(road.points) || bridges.some((bridge) => bridge.road === road.id)

// position and level: of the triangles, to see whether a change of the land moved the road. beside: the roads that its edges were cut by
type RoadPart = { own: string; at: number; position: Float32Array; level: number; flat?: Mesh; deck?: Mesh; edges?: LineSegments2; beside?: (RoadPart | undefined)[] }

// Seen from straight above a road is one colour at every slope, or a slope looks like a fault. All of it is lit as a level road is
function lightAsLevel(shader: { fragmentShader: string }) {
  shader.fragmentShader = shader.fragmentShader.replace('#include <normal_fragment_begin>', '#include <normal_fragment_begin>\nnormal = normalize(mat3(viewMatrix) * vec3(0.0, 1.0, 0.0));')
}

const roadMaterial = (depth: MeshLambertMaterialParameters) => Object.assign(new MeshLambertMaterial({ vertexColors: true, ...LOOK, ...depth }), { onBeforeCompile: lightAsLevel })

function createRoads(scene: Scene) {
  const painted = roadMaterial(FLAT)
  // One for each step of the depth offset, kept until the end: a disposed material can make the card compile its shader again
  const steps: MeshLambertMaterial[] = []
  const stepAt = (i: number) => (steps[i] ??= roadMaterial(towardCamera(i + 1)))
  // 2 CSS pixels. Pulled to the camera as the decks are: else a steep ramp hides the inner half of its own edges
  const lined = new LineMaterial({ vertexColors: true, linewidth: 2, ...towardCamera(0) })
  let parts = new Map<Road, RoadPart>()

  /**
   * Without shadows a bridge looks like a flat crossing: a line on both edges where the road is above the land beside it, dark where it is level and light where it climbs.
   * `beside`: the roads that can cross it. An edge does not cross one at the same height.
   */
  const edgesFor = (road: Road, bridges: readonly Bridge[], ground: Ground, beside: readonly Road[]) => {
    const level = linear(EDGE_LEVEL), slope = linear(EDGE_SLOPE)
    const places: number[] = [], colours: number[] = []
    const isInside = (x: number, y: number, z: number) =>
      beside.some((other) => {
        const found = nearestOn([x, z], lineOf(other.points), halfOf(other.width) - 0.05)
        return found !== undefined && Math.abs(topAt(other, bridges, found.metres, ground) + EDGE_LIFT - y) < RAISED
      })
    const isOnLand = ([x, , z]: Point3) => ground.landAt(x, z) !== 0
    // The same places without the land: what the points and the bridge of the road lift
    const lifted = edgesOf(road, bridges, EDGE_LIFT, NO_LAND)
    edgesOf(road, bridges, EDGE_LIFT, ground).forEach((line, side) => {
      // Without land under it, a height of the road's own is enough: the smoothed base can be some millimetres up where the road has none
      const isRaised = (i: number) => {
        const [x, y, z] = line[i]
        const land = ground.landAt(x, z)
        return y - EDGE_LIFT - land > RAISED || (land === 0 && lifted[side][i][1] !== EDGE_LIFT)
      }
      line.slice(1).forEach((to, i) => {
        const from = line[i]
        if (!isRaised(i) && !isRaised(i + 1)) return
        if (isInside((from[0] + to[0]) / 2, (from[1] + to[1]) / 2, (from[2] + to[2]) / 2)) return
        // Land that is not flat moves a level road by some millimetres from one piece to the next
        const even = isOnLand(from) || isOnLand(to) ? 0.01 : 1e-6
        const colour = Math.abs(from[1] - to[1]) < even ? level : slope
        places.push(...from, ...to)
        colours.push(...colour, ...colour)
      })
    })
    if (!places.length) return
    const edges = new LineSegments2(new LineSegmentsGeometry().setPositions(places).setColors(colours), lined)
    edges.name = `edges:${road.id}`
    edges.renderOrder = ORDER.edge
    scene.add(edges)
    return edges
  }

  const shapeOf = (road: Road, bridges: readonly Bridge[], ground: Ground) =>
    roadMesh(road, bridges, { road: linear(ROAD_COLOURS[road.surface]), paint: linear(PAINT), side: linear(SIDE) }, ground)

  const sameShape = (part: RoadPart, { position, flat }: RoadMesh) =>
    part.level === flat.length && part.position.length === position.length && position.every((value, i) => Math.fround(value) === part.position[i])

  const partOf = (road: Road, shape: RoadMesh, own: string, at: number): RoadPart => {
    const corners = new Float32Array(shape.position)
    const position = new BufferAttribute(corners, 3)
    const color = new BufferAttribute(new Float32Array(shape.color), 3)
    const meshOf = (name: string, corners: number[]) => {
      if (!corners.length) return
      const geometry = new BufferGeometry().setAttribute('position', position).setAttribute('color', color).setIndex(new BufferAttribute(new Uint32Array(corners), 1))
      const mesh = new Mesh(geometry, painted)
      mesh.name = `road:${road.id}:${name}`
      scene.add(mesh)
      return mesh
    }
    return { own, at, position: corners, level: shape.flat.length, flat: meshOf('flat', shape.flat), deck: meshOf('raised', shape.raised) }
  }

  const drop = (mesh: Mesh | undefined) => {
    mesh?.removeFromParent()
    mesh?.geometry.dispose()
  }

  /** Returns the roads that were made again, came, went or moved in the list, old and new: the holes look at them. */
  const update = (roads: readonly Road[], bridges: readonly Bridge[], ground: Ground, moved: Moved) => {
    const changed: Road[] = []
    const next = new Map<Road, RoadPart>()
    let raised = 0
    roads.forEach((road, at) => {
      const own = JSON.stringify(bridges.filter((bridge) => bridge.road === road.id))
      const old = parts.get(road)
      let part = old?.own === own ? old : undefined
      // The land under it can change with the paint or with another road: its triangles are calculated again and compared
      if (!part || movedUnder(road, moved)) {
        const shape = shapeOf(road, bridges, ground)
        if (!part || !sameShape(part, shape)) part = partOf(road, shape, own, at)
      }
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
      for (const mesh of [part.flat, part.deck, part.edges]) drop(mesh)
    }
    parts = next

    // The edges again only where this road, a road that crosses it or the land beside it changed
    for (const [road, part] of next) {
      if (!canHaveEdges(road, bridges)) continue
      const beside = roads.filter((other) => other !== road && canTouch(road, other))
      const now = beside.map((other) => next.get(other))
      if (part.beside?.length === now.length && now.every((one, i) => one === part.beside?.[i]) && !movedUnder(road, moved)) continue
      part.beside = now
      drop(part.edges)
      part.edges = edgesFor(road, bridges, ground, beside)
    }
    return { changed, raised }
  }
  return { update, shared: () => [painted, lined, ...steps] }
}

/** Puts each corner 1 cm above the road at its own place along it. False: the road is on the ground there and the hole stays flat. */
function layOn(shape: BufferGeometry, hole: Hole, road: Road, bridges: readonly Bridge[], ground: Ground): boolean {
  const metresOf = metresOfHole(hole, road)
  const position = shape.getAttribute('position')
  const metres = Array.from({ length: position.count }, (_, i) => metresOf(position.getX(i), position.getZ(i)))
  // The road is drawn in parts of up to 1 m, so its raised part can start up to 1 m before the road leaves the ground
  if (!metres.some((at) => [at - 1, at, at + 1].some((near) => topAt(road, bridges, near, ground) !== 0))) return false
  metres.forEach((at, i) => position.setY(i, topAt(road, bridges, at, ground) + 0.01))
  shape.computeBoundingSphere()
  return true
}

/** A hole off every road lies on the land. False: the land is at 0 there and it stays flat. */
function standOn(shape: BufferGeometry, ground: Ground): boolean {
  const position = shape.getAttribute('position')
  const heights = Array.from({ length: position.count }, (_, i) => ground.landAt(position.getX(i), position.getZ(i)))
  if (heights.every((height) => height === 0)) return false
  heights.forEach((height, i) => position.setY(i, height + 0.01))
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

  const meshOf = (hole: Hole, lid: BufferGeometry, roads: readonly Road[], bridges: readonly Bridge[], ground: Ground) => {
    const shape = lid.clone().rotateY(hole.turn).translate(hole.x, 0, hole.z)
    const road = roadOfHole(hole, roads, bridges, ground)
    const isRaised = road ? layOn(shape, hole, road, bridges, ground) : standOn(shape, ground)
    const mesh = new Mesh(shape, isRaised ? raised : painted)
    mesh.name = `hole:${hole.id}`
    mesh.renderOrder = isRaised ? 0 : ORDER.hole
    scene.add(mesh)
    return mesh
  }

  const update = ({ holes, roads }: MapFile, bridges: readonly Bridge[], changed: readonly Road[], raisedRoads: number, ground: Ground, moved: Moved) => {
    // Nearer than every raised road, or the road hides its own hole
    raised.polygonOffsetUnits = -(raisedRoads + 1)
    const next = new Map<Hole, Mesh>()
    for (const hole of holes) {
      const lid = shapes.get(`${hole.asset}_Lid`)
      if (!lid) continue
      const old = parts.get(hole)
      const stays = old && !changed.some((road) => canReach(road, hole)) && !moved(around(atPoint(hole.x, hole.z), 2 * LAND_STEP))
      next.set(hole, stays ? old : meshOf(hole, lid, roads, bridges, ground))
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

// footprint: of a wall piece, which stands at the lowest land under it
type Thing = { name: string; x: number; z: number; turn: number; scale: number; seed: number; footprint?: Shape }
/** What one object, wall, unknown hole or unknown grass square has in the batch. */
type Source = { id?: string; things: () => Thing[] }

/** An unknown name is a red box. */
const thing = (name: string, x: number, z: number, turn: number, scale = 1, seed = 0): Thing => ({ name, x, z, turn, scale, seed })

function wallThings(wall: Wall): Thing[] {
  const places = placesOf(wall)
  // The shapes are the start end, the pieces and the finish end
  const { shapes } = areaOf(wall)
  const piece = (name: string, at: number, shape: number): Thing => ({ ...thing(`${wall.asset}_${name}`, places[at].x, places[at].z, places[at].turn), footprint: shapes[shape] })
  return [...wall.pieces.map((name, i) => piece(name, i, i + 1)), piece('End_Start', 0, 0), piece('End_Finish', wall.pieces.length, shapes.length - 1)]
}

/** Along its sides every half metre, and at the corners of the land inside it. */
function lowestUnder(shape: Shape, ground: Ground): number {
  let lowest = Infinity
  const look = (x: number, z: number) => {
    lowest = Math.min(lowest, ground.landAt(x, z))
  }
  shape.points.forEach(([x, z], i) => {
    const [toX, toZ] = shape.points[(i + 1) % shape.points.length]
    const steps = Math.ceil(Math.hypot(toX - x, toZ - z) / 0.5)
    for (let k = 0; k < steps; k++) look(x + (k / steps) * (toX - x), z + (k / steps) * (toZ - z))
  })
  for (let x = Math.ceil(shape.minX / LAND_STEP) * LAND_STEP; x <= shape.maxX; x += LAND_STEP) {
    for (let z = Math.ceil(shape.minZ / LAND_STEP) * LAND_STEP; z <= shape.maxZ; z += LAND_STEP) if (distanceToShape([x, z], shape) === 0) look(x, z)
  }
  return lowest
}

const standsAt = ({ x, z, footprint }: Thing, ground: Ground) => (ground.isFlat ? 0 : footprint ? lowestUnder(footprint, ground) : ground.landAt(x, z))

/** By the object of the map that they come from: an id can be there two times. */
function sourcesOf({ objects, walls, holes, grass = [] }: MapFile, models: Models): Map<object, Source> {
  const sources = new Map<object, Source>()
  for (const object of objects) sources.set(object, { id: object.id, things: () => [thing(object.asset, object.x, object.z, object.turn, object.scale, object.seed)] })
  for (const wall of walls) sources.set(wall, { id: wall.id, things: () => wallThings(wall) })
  for (const { asset, plates } of grass) {
    if (GRASS.has(asset)) continue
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
  const placed = new Map<object, { instances: number[]; things: Thing[] }>() // by source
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

  const add = (sources: readonly [object, Source][], ground: Ground) => {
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
      const instances = things.map((item) => {
        const instance = into.addInstance(shapeIds.get(item.key) ?? 0)
        into.setMatrixAt(instance, matrix.compose(at.set(item.x, standsAt(item, ground), item.z), turned.setFromAxisAngle(UP, item.turn), size.setScalar(item.scale)))
        ids[instance] = id
        return instance
      })
      placed.set(source, { instances, things })
    }
  }

  const update = (sources: ReadonlyMap<object, Source>, ground: Ground, moved: Moved) => {
    let changed = false
    const matrix = new Matrix4()
    for (const [source, { instances, things }] of placed) {
      if (!sources.has(source)) {
        for (const instance of instances) {
          batch?.deleteInstance(instance)
          ids[instance] = undefined
        }
        placed.delete(source)
        changed = true
        continue
      }
      // What stays goes up and down with the land
      things.forEach((item, i) => {
        if (!batch || !moved(item.footprint ?? atPoint(item.x, item.z))) return
        batch.getMatrixAt(instances[i], matrix)
        batch.setMatrixAt(instances[i], matrix.setPosition(item.x, standsAt(item, ground), item.z))
        changed = true
      })
    }
    const fresh = [...sources].filter(([source]) => !placed.has(source))
    if (fresh.length) add(fresh, ground)
    if (batch && (changed || fresh.length)) {
      // Three.js keeps these from before the change, for a ray and for the camera
      batch.boundingSphere = null
      batch.boundingBox = null
    }
  }
  return { update, thingAt: (instance: number) => ids[instance] }
}

// -- Gates and home --

type Corner = [x: number, z: number]

/** The corners of an arrow to +X, flat on the ground: its shaft as 2 triangles, then its head. */
const arrowOf = (tail: number, neck: number, tip: number, shaft: number, head: number): Corner[] =>
  [[tail, -shaft], [neck, -shaft], [neck, shaft], [tail, -shaft], [neck, shaft], [tail, shaft], [neck, -head], [tip, 0], [neck, head]]

/** A white rim first, then the arrow over it, so that it is seen on a dark road and on the white board. */
function arrowShape(): BufferGeometry {
  const rim = arrowOf(-2.25, 0.15, 2.4, 0.6, 1.7), arrow = arrowOf(-ARROW_LENGTH / 2, 0.4, ARROW_LENGTH / 2, 0.35, 1.2)
  const white = linear('#ffffff'), colour = linear(ARROW_COLOUR)
  return new BufferGeometry()
    .setAttribute('position', new Float32BufferAttribute([...rim, ...arrow].flatMap(([x, z]) => [x, 0, z]), 3))
    .setAttribute('color', new Float32BufferAttribute([...rim.flatMap(() => white), ...arrow.flatMap(() => colour)], 3))
}

/** A frame of 2 posts and a beam for each gate, and on the ground the way of riding. */
function createGates(scene: Object3D) {
  const material = new MeshLambertMaterial({ color: GATE_COLOUR })
  const post = new BoxGeometry(GATE_THICK, GATE_HEIGHT, GATE_THICK)
  const arrow = arrowShape()
  const painted = new MeshBasicMaterial({ vertexColors: true, side: DoubleSide, ...FLAT })
  let grown = 1 // of the arrows, seen from far away
  let parts = new Map<Gate, { frame: Group; beam: BufferGeometry; way: Mesh }>()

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
    const way = new Mesh(arrow, painted)
    way.name = 'arrow'
    way.renderOrder = ORDER.arrow
    way.scale.setScalar(grown)
    // Only a sign: a click goes through to what is under it
    way.raycast = () => {}
    scene.add(frame.add(...posts, beam, way))
    return { frame, beam: beam.geometry, way }
  }

  const update = (gates: readonly Gate[], ground: Ground) => {
    const next = new Map(gates.map((gate) => [gate, parts.get(gate) ?? partOf(gate)]))
    // The arrow is in the frame, so it goes with it
    for (const [{ x, z, height }, { frame }] of next) frame.position.y = height + ground.landAt(x, z)
    for (const [gate, { frame, beam }] of parts) {
      if (next.has(gate)) continue
      frame.removeFromParent()
      beam.dispose()
    }
    parts = next
  }
  const fit = (pixels: number) => {
    grown = Math.max(1, ARROW_PIXELS / (ARROW_LENGTH * pixels))
    for (const { way } of parts.values()) way.scale.setScalar(grown)
  }
  return { update, fit, shared: [material, post, arrow, painted] }
}

function homeOf(home: Group): Object3D {
  const copy = home.clone()
  copy.name = 'home'
  // The drive lies flat on the ground. Its material is also on the house, so it gets its own
  const drive = copy.getObjectByName('House_Drive')
  if (drive instanceof Mesh && drive.material instanceof Material) {
    drive.material = Object.assign(drive.material.clone(), FLAT)
    drive.renderOrder = ORDER.drive
  }
  return copy
}

/** The model has its door to -z, as a garage with turn 0. */
function standAt(home: Object3D, { x, z, turn }: Garage): Object3D {
  home.position.set(x, HOME_LIFT, z)
  home.rotation.y = Math.PI / 2 + turn
  return home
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
  // The house is one model, so its ghost is a copy, with materials of its own to be half clear
  const home = homeOf(models.home)
  home.name = 'ghost-home'
  home.traverse((part) => {
    if (part instanceof Mesh && part.material instanceof Material) part.material = part.material.clone()
  })
  // Half clear things are drawn after the depth plane, so a flat hole is tested against it and pulled in front of it
  Object.assign(holes.shared[0], { depthTest: true }, towardCamera(4))

  let on: Ground | undefined
  const show = (thing: Found | undefined, map: MapFile, bridges: readonly Bridge[], raised: number, ground: Ground) => {
    const { roads } = map
    const only: MapFile = { version: 1, id: '', roads, gates: [], objects: thing?.kind === 'object' ? [thing.value] : [], walls: thing?.kind === 'wall' ? [thing.value] : [], holes: thing?.kind === 'hole' ? [thing.value] : [] }
    // The ground of the whole map, not of this one thing. What stays is placed again only on another ground
    const isNew = ground !== on
    const moved = () => isNew
    on = ground
    things.update(sourcesOf(only, models), ground, moved)
    holes.update(only, bridges, [], raised, ground, moved)
    gates.update(thing?.kind === 'gate' ? [thing.value] : [], ground)
    if (thing?.kind === 'garage') {
      root.add(standAt(home, thing.value))
      // Above the hills that are there until the click. From straight above the height moves nothing
      home.position.y += LIMITS.height
    } else home.removeFromParent()
    root.traverse((object) => {
      if (object instanceof Mesh) for (const material of [object.material].flat()) Object.assign(material, HALF)
    })
  }
  return { show, fit: gates.fit, home, shared: [...holes.shared, ...gates.shared] }
}

// -- Free the graphics card --

function freeAll(roots: readonly Object3D[], shared: readonly (BufferGeometry | Material | Texture)[]) {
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
