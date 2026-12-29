// The marks of the map, on top of the scene: the lines of mark-lines, a ball on each road point, the arrow of the chosen one, the handles,
// the two points of the scale of the screenshot and the outline of the garage zone.
import { BufferGeometry, CircleGeometry, Float32BufferAttribute, MathUtils, Mesh, MeshBasicMaterial, Object3D, RingGeometry, Vector3 } from 'three'
import type { OrthographicCamera } from 'three'
import { LineMaterial } from 'three/addons/lines/LineMaterial.js'
import { LineSegments2 } from 'three/addons/lines/LineSegments2.js'
import { LineSegmentsGeometry } from 'three/addons/lines/LineSegmentsGeometry.js'
import type { Bridge } from './bridges.ts'
import type { Point, RoadPoint } from './curve.ts'
import type { EditorState } from './editor.ts'
import type { Ground } from './ground.ts'
import { keepFreeCorners } from './garage.ts'
import { GRIP, handlesOf } from './handles.ts'
import type { Handle } from './handles.ts'
import type { Garage } from './map-file.ts'
import { PARTS, errorLines, mouseLines, ringOf, selectedLines } from './mark-lines.ts'
import type { Line3 } from './mark-lines.ts'
import type { PictureState } from './picture-store.ts'
import { toWorld } from './picture.ts'
import type { Size } from './picture.ts'
import { HIT, metresPerPixel } from './view.ts'

const BLUE = '#1565c0', RED = '#d50000', PURPLE = '#d500f9', ORANGE = '#b56f00'
const WIDTH = 2 // pixels: a line, and the edge of a ball
const BALL = 6 // pixels, radius
const CROSS = 7 // pixels, an arm of a cross of the scale
const LEAST = 10 // pixels, radius: the ring of a selected object is never smaller, so that it is seen from far
const GAP = 14, ARROW = 60, HEAD = 12 // pixels: from the ball to the arrow, its length, the length of its head
const ON_TOP = 10 // renderOrder, after all of the scene
/** The door zone as one closed line. */
function zoneOf(garage: Garage): Line3 {
  const corners: Line3 = keepFreeCorners(garage).map(([x, z]) => [x, 0, z])
  return [...corners, corners[0]]
}
/** A "+" with lines of 2 pixels, seen from the front. */
const plus = (arm: number) => new BufferGeometry().setAttribute('position', new Float32BufferAttribute([
  -arm, -1, 0, arm, -1, 0, arm, 1, 0, -arm, -1, 0, arm, 1, 0, -arm, 1, 0,
  -1, -arm, 0, 1, -arm, 0, 1, arm, 0, -1, -arm, 0, 1, arm, 0, -1, arm, 0,
], 3))
// Transparent things are drawn last, so nothing of the scene is painted over a mark
const LOOK = { depthTest: false, depthWrite: false, transparent: true }
// For the vertex shader of a line: the place of a ring of mark-lines, moved out from the middle of the ring until its radius is `least` pixels.
// The middle and the radius are found from one of the PARTS parts of the ring, the one that is drawn
const GROWN = `
uniform float least;
vec3 grown( const in vec3 place ) {
  if ( least == 0.0 ) return place;
  vec2 part = instanceEnd.xz - instanceStart.xz;
  vec2 middle = 0.5 * ( instanceStart.xz + instanceEnd.xz ) + ${0.5 / Math.tan(Math.PI / PARTS)} * vec2( - part.y, part.x );
  float radius = ${0.5 / Math.sin(Math.PI / PARTS)} * length( part );
  float grow = max( 1.0, 2.0 * least / ( projectionMatrix[ 1 ][ 1 ] * resolution.y * radius ) );
  vec2 to = middle + grow * ( place.xz - middle );
  return vec3( to.x, place.y, to.y );
}
`

export type Marks = {
  root: Object3D
  /** `held`: a thing is dragged or painted now. `turning`: what is held is the handle of the turn. `ground`: of the map that the scene shows. */
  update: (state: EditorState, errors: ReadonlySet<string>, bridges: readonly Bridge[], mouse: Point | undefined, held: boolean, turning?: boolean, picture?: PictureState<Size>, ground?: Ground) => void
  /** Before each picture: balls, arrow and handles keep their size in pixels. */
  fit: (camera: OrthographicCamera, height: number) => void
  /** What the mouse is on, in pixels of the canvas: a ball, the arrow of the chosen point, or a handle. */
  at: (x: number, y: number, camera: OrthographicCamera, width: number, height: number) => { point: number } | 'arrow' | { handle: Handle } | undefined
  dispose: () => void
}

export function createMarks(): Marks {
  const root = new Object3D()
  root.name = 'marks'
  const blue = new MeshBasicMaterial({ color: BLUE, ...LOOK })
  const white = new MeshBasicMaterial({ color: '#ffffff', ...LOOK })
  const disc = new CircleGeometry(1, 24)

  // -- Lines --

  const createLines = (name: string, color: string) => {
    const object = new LineSegments2(new LineSegmentsGeometry(), new LineMaterial({ color, linewidth: WIDTH, ...LOOK }))
    object.name = `marks-${name}`
    object.renderOrder = ON_TOP
    object.visible = false
    root.add(object)
    let last: readonly unknown[] = []
    /** Makes the lines again only when the input is another one. */
    const set = (input: readonly unknown[], make: () => Line3[]) => {
      if (input.length === last.length && input.every((value, i) => value === last[i])) return
      last = input
      // One typed array, filled in place: with 10,000 chosen objects a drag makes this anew in each frame
      const lines = make()
      const ends = new Float32Array(lines.reduce((sum, line) => sum + Math.max(line.length - 1, 0), 0) * 6)
      let at = 0
      // Number by number: ends.set() with an array is some 8 times slower
      for (const line of lines) for (let i = 1; i < line.length; i++, at += 6) for (let axis = 0; axis < 3; axis++) { ends[at + axis] = line[i - 1][axis]; ends[at + 3 + axis] = line[i][axis] }
      object.visible = ends.length > 0
      if (!ends.length) return
      // A new geometry: Three.js keeps the number of segments of the first draw
      object.geometry.dispose()
      object.geometry = new LineSegmentsGeometry().setPositions(ends)
    }
    return { object, set }
  }
  const selected = createLines('selected', BLUE)
  // The rings of chosen objects grow on the graphics card: each to the same pixels, and nothing is made anew when the camera moves
  const { material } = selected.object
  material.uniforms.least = { value: 0 }
  material.vertexShader = material.vertexShader
    .replace('void main() {', `${GROWN}void main() {`)
    .replace('vec4( instanceStart, 1.0 )', 'vec4( grown( instanceStart ), 1.0 )')
    .replace('vec4( instanceEnd, 1.0 )', 'vec4( grown( instanceEnd ), 1.0 )')
  const bad = createLines('errors', RED)
  const atMouse = createLines('mouse', BLUE)
  const scale = createLines('scale', PURPLE)
  const zone = createLines('zone', ORANGE)
  let leftOut: string | undefined // the selected thing, when the red lines are without it
  let ring: { x: number; z: number; radius: number } | undefined // of the selected object

  // -- Balls and arrow --

  const balls: { ball: Object3D; middle: Mesh }[] = []
  let handles: { at: Vector3; point?: number }[] = [] // point: its number in the selected road; a draft point has none
  const addBall = () => {
    const ball = new Object3D(), edge = new Mesh(disc, blue), middle = new Mesh(disc, white)
    edge.scale.setScalar(BALL)
    middle.scale.setScalar(BALL - WIDTH)
    // Each ball whole above the one before it
    edge.renderOrder = ON_TOP + 5 + 2 * balls.length
    middle.renderOrder = edge.renderOrder + 1
    root.add(ball.add(edge, middle))
    balls.push({ ball, middle })
  }
  // In pixels, seen from the front: a line up from the ball with a head
  const top = GAP + ARROW, neck = top - HEAD, half = WIDTH / 2
  const shape = new BufferGeometry().setAttribute('position', new Float32BufferAttribute([
    -half, GAP, 0, half, GAP, 0, half, neck, 0,
    -half, GAP, 0, half, neck, 0, -half, neck, 0,
    -HEAD / 2, neck, 0, HEAD / 2, neck, 0, 0, top, 0,
  ], 3))
  const arrow = new Mesh(shape, blue)
  arrow.name = 'marks-arrow'
  arrow.renderOrder = ON_TOP + 4
  arrow.visible = false
  root.add(arrow)

  // -- Handles of the turn and of the two ends of a road, under the arrow and the balls --

  // In pixels, seen from the front
  const curl = new RingGeometry(3, 5, 24, 1, 0, 1.5 * Math.PI)
  const cross = plus(5)
  const addGrip = (kind: Handle['kind']) => {
    const turn = kind === 'turn'
    const grip = new Object3D(), edge = new Mesh(disc, turn ? blue : white), middle = new Mesh(disc, turn ? white : blue), sign = new Mesh(turn ? curl : cross, turn ? blue : white)
    grip.name = `marks-${kind}`
    grip.visible = false
    edge.scale.setScalar(GRIP + 1)
    middle.scale.setScalar(GRIP - 1)
    edge.renderOrder = ON_TOP + 1
    middle.renderOrder = ON_TOP + 2
    sign.renderOrder = ON_TOP + 3
    root.add(grip.add(edge, middle, sign))
    return grip
  }
  const grips = { turn: addGrip('turn'), start: addGrip('start'), end: addGrip('end') }

  // -- The two points of the scale of the screenshot --

  const bigCross = plus(CROSS), purple = new MeshBasicMaterial({ color: PURPLE, ...LOOK })
  const crosses = [0, 1].map(() => {
    const mesh = new Mesh(bigCross, purple)
    mesh.name = 'marks-cross'
    mesh.renderOrder = ON_TOP + 4
    mesh.visible = false
    root.add(mesh)
    return mesh
  })
  let shown: { state: EditorState; bridges: readonly Bridge[]; ground?: Ground } | undefined // what the handles are of
  let placed: Handle[] = [] // where they were put for the last picture

  return {
    root,
    update(state, errors, bridges, mouse, held, turning, picture, ground) {
      // No handle while another thing is held
      shown = held && !turning ? undefined : { state, bridges, ground }
      const { map, selection, chosen: group, tool, painting, grassPainting, landBrush, draft } = state
      selected.set([map, selection, bridges, group], () => selectedLines(map, selection, bridges, group, ground))
      // The lines are rings around objects only with a chosen group
      material.uniforms.least.value = group.length ? LEAST : 0
      atMouse.set([tool, painting, grassPainting, landBrush, draft, mouse], () => mouseLines(state, mouse, ground))
      // Where nothing can be: shown while something is added, if the map has a garage
      const garage = tool !== 'select' && tool !== 'scale' && tool !== 'picture' ? map.garage : undefined
      zone.set([garage], () => (garage ? [zoneOf(garage)] : []))
      const { loaded, points: clicked = [] } = picture ?? {}
      const measured = tool === 'scale' && loaded?.shown ? clicked.map((point) => toWorld(loaded.place, loaded.image, point)) : []
      scale.set(measured.flat(), () => [measured.map(([x, z]): Line3[number] => [x, 0, z])])
      crosses.forEach((mesh, i) => {
        mesh.visible = i < measured.length
        if (mesh.visible) mesh.position.set(measured[i][0], 0, measured[i][1])
      })
      const own = selection?.road ?? selection?.item
      // The kind too: a road and an object can have one id
      const left = own !== undefined && errors.has(own) ? `${selection?.road === undefined} ${own}` : undefined
      // Slow with many errors, so they stay as they are during a drag or a stroke
      if (!held || left !== leftOut) {
        leftOut = left
        bad.set([map, errors, bridges, left], () => errorLines(map, errors, bridges, selection, ground))
      }
      const object = map.objects.find(({ id }) => id === selection?.item)
      ring = object && { x: object.x, z: object.z, radius: ringOf(object) }

      const road = draft.length ? undefined : map.roads.find(({ id }) => id === selection?.road)
      const points: readonly RoadPoint[] = draft.length ? draft : (road?.points ?? [])
      handles = points.map(([x, z, height = 0], i) => ({ at: new Vector3(x, height, z), point: road ? i : undefined }))
      while (balls.length < handles.length) addBall()
      const chosen = road ? selection?.point : undefined
      balls.forEach(({ ball, middle }, i) => {
        ball.visible = i < handles.length
        if (ball.visible) ball.position.copy(handles[i].at)
        middle.visible = i !== chosen
      })
      const handle = chosen === undefined || tool !== 'select' ? undefined : handles[chosen]
      arrow.visible = handle !== undefined
      if (handle) arrow.position.copy(handle.at)
    },
    fit(camera, height) {
      const pixel = metresPerPixel(camera, height)
      // Their places are in pixels too, so they are found anew with each zoom
      placed = shown ? handlesOf(shown.state, shown.bridges, pixel, shown.ground) : []
      for (const grip of Object.values(grips)) grip.visible = false
      for (const { kind, at: [x, z], level } of placed) {
        grips[kind].visible = true
        grips[kind].position.set(x, level, z)
      }
      for (const object of [arrow, ...balls.map(({ ball }) => ball), ...Object.values(grips), ...crosses]) {
        object.quaternion.copy(camera.quaternion)
        object.scale.setScalar(pixel)
      }
      // The ring grows around its middle, its line keeps the width in pixels
      const grow = ring ? Math.max(1, (LEAST * pixel) / ring.radius) : 1
      selected.object.scale.set(grow, 1, grow)
      selected.object.position.set((1 - grow) * (ring?.x ?? 0), 0, (1 - grow) * (ring?.z ?? 0))
    },
    at(x, y, camera, width, height) {
      camera.updateMatrixWorld()
      const screen = (at: Vector3) => {
        const on = at.clone().project(camera)
        return [((on.x + 1) / 2) * width, ((1 - on.y) / 2) * height]
      }
      // The balls first: they are drawn on top of the arrow
      let best: number | undefined
      let nearest = HIT
      for (const { at, point } of handles) {
        if (point === undefined) continue
        const on = screen(at)
        const away = Math.hypot(x - on[0], y - on[1])
        if (away <= nearest) [best, nearest] = [point, away]
      }
      if (best !== undefined) return { point: best }
      const foot = arrow.visible ? screen(arrow.position) : undefined
      if (foot && Math.hypot(x - foot[0], y - MathUtils.clamp(y, foot[1] - top, foot[1] - GAP)) <= HIT) return 'arrow'
      const handle = placed.find(({ at: [atX, atZ], level }) => {
        const on = screen(new Vector3(atX, level, atZ))
        return Math.hypot(x - on[0], y - on[1]) <= GRIP
      })
      if (handle) return { handle }
    },
    dispose() {
      root.removeFromParent()
      for (const { object } of [selected, bad, atMouse, scale, zone]) {
        object.geometry.dispose()
        object.material.dispose()
      }
      for (const part of [disc, shape, curl, cross, bigCross, blue, white, purple]) part.dispose()
    },
  }
}
