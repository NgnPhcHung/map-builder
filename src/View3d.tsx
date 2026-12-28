// The 3D view of the map: a free view and a ride along one road. Only an import() loads it, so Three.js is not in the first page.
import { useEffect, useEffectEvent, useRef, useState, useSyncExternalStore } from 'react'
import type { RefObject } from 'react'
import { MathUtils, MOUSE, PerspectiveCamera, WebGLRenderer } from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import type { Bridge } from './bridges.ts'
import type { Point } from './curve.ts'
import { isPaintTool, isPlaceTool } from './editor.ts'
import type { Editor } from './editor.ts'
import type { MapFile, Road } from './map-file.ts'
import { createMarks } from './marks.ts'
import type { Marks } from './marks.ts'
import { loadModels } from './models.ts'
import type { ModelFile } from './models.ts'
import { keepFocus } from './Panel.tsx'
import { seenAt } from './pick.ts'
import { boxOf } from './problems.ts'
import type { createChecker } from './problems.ts'
import { lengthOf, pointAt, riderAt, roadToRide, topAt } from './road-shape.ts'
import { buildScene } from './scene.ts'
import type { MapScene } from './scene.ts'
import { createTools } from './tools3d.ts'
import { GARAGE, middleOfBox } from './view.ts'
import type { Middle, ViewControls } from './view.ts'

const NO_3D = '3D is not available here'
const FOV = 55 // degrees, from top to bottom
const HIGH = 2 * Math.tan(MathUtils.degToRad(FOV / 2)) // metres from top to bottom of the picture, for a metre of distance
const WHOLE = 50 // metres from the camera to the garage. From closer, its roof fills the picture
const NEAR = 0.3 // metres
// At its nearest and lowest the free view is 9 cm above the ground, which is then only 17 cm deep at the bottom of the picture
const FREE_NEAR = 0.15
const FAR = 20000
const SHARPEST = 1.5 // canvas pixels for a CSS pixel
const SPEED = 60 / 3.6 // metres per second
const LONGEST_STEP = 0.1 // seconds, so a hidden tab makes no jump
const TURN = 0.005 // radians of the head for a pixel of a drag
const HIGHEST = MathUtils.degToRad(80) // how far the head looks up and down
const BEHIND = 25 // metres from the place on the road to the camera of "From above"
const ABOVE = 15

const read = async (file: ModelFile): Promise<ArrayBuffer> => {
  const response = await fetch(`models/${file}`)
  if (!response.ok) throw new Error(`HTTP ${response.status} for ${file}`)
  return response.arrayBuffer()
}

// -- Camera --

/** The free view. It starts from the south, 45 degrees down, so -Z is away from the viewer as on the flat map. */
function freeView(camera: PerspectiveCamera, canvas: HTMLCanvasElement, { at: [x, z], metres }: Middle): OrbitControls {
  const orbit = new OrbitControls(camera, canvas)
  orbit.screenSpacePanning = false
  // With Ctrl or Cmd the left button turns too, with Shift only where no tool takes the press. Select takes every Shift press: it draws the box
  orbit.mouseButtons = { LEFT: MOUSE.PAN, MIDDLE: MOUSE.PAN, RIGHT: MOUSE.ROTATE }
  orbit.maxPolarAngle = 1.54
  orbit.minDistance = 3
  orbit.maxDistance = 6000
  // Not closer than WHOLE: a new map opens on the garage
  const side = MathUtils.clamp(metres / HIGH, WHOLE, 5000) * Math.SQRT1_2
  orbit.target.set(x, 0, z)
  camera.position.set(x, side, z + side)
  orbit.update()
  return orbit
}

type Rider = ReturnType<typeof createRider>

/** The rider of one road. While the camera is on the road the free view is off. */
function createRider(road: Road, bridges: () => readonly Bridge[], camera: PerspectiveCamera, orbit: OrbitControls) {
  const length = lengthOf(road)
  let metres = 0
  let riding = false
  let before: number | undefined // the time of the frame before
  let yaw = 0, pitch = 0 // of the head, from the direction of the road

  const sit = () => {
    if (!orbit.enabled) return
    orbit.enabled = false
    yaw = pitch = 0
  }
  const seat = () => {
    const { eye, look: [x, y, z] } = riderAt(road, bridges(), metres)
    const dx = x - eye[0], dy = y - eye[1], dz = z - eye[2]
    camera.position.set(...eye)
    // YXZ: the head turns around the upright axis first, then up or down
    camera.rotation.set(MathUtils.clamp(Math.atan2(dy, Math.hypot(dx, dz)) + pitch, -HIGHEST, HIGHEST), Math.atan2(-dx, -dz) + yaw, 0, 'YXZ')
  }

  return {
    road,
    at: () => pointAt(road, metres).at,
    isOnRoad: () => !orbit.enabled,
    ride() {
      if (riding) return
      if (metres >= length) metres = 0
      sit()
      riding = true
      before = undefined
    },
    stop() {
      riding = false
    },
    jump(to: number) {
      metres = Math.min(to, length)
      sit()
    },
    turn(dx: number, dy: number) {
      yaw += dx * TURN
      pitch = MathUtils.clamp(pitch + dy * TURN, -HIGHEST, HIGHEST)
    },
    rise() {
      riding = false
      const { at: [x, z], along: [dx, dz] } = pointAt(road, metres)
      const y = topAt(road, bridges(), metres)
      orbit.enabled = true
      orbit.target.set(x, y, z)
      camera.position.set(x - dx * BEHIND, y + ABOVE, z - dz * BEHIND)
      orbit.update()
    },
    /** Rides on to the time of the frame and puts the camera there. */
    step(time: number) {
      if (riding) {
        metres = Math.min(metres + SPEED * Math.min((time - (before ?? time)) / 1000, LONGEST_STEP), length)
        before = time
        riding = metres < length
      }
      if (!orbit.enabled) seat()
      return { metres, riding }
    },
  }
}

// -- View --

type Props = {
  editor: Editor
  checker: ReturnType<typeof createChecker>
  start: Middle
  controls: RefObject<ViewControls | null> // set while the view is open
  ride: (on: boolean) => void
  showPlace: (place: Point | undefined) => void // the position text
  fail: (note: string) => void // 3D cannot run: back to the flat map with this note
}

export function View3d({ editor, checker, start, controls, ride, showPlace, fail }: Props) {
  const rootRef = useRef<HTMLDivElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const boxRef = useRef<HTMLDivElement>(null)
  const rideRef = useRef<HTMLButtonElement>(null)
  const sliderRef = useRef<HTMLInputElement>(null)
  const metresRef = useRef<HTMLSpanElement>(null)
  const bar = useRef<(act: (rider: Rider) => void) => void>(null)
  const [ready, setReady] = useState(false)
  const [onRoad, setOnRoad] = useState(false)
  const rideable = useSyncExternalStore(editor.subscribe, () => editor.getSnapshot().map.roads.some((road) => lengthOf(road) > 0))
  // Not dependencies of the effects: a new function must not build the view again
  const leave = useEffectEvent(fail)
  const tellRide = useEffectEvent(ride)
  const tellPlace = useEffectEvent(showPlace)

  useEffect(() => tellRide(onRoad), [onRoad])

  // The scene and the camera live here, not in React state: a ride renders nothing again.
  useEffect(() => {
    const root = rootRef.current, canvas = canvasRef.current, box = boxRef.current, slider = sliderRef.current, text = metresRef.current
    if (!root || !canvas || !box || !slider || !text) return
    let renderer: WebGLRenderer
    try {
      renderer = new WebGLRenderer({ canvas, antialias: true })
    } catch (reason) {
      console.warn(reason)
      leave(NO_3D)
      return
    }
    const camera = new PerspectiveCamera(FOV, 1, NEAR, FAR)
    let mapScene: MapScene | undefined
    let drawn: { map: MapFile; bridges: readonly Bridge[]; dragging: boolean } | undefined // what the scene shows
    let orbit: OrbitControls | undefined
    let rider: Rider | undefined
    let marks: Marks | undefined
    let tools: ReturnType<typeof createTools> | undefined
    let mouse: Point | undefined // the place of the mouse on the ground
    let wanted = start // the middle last asked for, and the one before a ride
    let held = 0 // the distance of the camera that was set for `wanted`
    let drag: { id: number; x: number; y: number } | undefined
    let frame = 0
    let closed = false

    const render = () => {
      if (!mapScene || !orbit) return
      // Depth is coarse far away when the near plane is close, so in the free view it follows the distance
      const near = orbit.enabled ? Math.max(FREE_NEAR, orbit.getDistance() / 100) : NEAR
      if (near !== camera.near) {
        camera.near = near
        camera.updateProjectionMatrix()
      }
      marks?.fit(camera, canvas.clientHeight)
      // In each picture: the camera and the map can change under a mouse that stands still
      mapScene.ghost(tools?.atMouse())
      renderer.render(mapScene.scene, camera)
    }
    const repaint = () => {
      frame ||= requestAnimationFrame(paint)
    }
    /** The scene gets the newest map: for a picture, and before a look at what is under the mouse. */
    const newest = () => {
      const { map } = editor.getSnapshot()
      const { bridges } = checker.getSnapshot()
      const dragging = editor.isDragging()
      // The end of a drag counts with the same map too: then the grass is cut anew
      if (mapScene && (map !== drawn?.map || bridges !== drawn.bridges || dragging !== drawn.dragging)) {
        mapScene.update(map, bridges, dragging)
        drawn = { map, bridges, dragging }
      }
    }
    const paint = (time: number) => {
      frame = 0
      newest()
      const now = rider?.step(time)
      if (now) {
        // Up, as `max` is: the input would round 10.4 down and never reach the end
        slider.value = String(Math.ceil(now.metres))
        text.textContent = `${Math.round(now.metres)} m`
      }
      if (marks) {
        marks.root.visible = !rider?.isOnRoad()
        const { errors, bridges } = checker.getSnapshot()
        if (marks.root.visible) marks.update(editor.getSnapshot(), errors, bridges, mouse, editor.isDragging(), tools?.isTurning())
      }
      render()
      if (now?.riding) repaint()
    }
    const resize = () => {
      const { clientWidth, clientHeight } = canvas
      if (!clientWidth || !clientHeight) return
      renderer.setPixelRatio(Math.min(window.devicePixelRatio, SHARPEST))
      renderer.setSize(clientWidth, clientHeight, false)
      camera.aspect = clientWidth / clientHeight
      camera.updateProjectionMatrix()
      // Now, not in the next frame: a new canvas size is empty
      render()
    }

    // -- What the page asks of this view --

    const middle = (): Middle => {
      if (!orbit) return wanted
      // On the road the free view is off: the place of the rider, as high as before the ride
      if (rider?.isOnRoad()) return { at: rider.at(), metres: wanted.metres }
      // The camera can stand further away than asked for: 2D zooms from what was asked for, by as much as 3D was zoomed
      return { at: [orbit.target.x, orbit.target.z], metres: wanted.metres * (orbit.getDistance() / held) }
    }
    const show = (next: Middle, nearest = 0) => {
      wanted = next
      if (!orbit) return
      // The angle stays
      const from = camera.position.clone().sub(orbit.target).setLength(Math.max(next.metres / HIGH, nearest))
      orbit.target.set(next.at[0], 0, next.at[1])
      camera.position.copy(orbit.target).add(from)
      orbit.update()
      held = orbit.getDistance()
    }
    controls.current = {
      zoom(factor) {
        if (orbit) orbit.dollyOut(factor)
        else wanted = { ...wanted, metres: wanted.metres / factor }
      },
      fit: () => show(middleOfBox(GARAGE, canvas.clientWidth, canvas.clientHeight), WHOLE),
      goTo(id) {
        const box = boxOf(editor.getSnapshot().map, id)
        editor.select(id)
        // Not the metres of a camera that was moved away: 2D would come back wider than it was
        if (box) show(middleOfBox(box, canvas.clientWidth, canvas.clientHeight, 100, Math.max(canvas.clientHeight / middle().metres, 8)))
      },
      middle,
      show: (next) => show(next),
      isPressed: () => tools?.isPressed() ?? false,
      space: (down) => tools?.space(down),
      dropBox: () => tools?.dropBox(),
    }
    bar.current = (act) => {
      if (!orbit) return
      // Off the road only "Ride" is there: its press chooses the road
      if (!rider?.isOnRoad()) {
        const { map, selection } = editor.getSnapshot()
        const road = roadToRide(map.roads, selection?.road)
        if (!road) return
        wanted = middle()
        // The same road goes on where the last ride was
        if (rider?.road !== road) rider = createRider(road, () => checker.getSnapshot().bridges, camera, orbit)
        slider.max = String(Math.ceil(lengthOf(road)))
      }
      const wasOnRoad = rider.isOnRoad()
      // A drag does not go on into a ride, also when a key or a second finger starts it
      tools?.release()
      act(rider)
      // "From above" sets its own distance: from here 2D zooms from what the picture shows
      if (wasOnRoad && !rider.isOnRoad()) {
        held = orbit.getDistance()
        wanted = { ...wanted, metres: held * HIGH }
      }
      setOnRoad(rider.isOnRoad())
      repaint()
    }

    const listeners = new AbortController()
    const { signal } = listeners
    canvas.addEventListener('webglcontextlost', () => leave(NO_3D), { signal })
    // OrbitControls stops the browser menu only in the free view. On the road the menu would also take the end of a Ctrl + drag
    canvas.addEventListener('contextmenu', (event) => event.preventDefault(), { signal })
    // Dragging on the road turns the head; in the free view OrbitControls has the mouse
    canvas.addEventListener('pointerdown', (event) => {
      if (drag || event.button !== 0 || !rider?.isOnRoad()) return
      canvas.setPointerCapture(event.pointerId)
      drag = { id: event.pointerId, x: event.clientX, y: event.clientY }
    }, { signal })
    canvas.addEventListener('pointermove', (event) => {
      if (drag?.id !== event.pointerId) return
      rider?.turn(event.clientX - drag.x, event.clientY - drag.y)
      drag = { id: drag.id, x: event.clientX, y: event.clientY }
      repaint()
    }, { signal })
    for (const type of ['pointerup', 'lostpointercapture'] as const) {
      canvas.addEventListener(type, (event) => {
        if (drag?.id === event.pointerId) drag = undefined
      }, { signal })
    }
    // The browser would open a dropped file and leave the editor
    for (const type of ['dragover', 'drop'] as const) {
      root.addEventListener(type, (event) => {
        if (event.dataTransfer?.types.includes('Files')) event.preventDefault()
      }, { signal })
    }

    const observer = new ResizeObserver(resize)
    observer.observe(canvas)
    const unsubscribe = editor.subscribe(repaint)
    const unsubscribeChecker = checker.subscribe(repaint)

    const load = async () => {
      const models = await loadModels(read)
      // Closed while it loaded: nothing is on the graphics card yet, so there is nothing to free
      if (closed) return
      const { map } = editor.getSnapshot()
      const { bridges } = checker.getSnapshot()
      mapScene = buildScene(map, bridges, models)
      drawn = { map, bridges, dragging: false }
      orbit = freeView(camera, canvas, wanted)
      held = orbit.getDistance()
      orbit.addEventListener('change', repaint)
      marks = createMarks()
      mapScene.scene.add(marks.root)
      tools = createTools({
        canvas,
        box,
        camera,
        orbit,
        editor,
        marks,
        seen: (ray) => {
          newest()
          return mapScene && seenAt(mapScene, ray)
        },
        bridges: () => checker.getSnapshot().bridges,
        moved: (place) => {
          mouse = place
          tellPlace(place)
          const { tool, draft } = editor.getSnapshot()
          // Only these go with the mouse
          if (isPaintTool(tool) || isPlaceTool(tool) || draft.length) repaint()
        },
      })
      setReady(true)
      repaint()
    }
    load().catch((reason: unknown) => {
      if (closed) return
      console.warn(reason)
      leave(`3D is not possible: ${reason instanceof Error ? reason.message : String(reason)}`)
    })

    return () => {
      closed = true
      controls.current = null
      cancelAnimationFrame(frame)
      unsubscribe()
      unsubscribeChecker()
      observer.disconnect()
      listeners.abort()
      tools?.dispose()
      orbit?.dispose()
      // Before the scene, which would free all that is in it
      marks?.dispose()
      mapScene?.dispose()
      renderer.dispose()
      renderer.forceContextLoss()
    }
  }, [editor, checker, start, controls])

  return (
    <div ref={rootRef} className='view3d'>
      <canvas ref={canvasRef} aria-label='The map in 3D' />
      <div ref={boxRef} className='box' hidden />
      {!ready && <p role='status' className='loading'>Loading 3D…</p>}
      <div className='bar' role='group' aria-label='Ride on the road' onMouseDown={keepFocus}>
        <button ref={rideRef} type='button' disabled={!ready || !rideable} onClick={() => bar.current?.((rider) => rider.ride())}>Ride</button>
        {!onRoad && <span>Right drag or Ctrl + drag turns the view</span>}
        {/* Hidden and not removed: the effect holds the slider and the text */}
        <div className='road' style={{ visibility: onRoad ? 'visible' : 'hidden' }}>
          <button type='button' onClick={() => bar.current?.((rider) => rider.stop())}>Stop</button>
          <button
            type='button'
            onClick={(event) => {
              bar.current?.((rider) => rider.rise())
              // By keyboard the focus is here, and this button hides now
              if (event.detail === 0) rideRef.current?.focus()
            }}
          >
            From above
          </button>
          <input
            ref={sliderRef}
            type='range'
            aria-label='Place on the road'
            min='0'
            step='1'
            defaultValue='0'
            onChange={(event) => {
              const to = event.currentTarget.valueAsNumber
              bar.current?.((rider) => rider.jump(to))
            }}
          />
          <span ref={metresRef}>0 m</span>
        </div>
      </div>
    </div>
  )
}
