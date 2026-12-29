// The camera of the map: straight down, -Z up and +X right, without perspective
import { MathUtils, MOUSE, OrthographicCamera, TOUCH } from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import type { Middle } from './view.ts'

const HIGH = 1000 // metres: the camera above all that a map can hold, and the metres from top to bottom at zoom 1
const CLOSEST = 4 // metres from top to bottom: a small stone can be placed
const WIDEST = 500_000 // at most 500 km are seen

/** The camera and the moves of it by mouse and finger. Without an element nothing is listened to. */
export function createTopView(element: HTMLElement | null, start: Middle) {
  const camera = new OrthographicCamera(-HIGH / 2, HIGH / 2, HIGH / 2, -HIGH / 2, 1, 2 * HIGH)
  // Before the controls, which take their turns from it
  camera.up.set(0, 0, -1)
  const orbit = new OrbitControls(camera, element)
  orbit.enableRotate = false
  orbit.zoomToCursor = true
  orbit.minZoom = HIGH / WIDEST
  orbit.maxZoom = HIGH / CLOSEST
  orbit.touches = { ONE: TOUCH.PAN, TWO: TOUCH.DOLLY_PAN }
  const buttons = (drag: MOUSE) => {
    orbit.mouseButtons = { LEFT: drag, MIDDLE: drag, RIGHT: drag }
  }
  buttons(MOUSE.PAN)
  // With Ctrl, Cmd or Shift, OrbitControls makes a move into a turn and a turn into a move. There is no turn here, so each drag must move
  const keys = ({ ctrlKey, metaKey, shiftKey }: PointerEvent) => buttons(ctrlKey || metaKey || shiftKey ? MOUSE.ROTATE : MOUSE.PAN)
  element?.addEventListener('pointerdown', keys, { capture: true })

  const show = ({ at: [x, z], metres }: Middle) => {
    orbit.target.set(x, 0, z)
    camera.position.set(x, HIGH, z)
    camera.zoom = MathUtils.clamp(HIGH / metres, orbit.minZoom, orbit.maxZoom)
    camera.updateProjectionMatrix()
    orbit.update()
    // `update` does not see a change of the zoom alone, which must be drawn too
    orbit.dispatchEvent({ type: 'change' })
  }
  show(start)

  return {
    camera,
    orbit,
    show,
    middle: (): Middle => ({ at: [orbit.target.x, orbit.target.z], metres: HIGH / camera.zoom }),
    /** `aspect`: the width of the picture divided by its height. */
    resize: (aspect: number) => {
      camera.right = (HIGH / 2) * aspect
      camera.left = -camera.right
      camera.updateProjectionMatrix()
    },
    dispose: () => {
      element?.removeEventListener('pointerdown', keys, { capture: true })
      orbit.dispose()
    },
  }
}
