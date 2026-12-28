// The 3D view of the map: a free view and a ride along one road. Only an import() loads it, so Three.js is not in the first page.
import { useEffect, useEffectEvent, useRef, useState } from 'react'
import { MathUtils, PerspectiveCamera, WebGLRenderer } from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import type { FindBridges } from './bridge-finder.ts'
import type { Bridge } from './bridges.ts'
import type { Point } from './curve.ts'
import type { MapFile, Road } from './map-file.ts'
import { loadModels } from './models.ts'
import type { ModelFile } from './models.ts'
import { lengthOf, pointAt, riderAt, roadToRide, topAt } from './road-shape.ts'
import { buildScene } from './scene.ts'
import type { MapScene } from './scene.ts'

/** road: the selected one. at, metres: the middle of the flat map and how many metres high it shows. */
export type Start = { map: MapFile; road?: string; at: Point; metres: number }

const NO_3D = '3D is not available here'
const FOV = 55 // degrees, from top to bottom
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
// A pinch is a wheel event with Ctrl; Safari sends gesture events for it
const ZOOMS = ['wheel', 'gesturestart', 'gesturechange', 'gestureend']

const read = async (file: ModelFile): Promise<ArrayBuffer> => {
  const response = await fetch(`/models/${file}`)
  if (!response.ok) throw new Error(`HTTP ${response.status} for ${file}`)
  return response.arrayBuffer()
}

// -- Camera --

/** The free view. It starts from the south, 45 degrees down, so -Z is away from the viewer as on the flat map. */
function freeView(camera: PerspectiveCamera, canvas: HTMLCanvasElement, { at: [x, z], metres }: Start): OrbitControls {
  const orbit = new OrbitControls(camera, canvas)
  orbit.screenSpacePanning = false
  orbit.maxPolarAngle = 1.54
  orbit.minDistance = 3
  orbit.maxDistance = 6000
  // At least 50 m away: from closer, the roof of the garage fills the picture of a new map
  const side = MathUtils.clamp(metres / (2 * Math.tan(MathUtils.degToRad(FOV / 2))), 50, 5000) * Math.SQRT1_2
  orbit.target.set(x, 0, z)
  camera.position.set(x, side, z + side)
  orbit.update()
  return orbit
}

type Rider = ReturnType<typeof createRider>

/** The rider of one road. While the camera is on the road the free view is off. */
function createRider(road: Road, bridges: readonly Bridge[], camera: PerspectiveCamera, orbit: OrbitControls) {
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
    const { eye, look: [x, y, z] } = riderAt(road, bridges, metres)
    const dx = x - eye[0], dy = y - eye[1], dz = z - eye[2]
    camera.position.set(...eye)
    // YXZ: the head turns around the upright axis first, then up or down
    camera.rotation.set(MathUtils.clamp(Math.atan2(dy, Math.hypot(dx, dz)) + pitch, -HIGHEST, HIGHEST), Math.atan2(-dx, -dz) + yaw, 0, 'YXZ')
  }

  return {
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
      const y = topAt(road, bridges, metres)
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

export function View3d({ start, find, close }: { start: Start; find: FindBridges; close: (note?: string) => void }) {
  const rootRef = useRef<HTMLDivElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const sliderRef = useRef<HTMLInputElement>(null)
  const metresRef = useRef<HTMLSpanElement>(null)
  const controls = useRef<(act: (rider: Rider) => void) => void>(null)
  const [road] = useState(() => roadToRide(start.map.roads, start.road))
  const [ready, setReady] = useState(false)
  const [onRoad, setOnRoad] = useState(false)
  // Not a dependency of the effect: a new `close` must not build the view again
  const leave = useEffectEvent(close)

  // The scene and the camera live here, not in React state: a ride renders nothing again.
  useEffect(() => {
    const root = rootRef.current, canvas = canvasRef.current, slider = sliderRef.current, text = metresRef.current
    if (!root || !canvas || !slider || !text) return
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
    let orbit: OrbitControls | undefined
    let rider: Rider | undefined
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
      renderer.render(mapScene.scene, camera)
    }
    const repaint = () => {
      frame ||= requestAnimationFrame(paint)
    }
    const paint = (time: number) => {
      frame = 0
      const now = rider?.step(time)
      if (now) {
        // Up, as `max` is: the input would round 10.4 down and never reach the end
        slider.value = String(Math.ceil(now.metres))
        text.textContent = `${Math.round(now.metres)} m`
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
    controls.current = (act) => {
      if (!rider) return
      act(rider)
      setOnRoad(rider.isOnRoad())
      repaint()
    }

    const listeners = new AbortController()
    const { signal } = listeners
    window.addEventListener('keydown', (event) => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      leave()
    }, { signal })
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
    // No zoom of the page. OrbitControls stops the wheel only over the canvas, and only in the free view
    for (const type of ZOOMS) root.addEventListener(type, (event) => event.preventDefault(), { signal, passive: false })

    const observer = new ResizeObserver(resize)
    observer.observe(canvas)

    const load = async () => {
      const [{ bridges }, models] = await Promise.all([find(start.map.roads), loadModels(read)])
      // Closed while it loaded: nothing is on the graphics card yet, so there is nothing to free
      if (closed) return
      mapScene = buildScene(start.map, bridges, models)
      orbit = freeView(camera, canvas, start)
      orbit.addEventListener('change', repaint)
      rider = road && createRider(road, bridges, camera, orbit)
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
      cancelAnimationFrame(frame)
      observer.disconnect()
      listeners.abort()
      orbit?.dispose()
      mapScene?.dispose()
      renderer.dispose()
      renderer.forceContextLoss()
    }
  }, [start, find, road])

  const cannotRide = !ready || !road

  return (
    <div ref={rootRef} className='view3d'>
      <canvas ref={canvasRef} aria-label='The map in 3D' />
      {/* It lies over "3D" and "Fit to garage": the second click of a double click does nothing */}
      <button type='button' className='back' autoFocus onClick={(event) => { if (event.detail <= 1) close() }}>Back to map</button>
      {!ready && <p role='status' className='loading'>Loading 3D…</p>}
      <div className='bar' role='group' aria-label='Ride on the road'>
        <button type='button' disabled={cannotRide} onClick={() => controls.current?.((rider) => rider.ride())}>Ride</button>
        <button type='button' disabled={cannotRide} onClick={() => controls.current?.((rider) => rider.stop())}>Stop</button>
        {/* Hidden and not removed, so the slider does not move away under the mouse */}
        <button
          type='button'
          disabled={cannotRide}
          style={{ visibility: onRoad ? 'visible' : 'hidden' }}
          onClick={() => {
            controls.current?.((rider) => rider.rise())
            // This button hides now, and the focus would be lost
            sliderRef.current?.focus()
          }}
        >
          From above
        </button>
        <input
          ref={sliderRef}
          type='range'
          aria-label='Place on the road'
          min='0'
          max={road ? Math.ceil(lengthOf(road)) : 0}
          step='1'
          defaultValue='0'
          disabled={cannotRide}
          onChange={(event) => {
            const to = event.currentTarget.valueAsNumber
            controls.current?.((rider) => rider.jump(to))
          }}
        />
        <span ref={metresRef}>0 m</span>
      </div>
    </div>
  )
}
