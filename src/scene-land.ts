// The land of the picture: the flat board, and on it the hills with their colours by height and their contour lines.
import { AlwaysDepth, BufferAttribute, BufferGeometry, Color, CustomBlending, Mesh, MeshBasicMaterial, OneFactor, PlaneGeometry, ShaderMaterial } from 'three'
import type { IUniform, Material, Scene } from 'three'
import { GRASS_SIZE } from './assets.ts'
import { gridStep } from './camera.ts'
import { lineOf } from './curve.ts'
import type { Box, Point } from './curve.ts'
import { flatArea } from './garage.ts'
import { LAND_STEP, LAND_TILE, columnOf, keyOf, rowOf } from './ground.ts'
import type { Ground } from './ground.ts'
import { LIMITS } from './map-file.ts'
import type { MapFile } from './map-file.ts'
import { areaOf } from './walls.ts'

const SIDE = 200_000 // metres that a side has, and gets more
const NEAR = 10_000 // this near to a side, it gets more
/** How far a side is from 0 when its farthest thing is `far` away. */
const sideOf = (far: number) => SIDE * Math.max(1, Math.floor((far + NEAR) / SIDE) + 1)

// The flat parts and the hills are painted in this order without a look at the depth, then the depth of the board is written
export const ORDER = { ground: -1000, hills: -990, picture: -950, grass: -900, drive: -850, contours: -820, road: -800, hole: -600, depth: -500, clear: -450, edge: 500, arrow: 1000 }
// Opaque for Three.js: it paints these by renderOrder, before all that looks at the depth
export const FLAT = { depthWrite: false, depthTest: false }

// A wider gate or road is wrong in the map, which still opens: it must not make the land huge
export const halfOf = (width: number) => Math.min(Math.max(width, 0), LIMITS.width) / 2

/** Holds the garage and every object, wall, gate, road, grass square, land corner and hole, also one that lies off its road. */
export function landOf(map: MapFile, also: readonly Point[] = []): Box {
  const { objects, walls, gates, roads, holes, grass = [], land = [], garage } = map
  // The farthest things to each side
  const far = { minX: 0, maxX: 0, minZ: 0, maxZ: 0 }
  const hold = (minX: number, maxX: number, minZ: number, maxZ: number) => {
    far.minX = Math.min(far.minX, minX)
    far.maxX = Math.max(far.maxX, maxX)
    far.minZ = Math.min(far.minZ, minZ)
    far.maxZ = Math.max(far.maxZ, maxZ)
  }
  const point = (x: number, z: number) => hold(x, x, z, z)

  for (const { x, z } of objects) point(x, z)
  for (const { x, z } of holes) point(x, z)
  for (const [x, z] of also) point(x, z)
  if (garage) {
    const { minX, maxX, minZ, maxZ } = flatArea(garage)
    hold(minX, maxX, minZ, maxZ)
  }
  for (const { x, z, width } of gates) hold(x - halfOf(width), x + halfOf(width), z - halfOf(width), z + halfOf(width))
  for (const wall of walls) {
    const { minX, maxX, minZ, maxZ } = areaOf(wall)
    hold(minX, maxX, minZ, maxZ)
  }
  for (const { points, width } of roads) {
    // The curve, not its points: it can swing out past them
    const { minX, maxX, minZ, maxZ } = lineOf(points)
    const half = halfOf(width)
    hold(minX - half, maxX + half, minZ - half, maxZ + half)
  }
  for (const { plates } of grass) {
    for (const [column, row] of plates) hold(column * GRASS_SIZE, (column + 1) * GRASS_SIZE, row * GRASS_SIZE, (row + 1) * GRASS_SIZE)
  }
  for (const [column, row] of land) point(column * LAND_STEP, row * LAND_STEP)
  return { minX: -sideOf(-far.minX), maxX: sideOf(far.maxX), minZ: -sideOf(-far.minZ), maxZ: sideOf(far.maxZ) }
}

// -- The flat board --

// The dots are in the paint of the board: no click finds them, and they stay as wide on the screen at each zoom.
// The board is huge, so only the part around the camera is drawn: a huge triangle has no precision for its dots
const BOARD_VERTEX = `
uniform float pixel;
varying vec2 place;
void main() {
  vec4 world = modelMatrix * vec4(position, 1.0);
  // Farther from the middle of the picture than any screen is wide
  float reach = 10000.0 * pixel;
  world.xz = clamp(world.xz, cameraPosition.xz - reach, cameraPosition.xz + reach);
  place = world.xz;
  gl_Position = projectionMatrix * viewMatrix * world;
}`
// The hills have the same dots as the board. A little to the side: with the middle of a dot on the middle of a pixel
// it would be 1 or 3 pixels wide, not 2. Not 0.05: at round zooms the dots sit on twentieths of a pixel
const IS_DOT = `
bool isDot( vec2 at ) {
  vec2 off = abs(at - apart * floor(at / apart + 0.5) - 0.013 * pixel);
  return max(off.x, off.y) < pixel;
}`
const BOARD_FRAGMENT = `
uniform vec3 paper, dots;
uniform float apart, pixel;
varying vec2 place;
${IS_DOT}
void main() {
  gl_FragColor = vec4(isDot(place) ? dots : paper, 1.0);
  #include <colorspace_fragment>
}`

export const PAPER = '#fdfefb'

/** The board, and the invisible plane that hides what is below it. */
function createBoard(map: MapFile) {
  const uniforms = {
    paper: { value: new Color(PAPER) },
    dots: { value: new Color('#c9d3c6') },
    apart: { value: 1 }, // metres between two dots
    pixel: { value: 1 }, // metres of one CSS pixel
  }
  let box = landOf(map)
  const planeOf = ({ minX, maxX, minZ, maxZ }: Box) => new PlaneGeometry(maxX - minX, maxZ - minZ).rotateX(-Math.PI / 2).translate((minX + maxX) / 2, 0, (minZ + maxZ) / 2)
  const ground = new Mesh(planeOf(box), new ShaderMaterial({ uniforms, vertexShader: BOARD_VERTEX, fragmentShader: BOARD_FRAGMENT, ...FLAT }))
  ground.name = 'ground'
  ground.renderOrder = ORDER.ground
  // As large as the board and no larger: it would hide the plain ground around it
  const depth = new Mesh(ground.geometry, new MeshBasicMaterial({ colorWrite: false }))
  depth.name = 'depth'
  depth.renderOrder = ORDER.depth

  const update = (map: MapFile, also: readonly Point[]) => {
    const next = landOf(map, also)
    if (JSON.stringify(next) === JSON.stringify(box)) return
    box = next
    ground.geometry.dispose()
    ground.geometry = depth.geometry = planeOf(box)
  }
  const fit = (pixels: number) => {
    // At least 24 pixels from dot to dot, so that they are never too dense
    uniforms.apart.value = gridStep(pixels, 24)
    uniforms.pixel.value = 1 / pixels
  }
  return { meshes: [ground, depth], uniforms, update, fit }
}

// -- Hills --

// Metres of height and the colour of the land there, soft as a printed map. At 0 it is the paper of the board.
// The stops at 0.5 m are the strongest step from the paper, so that one press of the brush is seen
const TINTS: [number, string][] = [
  [-100, '#93aed6'], [-30, '#adc6e6'], [-8, '#c8dbf1'], [-1, '#d6e4f7'], [-0.5, '#e0ebf9'], [0, PAPER],
  [0.5, '#e0f1ea'], [1, '#d6ede2'], [4, '#d0eadc'], [9, '#d8ebc4'], [15, '#e8eeb8'], [24, '#f4e8b0'], [38, '#ebd4a0'], [60, '#dbbd92'], [100, '#bd9d81'],
]
const LINE = '#5b6b55'
const WIDE = LAND_TILE * LAND_STEP // metres of a tile
const VERTICES = LAND_TILE * LAND_TILE * 6 // of a tile: 2 triangles for each square
const BLOCK = VERTICES * 3 // numbers of a tile
const SPARE = 256 // free tiles that the hill mesh may keep, however few are used

const HILL_VERTEX = `
varying vec3 place;
void main() {
  vec4 world = modelMatrix * vec4(position, 1.0);
  place = world.xyz;
  gl_Position = projectionMatrix * viewMatrix * world;
}`
const HILL_FRAGMENT = `
uniform vec3 paper, dots, tints[${TINTS.length}];
uniform float stops[${TINTS.length}], apart, pixel;
varying vec3 place;
${IS_DOT}
void main() {
  vec3 colour = tints[0];
  for (int i = 1; i < ${TINTS.length}; i++) colour = mix(colour, tints[i], clamp((place.y - stops[i - 1]) / (stops[i] - stops[i - 1]), 0.0, 1.0));
  // A dot is as much darker than the land as a dot of the board is darker than its paper
  if (isDot(place.xz)) colour *= dots / paper;
  gl_FragColor = vec4(colour, 1.0);
  #include <colorspace_fragment>
}`
// rise: metres of height from one pixel to the next. covers: how much of a pixel the lines every `every` metres take.
// Lines that would be nearer than some 6 pixels to each other go away. 0 is not a level: the foot of each hill would be a line
const LINE_FRAGMENT = `
uniform vec3 line;
varying vec3 place;
float covers( float every, float rise, float wide ) {
  float level = floor(place.y / every + 0.5);
  if (level == 0.0) return 0.0;
  float away = abs(place.y - every * level) / rise;
  return (1.0 - smoothstep(wide - 0.5, wide + 0.5, away)) * smoothstep(4.0, 8.0, every / rise);
}
void main() {
  float rise = length(vec2(dFdx(place.y), dFdy(place.y)));
  // A level place has no line: at exactly the height of one it would be all line
  if (rise < 1e-5) discard;
  gl_FragColor = vec4(line, max(0.45 * covers(0.5, rise, 0.6), 0.75 * covers(5.0, rise, 1.0)));
  #include <colorspace_fragment>
}`
// At the far end of the depth, so it takes the depth of the board away
const FAR_VERTEX = `
void main() {
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  gl_Position.z = gl_Position.w;
}`

// The box around the corners of a tile that are not at 0, in corners from its first one. Once for each array of heights
const spans = new WeakMap<Float64Array, Box>()

/** An empty box, which is the wrong way round, if all corners are at 0. */
function spanOf(heights: Float64Array): Box {
  let span = spans.get(heights)
  if (span) return span
  span = { minX: Infinity, maxX: -Infinity, minZ: Infinity, maxZ: -Infinity }
  for (let k = 0; k < heights.length; k++) {
    if (Math.abs(heights[k]) <= 1e-9) continue
    const column = Math.floor(k / LAND_TILE), row = k % LAND_TILE
    span.minX = Math.min(span.minX, column)
    span.maxX = Math.max(span.maxX, column)
    span.minZ = Math.min(span.minZ, row)
    span.maxZ = Math.max(span.maxZ, row)
  }
  spans.set(heights, span)
  return span
}

/**
 * One mesh of all squares with a corner away from 0, with a fixed place in it for each tile, so that a change writes only its tiles.
 * It is painted twice, for the colour and for the contour lines; a third paint takes away the depth of the board, which would hide a pit.
 * The hills write no depth of their own, so no road and no thing can be under them.
 */
function createHills(scene: Scene, board: Record<'paper' | 'dots' | 'apart' | 'pixel', IUniform>) {
  const { paper, dots, apart, pixel } = board
  const tints = { value: TINTS.map(([, colour]) => new Color(colour)) }
  const stops = { value: TINTS.map(([height]) => height) }
  const colour = new ShaderMaterial({ uniforms: { paper, dots, apart, pixel, tints, stops }, vertexShader: HILL_VERTEX, fragmentShader: HILL_FRAGMENT, ...FLAT })
  // Half clear, but with the other flat parts in the opaque list
  const lines = new ShaderMaterial({ uniforms: { line: { value: new Color(LINE) } }, vertexShader: HILL_VERTEX, fragmentShader: LINE_FRAGMENT, ...FLAT, blending: CustomBlending, blendSrcAlpha: OneFactor })
  const clear = new ShaderMaterial({ vertexShader: FAR_VERTEX, fragmentShader: 'void main() {}', colorWrite: false, depthFunc: AlwaysDepth })

  let corners = new Float32Array(0)
  let geometry = new BufferGeometry()
  const meshes = ([['hills', colour], ['contours', lines], ['hills-depth', clear]] satisfies [string, Material][]).map(([name, material], i) => {
    const mesh = new Mesh(geometry, material)
    mesh.name = name
    mesh.renderOrder = [ORDER.hills, ORDER.contours, ORDER.clear][i]
    // It covers the view in most pictures, and its box would be found again after each stroke
    mesh.frustumCulled = false
    return mesh
  })
  const slots = new Map<number, number>() // the place of a tile in the mesh
  const free: number[] = []
  let tiles = new Map<number, Float64Array>() // the heights of the ground that is drawn
  const block = new Float32Array(BLOCK)

  const heightOf = (column: number, row: number) => {
    const across = Math.floor(column / LAND_TILE), down = Math.floor(row / LAND_TILE)
    const height = tiles.get(keyOf(across, down))?.[(column - across * LAND_TILE) * LAND_TILE + row - down * LAND_TILE] ?? 0
    return Math.abs(height) > 1e-9 ? height : 0
  }

  const replace = (next: typeof corners) => {
    corners = next
    geometry.dispose()
    geometry = new BufferGeometry().setAttribute('position', new BufferAttribute(corners, 3))
    for (const mesh of meshes) mesh.geometry = geometry
  }

  const grow = (size: number) => {
    const larger = new Float32Array(Math.max(2 * corners.length, size))
    larger.set(corners)
    replace(larger)
  }

  // Free places are painted too, and a large land that went away leaves many: then the used ones move to a mesh of their size.
  // Not before the free ones are the larger part, so that strokes and undo do not move them again and again
  const shrink = () => {
    if (free.length <= Math.max(slots.size, SPARE)) return
    const smaller = new Float32Array(slots.size * BLOCK)
    let next = 0
    for (const [key, slot] of slots) {
      smaller.set(corners.subarray(slot * BLOCK, (slot + 1) * BLOCK), next * BLOCK)
      slots.set(key, next++)
    }
    free.length = 0
    replace(smaller)
  }

  const build = (across: number, down: number) => {
    block.fill(0)
    let hilly = false
    for (let k = 0; k < LAND_TILE * LAND_TILE; k++) {
      const column = across * LAND_TILE + Math.floor(k / LAND_TILE), row = down * LAND_TILE + (k % LAND_TILE)
      const a = heightOf(column, row), b = heightOf(column + 1, row), c = heightOf(column + 1, row + 1), d = heightOf(column, row + 1)
      if (!a && !b && !c && !d) continue
      hilly = true
      const x = column * LAND_STEP, z = row * LAND_STEP, right = x + LAND_STEP, below = z + LAND_STEP
      // Cut from the least x and z to the most, as the game does; counter-clockwise seen from above
      block.set([x, a, z, right, c, below, right, b, z, x, a, z, x, d, below, right, c, below], k * 18)
    }
    const key = keyOf(across, down)
    let slot = slots.get(key)
    if (!hilly) {
      if (slot === undefined) return
      slots.delete(key)
      free.push(slot)
    } else if (slot === undefined) {
      slot = free.pop() ?? slots.size
      slots.set(key, slot)
      if ((slot + 1) * BLOCK > corners.length) grow((slot + 1) * BLOCK)
    }
    corners.set(block, slot * BLOCK)
    const position = geometry.getAttribute('position')
    if (!(position instanceof BufferAttribute)) return
    position.addUpdateRange(slot * BLOCK, BLOCK)
    position.needsUpdate = true
  }

  // The ground also works out tiles again that stay the same: they must not build the roads near them again
  const isSame = (old: Float64Array | undefined, next: Float64Array | undefined) => old === next || (old !== undefined && next !== undefined && old.every((height, k) => height === next[k]))

  /** `moved` says whether the land under a box changed. `ends`: two places that hold all corners away from 0. */
  const update = (ground: Ground) => {
    const next = new Map<number, Float64Array>()
    for (const { column, row, heights } of ground.tiles()) next.set(keyOf(column / LAND_TILE, row / LAND_TILE), heights)
    const differ = new Set([...tiles.keys(), ...next.keys()].filter((key) => !isSame(tiles.get(key), next.get(key))))
    // A square has corners of the next tiles too, so the tiles before a changed one are written with it
    const written = new Set<number>()
    for (const key of differ) {
      const across = columnOf(key), down = rowOf(key)
      for (const [i, j] of [[0, 0], [-1, 0], [0, -1], [-1, -1]]) written.add(keyOf(across + i, down + j))
    }
    tiles = next
    for (const key of written) build(columnOf(key), rowOf(key))
    shrink()
    geometry.setDrawRange(0, (slots.size + free.length) * VERTICES)
    if (slots.size) scene.add(...meshes)
    else scene.remove(...meshes)

    const all = { minX: Infinity, maxX: -Infinity, minZ: Infinity, maxZ: -Infinity }
    for (const [key, heights] of tiles) {
      const span = spanOf(heights)
      const x = columnOf(key) * WIDE, z = rowOf(key) * WIDE
      all.minX = Math.min(all.minX, x + span.minX * LAND_STEP)
      all.maxX = Math.max(all.maxX, x + span.maxX * LAND_STEP)
      all.minZ = Math.min(all.minZ, z + span.minZ * LAND_STEP)
      all.maxZ = Math.max(all.maxZ, z + span.maxZ * LAND_STEP)
    }
    // The tiles of the corners of all squares that the box touches
    const first = (from: number) => Math.floor(Math.floor(from / LAND_STEP) / LAND_TILE)
    const last = (to: number) => Math.floor((Math.floor(to / LAND_STEP) + 1) / LAND_TILE)
    const moved = ({ minX, maxX, minZ, maxZ }: Box) => {
      if (!differ.size) return false
      for (let across = first(minX); across <= last(maxX); across++) {
        for (let down = first(minZ); down <= last(maxZ); down++) if (differ.has(keyOf(across, down))) return true
      }
      return false
    }
    const ends: Point[] = all.minX > all.maxX ? [] : [[all.minX, all.minZ], [all.maxX, all.maxZ]]
    return { moved, ends }
  }
  return { update, shared: () => [geometry, colour, lines, clear] }
}

export function createLand(scene: Scene, map: MapFile) {
  const board = createBoard(map)
  const hills = createHills(scene, board.uniforms)
  scene.add(...board.meshes)

  /** `also`: more places that the board must hold. Returns whether the land under a box changed since the last time. */
  const update = (map: MapFile, ground: Ground, also: readonly Point[]) => {
    const { moved, ends } = hills.update(ground)
    board.update(map, [...also, ...ends])
    return moved
  }
  return { update, fit: board.fit, shared: hills.shared }
}
