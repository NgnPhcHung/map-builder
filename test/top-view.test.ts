import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Vector3 } from 'three'
import { createTopView } from '../src/top-view.ts'
import { metresPerPixel } from '../src/view.ts'

const near = (found: number, wanted: number) => assert.ok(Math.abs(found - wanted) < 1e-6, `${found} is not ${wanted}`)

test('the map is seen straight from above, with -Z up and +X right, and without perspective', () => {
  const view = createTopView(null, { at: [10, -20], metres: 100 })
  view.resize(2)
  /** Where the place is on the picture: -1 to 1 from left to right and from bottom to top. */
  const screen = (x: number, y: number, z: number, acrossWanted: number, upWanted: number) => {
    const found = new Vector3(x, y, z).project(view.camera)
    near(found.x, acrossWanted)
    near(found.y, upWanted)
  }
  view.camera.updateMatrixWorld()
  screen(10, 0, -20, 0, 0)
  screen(10, 0, -70, 0, 1) // 50 m to the north
  screen(110, 0, -20, 1, 0) // 100 m to the east: the picture is twice as wide as tall
  // A high thing is over its own place on the ground
  screen(110, 100, -70, 1, 1)
  near(metresPerPixel(view.camera, 800), 100 / 800)
})

test('the view tells what it shows, within the limits of the zoom', () => {
  const view = createTopView(null, { at: [0, 0], metres: 100 })
  const shows = (x: number, z: number, metres: number) => {
    const middle = view.middle()
    near(middle.at[0], x)
    near(middle.at[1], z)
    near(middle.metres, metres)
  }
  shows(0, 0, 100)
  view.show({ at: [300, -400], metres: 25 })
  shows(300, -400, 25)
  view.orbit.dollyOut(1.25) // the button "+": nearer
  shows(300, -400, 20)
  view.show({ at: [0, 0], metres: 1 })
  shows(0, 0, 4)
  // At most 500 km are seen
  view.show({ at: [0, 0], metres: 1e6 })
  shows(0, 0, 500_000)
})

test('a new middle is told to all who listen, also when only the metres are new', () => {
  const view = createTopView(null, { at: [0, 0], metres: 100 })
  let told = 0
  view.orbit.addEventListener('change', () => told++)
  view.show({ at: [0, 0], metres: 25 })
  assert.ok(told > 0)
})

// -- With a canvas --

/** A canvas of 800 x 400 px with only what the controls use. Node calls listeners in the order of adding, a browser those with `capture` first. */
function createCanvas() {
  const first = new EventTarget(), then = new EventTarget()
  const to = (options?: AddEventListenerOptions) => (options?.capture ? first : then)
  return {
    style: {},
    clientWidth: 800,
    clientHeight: 400,
    ownerDocument: new EventTarget(),
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 800, height: 400 }),
    setPointerCapture: () => {},
    releasePointerCapture: () => {},
    addEventListener: (type: string, listener: EventListener, options?: AddEventListenerOptions) => to(options).addEventListener(type, listener),
    removeEventListener: (type: string, listener: EventListener, options?: AddEventListenerOptions) => to(options).removeEventListener(type, listener),
    send: (type: string, fields: object) => [first, then].forEach((target) => target.dispatchEvent(Object.assign(new Event(type), fields))),
  }
}

const viewOn = (canvas: ReturnType<typeof createCanvas>) => {
  // @ts-expect-error: node has no page, and this canvas has all that the controls use
  const view = createTopView(canvas, { at: [10, -20], metres: 100 })
  view.resize(2)
  view.camera.updateMatrixWorld()
  return view
}

test('the ground point under the mouse stays there when the wheel zooms', () => {
  const canvas = createCanvas()
  const view = viewOn(canvas)
  const under = () => {
    view.camera.updateMatrixWorld()
    // The mouse is at 600, 100 px of the canvas
    return new Vector3(0.5, 0.5, 0).unproject(view.camera)
  }
  const before = under()
  canvas.send('wheel', { clientX: 600, clientY: 100, deltaY: -100, deltaMode: 0 })
  assert.ok(view.middle().metres < 100)
  near(under().x, before.x)
  near(under().z, before.z)
})

test('a drag moves the map with every button, also with Ctrl, Cmd or Shift', () => {
  for (const keys of [{}, { ctrlKey: true }, { metaKey: true }, { shiftKey: true }]) {
    for (const button of [0, 1, 2]) {
      const canvas = createCanvas()
      const view = viewOn(canvas)
      const press = { pointerId: 1, pointerType: 'mouse', button, clientX: 400, clientY: 200, ...keys }
      canvas.send('pointerdown', press)
      for (const type of ['pointermove', 'pointerup']) canvas.ownerDocument.dispatchEvent(Object.assign(new Event(type), { ...press, clientX: 440 }))
      // 40 px of a canvas that shows 200 m on 800 px: 10 m, and the map goes with the mouse
      near(view.middle().at[0], 0)
      near(view.middle().at[1], -20)
      view.dispose()
    }
  }
})
