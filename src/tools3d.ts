// The left button on the 3D picture does what it does on the flat map. All other presses go to the camera.
import { MathUtils, Raycaster, Vector2, Vector3 } from 'three'
import type { PerspectiveCamera } from 'three'
import type { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import type { Bridge } from './bridges.ts'
import type { Point } from './curve.ts'
import { isPlaceTool } from './editor.ts'
import type { Editor } from './editor.ts'
import { turnTo } from './handles.ts'
import { heightOf } from './heights.ts'
import { findItem } from './items.ts'
import type { Found } from './items.ts'
import type { MapObject } from './map-file.ts'
import type { Marks } from './marks.ts'
import { heightOn, onLevel } from './pick.ts'
import type { Seen } from './pick.ts'
import { roadOfHole } from './road-shape.ts'
import { HIT, SLOP, idsInBox, inPicture, showBox } from './view.ts'
import type { Pixel, ViewControls } from './view.ts'

const BESIDE = [[-5, 0], [5, 0], [0, -5], [0, 5]] // pixels: where Select looks too, for thin things

// move: of the thing, the stroke or the box that is held. turn: it is held by its handle. end: of a box, `to` is where the button went up, if it did
type Press = { id: number; turn?: boolean; move?: (x: number, y: number, shift: boolean) => void; end?: (to: Pixel | undefined) => void }
type Parts = {
  canvas: HTMLCanvasElement
  camera: PerspectiveCamera
  orbit: OrbitControls
  editor: Editor
  marks: Marks
  seen: (ray: Raycaster) => Seen | undefined // first brings the scene to the newest map
  bridges: () => readonly Bridge[] // the ones of the scene
  moved: (mouse: Point | undefined) => void // the place of the mouse on the ground
  box: HTMLElement // shows the box of Shift + drag
}

/** `atMouse`: what a click where the mouse stands would add, for the picture that hangs there. `isTurning`: the handle of the turn is held. */
export function createTools({ canvas, camera, orbit, editor, marks, seen, bridges, moved, box }: Parts): Pick<ViewControls, 'isPressed' | 'space' | 'dropBox'> & { atMouse: () => Found | undefined; isTurning: () => boolean; release: () => void; dispose: () => void } {
  const raycaster = new Raycaster()
  let press: Press | undefined
  let pointer: [number, number] | undefined // where the mouse is, in pixels of the canvas
  let hover: [number, number] | undefined // the same, but only for a mouse with no button down
  let space = false

  // -- Places --

  const local = ({ clientX, clientY }: PointerEvent): [number, number] => {
    const { left, top } = canvas.getBoundingClientRect()
    return [clientX - left, clientY - top]
  }
  const rayAt = (x: number, y: number) => {
    camera.updateMatrixWorld()
    raycaster.setFromCamera(new Vector2((x / canvas.clientWidth) * 2 - 1, 1 - (y / canvas.clientHeight) * 2), camera)
    return raycaster
  }
  /** The height of the points that are added now: that of the end, while a road gets longer. */
  const level = () => {
    const { extending, draft } = editor.getSnapshot()
    return extending ? heightOf(draft[0]) : 0
  }
  const ground = (x: number, y: number) => onLevel(rayAt(x, y).ray, level())
  const screenOf = ([x, z]: Point, y: number): [number, number] => {
    const on = new Vector3(x, y, z).project(camera)
    return [((on.x + 1) / 2) * canvas.clientWidth, ((1 - on.y) / 2) * canvas.clientHeight]
  }
  /** Where the foot of an object is on the picture. None behind the camera. */
  const footOf = ({ x, z }: MapObject) => (new Vector3(x, 0, z).applyMatrix4(camera.matrixWorldInverse).z < 0 ? screenOf([x, z], 0) : undefined)
  /** HIT pixels in metres at the distance of this place. */
  const reach = ([x, z]: Point, y = 0) => (HIT * 2 * camera.position.distanceTo(new Vector3(x, y, z)) * Math.tan(MathUtils.degToRad(camera.fov) / 2)) / canvas.clientHeight
  const tell = () => moved(pointer && orbit.enabled ? ground(...pointer) : undefined)

  /** What is seen at the mouse. A gate has thin posts: without a thing there, four places beside it are asked too. */
  const look = (x: number, y: number) => {
    const hit = seen(rayAt(x, y))
    if (hit?.selection.item !== undefined) return hit
    for (const [dx, dy] of BESIDE) {
      const beside = seen(rayAt(x + dx, y + dy))
      if (beside?.selection.item !== undefined) return beside
    }
    return hit
  }

  // -- Drags, from the press at x, y --

  /** Nothing moves until the mouse has gone SLOP pixels. */
  const afterSlop = (x: number, y: number, move: (x: number, y: number, shift: boolean) => void) => {
    let gone = false
    return (toX: number, toY: number, shift: boolean) => {
      gone ||= Math.hypot(toX - x, toY - y) > SLOP
      if (gone) move(toX, toY, shift)
    }
  }
  /** The selected point or thing moves on the level of its foot. `anchor`: a place on that level, which keeps its distance in pixels to the mouse. */
  const follow = (x: number, y: number, [fromX, fromZ]: Point, level: number, anchor: Point) => {
    const [anchorX, anchorY] = screenOf(anchor, level)
    return afterSlop(x, y, (toX, toY) => {
      const to = onLevel(rayAt(toX + anchorX - x, toY + anchorY - y).ray, level)
      if (to) editor.dragTo([fromX + to[0] - anchor[0], fromZ + to[1] - anchor[1]], reach(to, level))
    })
  }
  /** The arrow: the chosen point gets higher or lower. */
  const lift = (x: number, y: number, at: Point, from: number) => {
    const first = heightOn(rayAt(x, y).ray, at), above = heightOn(rayAt(x, y - SLOP).ray, at)
    const floor = screenOf(at, (first ?? from) - from)[1] // where on the screen the mouse gives the height 0
    // From high above the ray can meet no height, a higher mouse can mean a lower point, or the mouse cannot go down to 0:
    // then the pixels give the height. Chosen once, at the press, so that the height does not jump during the drag
    const rises = first !== undefined && above !== undefined && above > first && heightOn(rayAt(x, floor).ray, at) !== undefined
    const pixel = reach(at, from) / HIT // metres
    return afterSlop(x, y, (toX, toY) => {
      if (!rises) return editor.dragHeight(from + (y - toY) * pixel)
      const now = heightOn(rayAt(toX, toY).ray, at)
      if (now !== undefined) editor.dragHeight(from + now - first)
      // A fast mouse can jump over the last places that give a height
      else if (toY >= floor) editor.dragHeight(0)
    })
  }

  /** The handle of the turn: the thing turns to the mouse, on the level of its foot. */
  const spin = (x: number, y: number, center: Point, foot: number) => afterSlop(x, y, (toX, toY, shift) => {
    const to = onLevel(rayAt(toX, toY).ray, foot)
    if (to) editor.dragTurn(turnTo(center, to, shift))
  })

  // -- The press. Nothing as its answer: the camera gets it --

  /** Shift + drag in Select: a box on the picture. Without a drag it is the click that it would be without Shift. */
  const frame = (x: number, y: number, event: PointerEvent): Press => {
    let pulled = false
    return {
      id: event.pointerId,
      move: afterSlop(x, y, (toX, toY) => {
        pulled = true
        showBox(box, [x, y], inPicture([toX, toY], canvas))
      }),
      end: (to) => {
        showBox(box)
        if (!to) return
        if (!pulled) return void click(x, y, event)
        camera.updateMatrixWorld()
        editor.choose(idsInBox(editor.getSnapshot().map.objects, footOf, [x, y], inPicture(to, canvas)))
      },
    }
  }

  const select = (x: number, y: number, event: PointerEvent): Press | undefined => {
    const { pointerId: id, timeStamp } = event
    const { map, selection } = editor.getSnapshot()
    const mark = marks.at(x, y, camera, canvas.clientWidth, canvas.clientHeight)
    const road = map.roads.find((item) => item.id === selection?.road)
    if (typeof mark === 'object' && 'handle' in mark) {
      const { handle } = mark
      if (handle.kind !== 'turn') {
        // On the level of that end: the next click is asked for there
        const end = road?.points.at(handle.kind === 'start' ? 0 : -1)
        const at = end && onLevel(rayAt(x, y).ray, heightOf(end))
        editor.extend(handle.kind, at && { at, time: timeStamp })
        return { id }
      }
      const { x: atX, z: atZ } = handle.found.value
      return { id, turn: true, move: spin(x, y, [atX, atZ], handle.level) }
    }
    const lifted = mark === 'arrow' && selection?.point !== undefined ? road?.points[selection.point] : undefined
    if (lifted) return { id, move: lift(x, y, [lifted[0], lifted[1]], heightOf(lifted)) }
    // With Shift a box, also from a thing or a road point: only a handle and the arrow come first
    return event.shiftKey ? frame(x, y, event) : click(x, y, event)
  }

  /** The press of Select on a road point, or on what is seen. */
  const click = (x: number, y: number, { pointerId: id, timeStamp, altKey }: PointerEvent): Press | undefined => {
    const { map, selection } = editor.getSnapshot()
    const mark = marks.at(x, y, camera, canvas.clientWidth, canvas.clientHeight)
    const road = map.roads.find((item) => item.id === selection?.road)
    const index = typeof mark === 'object' && 'point' in mark ? mark.point : undefined
    const point = index === undefined ? undefined : road?.points[index]
    if (road && point) {
      const at: Point = [point[0], point[1]], height = heightOf(point)
      editor.press(at, reach(at, height), timeStamp, altKey, { road: road.id, point: index })
      return { id, move: follow(x, y, at, height, at) }
    }
    const hit = look(x, y)
    const where = hit?.at ?? ground(x, y)
    if (!where) return
    const result = editor.press(where, reach(where, hit?.y), timeStamp, altKey, hit?.selection ?? null)
    if (result === 'empty') return
    const now = editor.getSnapshot()
    const item = now.chosen.length ? hit?.selection.item : now.selection?.item
    const found = result === 'item' && item !== undefined ? findItem(now.map, item) : undefined
    if (!found || !hit) return { id }
    const from: Point = [found.value.x, found.value.z]
    // Chosen objects go from the place of the press; the foot of the one that was taken stays at the mouse
    if (now.chosen.length) return { id, move: follow(x, y, where, 0, from) }
    const level = found.kind === 'hole' ? hit.y : found.kind === 'gate' ? found.value.height : 0
    // A wall can be long, with its start far away or behind the camera: the ground under the place that was taken leads it
    return { id, move: follow(x, y, from, level, found.kind === 'wall' ? hit.at : from) }
  }

  /** What a press of a tool that places or paints passes on from this place of the picture. */
  const target = (x: number, y: number) => {
    const { tool, map } = editor.getSnapshot()
    // Hole and Gate go on the road that is seen, or on a hole in it; all else goes on the ground
    const hit = tool === 'hole' || tool === 'gate' ? seen(rayAt(x, y)) : undefined
    const found = hit?.selection.item === undefined ? undefined : findItem(map, hit.selection.item)
    const onRoad = hit && (hit.selection.road !== undefined || found?.kind === 'hole') ? hit : undefined
    const where = onRoad?.at ?? ground(x, y)
    if (!where) return
    // The Hole tool also needs the road that is seen there: no other road may get the hole
    const road = found?.kind === 'hole' ? roadOfHole(found.value, map.roads, bridges())?.id : hit?.selection.road
    const seenRoad = road === undefined ? null : { road }
    return { where, tolerance: reach(where, onRoad?.y ?? level()), seen: tool === 'hole' ? seenRoad : undefined, bridges: bridges() }
  }

  /** A tool that places or paints. */
  const use = (x: number, y: number, { pointerId: id, timeStamp, altKey }: PointerEvent): Press | undefined => {
    const click = target(x, y)
    if (!click) return
    if (editor.press(click.where, click.tolerance, timeStamp, altKey, click.seen, click.bridges) !== 'stroke') return { id }
    return {
      id,
      move: (toX, toY) => {
        const to = ground(toX, toY)
        if (to) editor.paintTo(to)
      },
    }
  }

  const atMouse = () => {
    // No free view on the road of a ride
    if (!hover || space || !orbit.enabled || !isPlaceTool(editor.getSnapshot().tool)) return
    const click = target(...hover)
    return click && editor.preview(click.where, click.tolerance, click.seen, click.bridges)
  }

  // -- Events --

  /** A finger or a pen has no picture that follows it, and a drag of any button has none. With Ctrl or Cmd a click turns the view. */
  const watch = (event: PointerEvent) => {
    hover = event.pointerType === 'mouse' && !event.buttons && !event.ctrlKey && !event.metaKey ? local(event) : undefined
  }
  const onDown = (event: PointerEvent) => {
    watch(event)
    tell()
    // A second finger does nothing during a press. A second mouse button sends no pointerdown
    if (press) return event.stopImmediatePropagation()
    // The free view is off on the road of a ride
    if (!event.isPrimary || event.button !== 0 || event.ctrlKey || event.metaKey || space || !orbit.enabled) return
    // A typed width is saved before the selection changes
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
    const [x, y] = local(event)
    press = editor.getSnapshot().tool === 'select' ? select(x, y, event) : use(x, y, event)
    if (!press) return
    event.stopImmediatePropagation()
    event.preventDefault()
    canvas.setPointerCapture(event.pointerId)
  }
  const onMove = (event: PointerEvent) => {
    pointer = local(event)
    watch(event)
    if (press?.id === event.pointerId) press.move?.(...pointer, event.shiftKey)
    tell()
  }
  const onLeave = () => {
    pointer = hover = undefined
    tell()
  }
  /** Ends what is held, as one undo step. Without `to` a box chooses nothing. */
  const release = (to?: Pixel) => {
    if (!press) return
    const { end } = press
    press = undefined
    end?.(to)
    editor.endDrag()
  }
  const onEnd = (event: PointerEvent) => {
    if (press?.id === event.pointerId) release(event.type === 'pointerup' ? local(event) : undefined)
    watch(event)
    tell()
  }

  const listeners = new AbortController()
  const { signal } = listeners
  // Capture: before OrbitControls, which must not get a press that is ours
  canvas.addEventListener('pointerdown', onDown, { capture: true, signal })
  canvas.addEventListener('pointermove', onMove, { signal })
  canvas.addEventListener('pointerleave', onLeave, { signal })
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture'] as const) canvas.addEventListener(type, onEnd, { signal })
  // The camera can move under a mouse that stands still
  orbit.addEventListener('change', tell)

  return {
    isPressed: () => press?.move !== undefined,
    space: (down) => {
      space = down
      tell()
    },
    atMouse,
    isTurning: () => press?.turn === true,
    release: () => release(),
    dropBox: () => {
      if (press?.end) release()
    },
    dispose: () => {
      listeners.abort()
      orbit.removeEventListener('change', tell)
      release()
    },
  }
}
