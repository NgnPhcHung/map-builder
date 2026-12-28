// The marks of the 3D view, on top of the scene: the lines of mark-lines, a ball on each road point and the arrow of the chosen one.
import { BufferGeometry, CircleGeometry, Float32BufferAttribute, MathUtils, Mesh, MeshBasicMaterial, Object3D, Vector3 } from 'three'
import type { PerspectiveCamera } from 'three'
import { LineMaterial } from 'three/addons/lines/LineMaterial.js'
import { LineSegments2 } from 'three/addons/lines/LineSegments2.js'
import { LineSegmentsGeometry } from 'three/addons/lines/LineSegmentsGeometry.js'
import type { Bridge } from './bridges.ts'
import type { Point, RoadPoint } from './curve.ts'
import type { EditorState } from './editor.ts'
import { errorLines, mouseLines, ringOf, selectedLines } from './mark-lines.ts'
import type { Line3 } from './mark-lines.ts'
import { HIT } from './view.ts'

const BLUE = '#1565c0', RED = '#d50000'
const WIDTH = 2 // pixels: a line, and the edge of a ball
const BALL = 6 // pixels, radius
const LEAST = 10 // pixels, radius: the ring of a selected object is never smaller, so that it is seen from far
const GAP = 14, ARROW = 60, HEAD = 12 // pixels: from the ball to the arrow, its length, the length of its head
const ON_TOP = 10 // renderOrder, after all of the scene
// Transparent things are drawn last, so nothing of the scene is painted over a mark
const LOOK = { depthTest: false, depthWrite: false, transparent: true }

export type Marks = {
  root: Object3D
  /** `held`: a thing is dragged or painted now. */
  update: (state: EditorState, errors: ReadonlySet<string>, bridges: readonly Bridge[], mouse: Point | undefined, held: boolean) => void
  /** Before each picture: balls and arrow keep their size in pixels. */
  fit: (camera: PerspectiveCamera, height: number) => void
  /** What the mouse is on, in pixels of the canvas: a ball, or the arrow of the chosen point. */
  at: (x: number, y: number, camera: PerspectiveCamera, width: number, height: number) => { point: number } | 'arrow' | undefined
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
      const ends = make().flatMap((line) => line.slice(1).flatMap((to, i) => [...line[i], ...to]))
      object.visible = ends.length > 0
      if (!ends.length) return
      // A new geometry: Three.js keeps the number of segments of the first draw
      object.geometry.dispose()
      object.geometry = new LineSegmentsGeometry().setPositions(ends)
    }
    return { object, set }
  }
  const selected = createLines('selected', BLUE)
  const bad = createLines('errors', RED)
  const atMouse = createLines('mouse', BLUE)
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
    edge.renderOrder = ON_TOP + 2 + 2 * balls.length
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
  arrow.renderOrder = ON_TOP + 1
  arrow.visible = false
  root.add(arrow)

  return {
    root,
    update(state, errors, bridges, mouse, held) {
      const { map, selection, tool, painting, grassPainting, draft } = state
      selected.set([map, selection, bridges], () => selectedLines(map, selection, bridges))
      atMouse.set([tool, painting, grassPainting, draft, mouse], () => mouseLines(state, mouse))
      const own = selection?.road ?? selection?.item
      // The kind too: a road and an object can have one id
      const left = own !== undefined && errors.has(own) ? `${selection?.road === undefined} ${own}` : undefined
      // Slow with many errors, so they stay as they are during a drag or a stroke
      if (!held || left !== leftOut) {
        leftOut = left
        bad.set([map, errors, bridges, left], () => errorLines(map, errors, bridges, selection))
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
      const forward = camera.getWorldDirection(new Vector3()), to = new Vector3()
      const perPixel = (2 * Math.tan(MathUtils.degToRad(camera.fov) / 2)) / height
      // By the depth, not the distance: the same size at the side of the picture too
      const pixelAt = (place: Vector3) => to.subVectors(place, camera.position).dot(forward) * perPixel // metres
      for (const object of [arrow, ...balls.map(({ ball }) => ball)]) {
        object.quaternion.copy(camera.quaternion)
        object.scale.setScalar(pixelAt(object.position))
      }
      // The ring grows around its middle, its line keeps the width in pixels
      const grow = ring ? Math.max(1, (LEAST * pixelAt(new Vector3(ring.x, 0, ring.z))) / ring.radius) : 1
      selected.object.scale.set(grow, 1, grow)
      selected.object.position.set((1 - grow) * (ring?.x ?? 0), 0, (1 - grow) * (ring?.z ?? 0))
    },
    at(x, y, camera, width, height) {
      camera.updateMatrixWorld()
      const screen = (at: Vector3) => {
        const on = at.clone().project(camera)
        // Not behind the camera
        if (Math.abs(on.z) <= 1) return [((on.x + 1) / 2) * width, ((1 - on.y) / 2) * height]
      }
      // The balls first: they are drawn on top of the arrow
      let best: number | undefined
      let nearest = HIT
      for (const { at, point } of handles) {
        const on = point === undefined ? undefined : screen(at)
        const away = on && Math.hypot(x - on[0], y - on[1])
        if (away !== undefined && away <= nearest) [best, nearest] = [point, away]
      }
      if (best !== undefined) return { point: best }
      const foot = arrow.visible ? screen(arrow.position) : undefined
      if (foot && Math.hypot(x - foot[0], y - MathUtils.clamp(y, foot[1] - top, foot[1] - GAP)) <= HIT) return 'arrow'
    },
    dispose() {
      root.removeFromParent()
      for (const { object } of [selected, bad, atMouse]) {
        object.geometry.dispose()
        object.material.dispose()
      }
      for (const part of [disc, shape, blue, white]) part.dispose()
    },
  }
}
