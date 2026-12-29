// The left button on the map edits it. All other presses go to the camera, which moves and zooms.
import { Raycaster, Vector2, Vector3 } from 'three'
import type { OrthographicCamera } from 'three'
import type { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import type { Bridge } from './bridges.ts'
import type { Point } from './curve.ts'
import { isPlaceTool, isRoadTool } from './editor.ts'
import type { Editor } from './editor.ts'
import { groundOf } from './ground.ts'
import { turnTo } from './handles.ts'
import { heightOf } from './heights.ts'
import { findItem } from './items.ts'
import type { Found } from './items.ts'
import type { MapObject } from './map-file.ts'
import type { Marks } from './marks.ts'
import { onGround } from './pick.ts'
import type { Seen } from './pick.ts'
import type { Picture } from './picture-store.ts'
import { roadOfHole } from './road-shape.ts'
import { HIT, SLOP, idsInBox, inPicture, metresPerPixel, showBox } from './view.ts'
import type { Pixel, ViewControls } from './view.ts'

const BESIDE = [[-5, 0], [5, 0], [0, -5], [0, 5]] // pixels: where Select looks too, for thin things
const HEIGHT_PER_PIXEL = 0.1 // metres that the height arrow gives for a pixel, at each zoom

// move: of what is held. carries: a thing, a point or the screenshot goes with the mouse. turn: a thing is held by its handle.
// end: of a box, `to` is where the button went up, if it did
type Press = { id: number; carries?: boolean; turn?: boolean; move?: (x: number, y: number, shift: boolean) => void; end?: (to: Pixel | undefined) => void }
type Parts = {
  canvas: HTMLCanvasElement
  camera: OrthographicCamera
  orbit: OrbitControls
  editor: Editor
  picture: Picture
  marks: Marks
  seen: (ray: Raycaster) => Seen | undefined // first brings the scene to the newest map
  bridges: () => readonly Bridge[] // the ones of the scene
  moved: (mouse: Point | undefined) => void // the place of the mouse on the ground
  box: HTMLElement // shows the box of Shift + drag
}

/** `atMouse`: what a click where the mouse stands would add, for the picture that hangs there. `isTurning`: the handle of the turn is held. */
export function createTools({ canvas, camera, orbit, editor, picture, marks, seen, bridges, moved, box }: Parts): Pick<ViewControls, 'isPressed' | 'space' | 'dropBox'> & { atMouse: () => Found | undefined; isTurning: () => boolean; dispose: () => void } {
  const raycaster = new Raycaster()
  let press: Press | undefined
  // A click of "Set scale": the camera has the press too, so that a drag moves the map
  let dot: { id: number; x: number; y: number; at: Point; moved: boolean } | undefined
  let down = false // a button of the mouse is down on the picture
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
  const ground = (x: number, y: number) => onGround(rayAt(x, y).ray)
  /** Where the place on the ground is on the picture. From straight above, a height does not move it. */
  const screenOf = ([x, z]: Point): [number, number] => {
    const on = new Vector3(x, 0, z).project(camera)
    return [((on.x + 1) / 2) * canvas.clientWidth, ((1 - on.y) / 2) * canvas.clientHeight]
  }
  const footOf = ({ x, z }: MapObject) => screenOf([x, z])
  /** HIT pixels in metres. */
  const reach = () => HIT * metresPerPixel(camera, canvas.clientHeight)
  const tell = () => moved(pointer && ground(...pointer))
  const showCursor = () => {
    const { tool } = editor.getSnapshot()
    canvas.style.cursor = press?.turn ? 'grabbing' : press?.carries ? 'move' : down && !press ? 'grabbing' : space ? 'grab' : tool === 'picture' ? 'move' : tool === 'select' ? 'default' : 'crosshair'
  }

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
  /** What was taken goes as far as the mouse goes over the ground. `from`: its place at the press. */
  const follow = (x: number, y: number, [fromX, fromZ]: Point) => {
    // Metres, not pixels, from the place of the press: the wheel can zoom during the drag
    const start = ground(x, y)
    return afterSlop(x, y, (toX, toY) => {
      const to = ground(toX, toY)
      if (start && to) editor.dragTo([fromX + to[0] - start[0], fromZ + to[1] - start[1]], reach())
    })
  }
  /** The arrow is a mark on the screen: up is higher and down is lower. */
  const lift = (x: number, y: number, from: number) => afterSlop(x, y, (_, toY) => editor.dragHeight(from + (y - toY) * HEIGHT_PER_PIXEL))

  /** The handle of the turn: the thing turns to the mouse. */
  const spin = (x: number, y: number, center: Point) => afterSlop(x, y, (toX, toY, shift) => {
    const to = ground(toX, toY)
    if (to) editor.dragTurn(turnTo(center, to, shift))
  })

  /** A stroke of paint goes to the mouse. */
  const paint = (toX: number, toY: number) => {
    const to = ground(toX, toY)
    if (to) editor.paintTo(to)
  }
  /** The place under the mouse, also off the map: a road drawn by hand runs along the border there. */
  const anywhere = (x: number, y: number): Point => {
    const { x: atX, z: atZ } = rayAt(x, y).ray.origin
    return [atX, atZ]
  }
  const draw = (toX: number, toY: number) => editor.paintTo(anywhere(toX, toY))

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
        // The (+) of a road that ends at the border can be off the map
        editor.extend(handle.kind, { at: anywhere(x, y), tolerance: reach(), time: timeStamp })
        return { id, move: afterSlop(x, y, draw) }
      }
      const { x: atX, z: atZ } = handle.found.value
      return { id, turn: true, move: spin(x, y, [atX, atZ]) }
    }
    const lifted = mark === 'arrow' && selection?.point !== undefined ? road?.points[selection.point] : undefined
    if (lifted) return { id, carries: true, move: lift(x, y, heightOf(lifted)) }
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
      const at: Point = [point[0], point[1]]
      editor.press(at, reach(), timeStamp, altKey, { road: road.id, point: index })
      return { id, carries: true, move: follow(x, y, at) }
    }
    const hit = look(x, y)
    const where = hit?.at ?? ground(x, y)
    if (!where) return
    const result = editor.press(where, reach(), timeStamp, altKey, hit?.selection ?? null)
    if (result === 'empty') return
    const now = editor.getSnapshot()
    const item = now.chosen.length ? hit?.selection.item : now.selection?.item
    const found = result === 'item' && item !== undefined ? findItem(now.map, item) : undefined
    if (!found) return { id }
    // Chosen objects go from the place of the press; the foot of the one that was taken stays at the mouse
    return { id, carries: true, move: follow(x, y, now.chosen.length ? where : [found.value.x, found.value.z]) }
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
    const road = found?.kind === 'hole' ? roadOfHole(found.value, map.roads, bridges(), groundOf(map))?.id : hit?.selection.road
    const seenRoad = road === undefined ? null : { road }
    return { where, tolerance: reach(), seen: tool === 'hole' ? seenRoad : undefined, bridges: bridges() }
  }

  /** A tool that places or paints. */
  const use = (x: number, y: number, { pointerId: id, timeStamp, altKey }: PointerEvent): Press | undefined => {
    const click = target(x, y)
    if (!click) return
    if (editor.press(click.where, click.tolerance, timeStamp, altKey, click.seen, click.bridges) !== 'stroke') return { id }
    // A road follows only after a drag: before that the press is a click
    return { id, move: isRoadTool(editor.getSnapshot().tool) ? afterSlop(x, y, draw) : paint }
  }

  // -- The screenshot, which lies on the ground --

  /** "Set scale": a press that does not move is a point. */
  const mark = (x: number, y: number, { pointerId: id }: PointerEvent) => {
    const at = picture.getSnapshot().loaded?.shown ? ground(x, y) : undefined
    dot = at && { id, x, y, at, moved: false }
  }
  /** "Move picture": it goes over the ground with the mouse, or with Shift turns around its middle. */
  const carry = (x: number, y: number, { pointerId: id, shiftKey }: PointerEvent): Press | undefined => {
    const { loaded } = picture.getSnapshot()
    const from = loaded?.shown ? ground(x, y) : undefined
    if (!loaded || !from) return
    const { place } = loaded
    const angleTo = ([toX, toZ]: Point) => Math.atan2(toZ - place.z, toX - place.x)
    picture.startDrag()
    return {
      id,
      carries: true,
      move: (toX, toY) => {
        const to = ground(toX, toY)
        if (!to) return
        // The angle on the ground goes the other way round than the turn
        if (shiftKey) picture.turn(place.turn - (angleTo(to) - angleTo(from)))
        else picture.move(place.x + to[0] - from[0], place.z + to[1] - from[1])
      },
    }
  }

  const atMouse = () => {
    if (!hover || space || !isPlaceTool(editor.getSnapshot().tool)) return
    const click = target(...hover)
    return click && editor.preview(click.where, click.tolerance, click.seen, click.bridges)
  }

  // -- Events --

  /** A finger or a pen has no picture that follows it, and a drag of any button has none. */
  const watch = (event: PointerEvent) => {
    down = event.buttons > 0
    hover = event.pointerType === 'mouse' && !event.buttons ? local(event) : undefined
  }
  const onDown = (event: PointerEvent) => {
    watch(event)
    tell()
    showCursor()
    // A second finger does nothing during a press. A second mouse button sends no pointerdown
    if (press) return event.stopImmediatePropagation()
    // Two fingers are no click
    dot = undefined
    if (!event.isPrimary || event.button !== 0 || space) return
    // A typed width is saved before the selection changes
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
    const [x, y] = local(event)
    const { tool } = editor.getSnapshot()
    if (tool === 'scale') return mark(x, y, event)
    press = tool === 'select' ? select(x, y, event) : tool === 'picture' ? carry(x, y, event) : use(x, y, event)
    if (!press) return
    event.stopImmediatePropagation()
    event.preventDefault()
    canvas.setPointerCapture(event.pointerId)
    showCursor()
  }
  const onMove = (event: PointerEvent) => {
    pointer = local(event)
    watch(event)
    if (press?.id === event.pointerId) press.move?.(...pointer, event.shiftKey)
    if (dot?.id === event.pointerId) dot.moved ||= Math.hypot(pointer[0] - dot.x, pointer[1] - dot.y) > SLOP
    tell()
    showCursor()
  }
  const onLeave = () => {
    pointer = hover = undefined
    tell()
  }
  /** Ends what is held, as one undo step. Without `to` a box chooses nothing. */
  const release = (to?: Pixel) => {
    dot = undefined
    if (!press) return
    const { end } = press
    press = undefined
    end?.(to)
    picture.endDrag()
    editor.endDrag()
  }
  const onEnd = (event: PointerEvent) => {
    if (press?.id === event.pointerId) {
      // A lost pointer is no release: a road drawn by hand goes, as with Escape
      if (event.type !== 'pointerup') editor.dropHand()
      release(event.type === 'pointerup' ? local(event) : undefined)
    }
    // lostpointercapture comes after pointerup, when the dot is already gone
    if (dot?.id === event.pointerId) {
      // The tool can be another one by now, by a key
      if (!dot.moved && event.type === 'pointerup' && editor.getSnapshot().tool === 'scale') picture.addPoint(dot.at)
      dot = undefined
    }
    watch(event)
    tell()
    showCursor()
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
  const unsubscribe = editor.subscribe(showCursor)
  showCursor()

  return {
    isPressed: () => press?.move !== undefined,
    space: (held) => {
      space = held
      tell()
      showCursor()
    },
    atMouse,
    isTurning: () => press?.turn === true,
    dropBox: () => {
      if (press?.end) release()
    },
    dispose: () => {
      listeners.abort()
      unsubscribe()
      orbit.removeEventListener('change', tell)
      release()
    },
  }
}
