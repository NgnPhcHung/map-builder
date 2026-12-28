import assert from 'node:assert/strict'
import { test } from 'node:test'
import { PerspectiveCamera, Vector3 } from 'three'
import { LineSegments2 } from 'three/addons/lines/LineSegments2.js'
import { createEditor } from '../src/editor.ts'
import type { MapFile } from '../src/map-file.ts'
import { createMarks } from '../src/marks.ts'
import type { Marks } from '../src/marks.ts'

const mapOf = (patch: Partial<MapFile> = {}): MapFile => ({ version: 1, id: 'test', gates: [], roads: [], objects: [], walls: [], holes: [], ...patch })
const rock = (id: string, x: number) => ({ id, asset: 'Rock_Single_A', x, z: 0, turn: 0, scale: 2, seed: 0 })
const lines = (marks: Marks, name: string) => {
  const found = marks.root.getObjectByName(`marks-${name}`)
  assert.ok(found instanceof LineSegments2)
  return found
}
const segments = (object: LineSegments2) => (object.visible ? object.geometry.attributes.instanceStart.count : 0)

test('a ball and the arrow are found by their pixels, and keep their size', () => {
  const editor = createEditor(mapOf({ roads: [{ id: 'a', surface: 'asphalt', width: 10.6, points: [[-20, 0], [0, 0, 10], [20, 0]] }] }))
  const camera = new PerspectiveCamera(50, 1000 / 800, 1, 2000)
  camera.position.set(0, 60, 60)
  camera.lookAt(0, 0, 0)
  camera.updateMatrixWorld()
  const marks = createMarks()
  const show = () => {
    marks.update(editor.getSnapshot(), new Set(), [], undefined, false)
    marks.fit(camera, 800)
  }
  const pixels = (at: Vector3) => {
    const on = at.clone().project(camera)
    return [((on.x + 1) / 2) * 1000, ((1 - on.y) / 2) * 800] as const
  }
  const at = (x: number, y: number) => marks.at(x, y, camera, 1000, 800)
  // A click on the point selects it
  editor.press([0, 0], 1, 0)
  show()
  const middle = new Vector3(0, 10, 0)
  const [x, y] = pixels(middle)
  assert.deepEqual(at(x + 4, y), { point: 1 })
  assert.equal(at(x, y - 40), 'arrow')
  assert.equal(at(x, y - 90), undefined)
  assert.equal(at(x + 30, y), undefined)
  // The edge of the ball is 6 pixels from its middle at every distance
  const ball = marks.root.children.find((object) => object.visible && object.position.equals(middle) && object.name === '')
  assert.ok(ball)
  const edge = new Vector3(6, 0, 0).applyQuaternion(ball.quaternion).multiplyScalar(ball.scale.x).add(middle)
  assert.ok(Math.abs(Math.hypot(pixels(edge)[0] - x, pixels(edge)[1] - y) - 6) < 0.01)

  // The height arrow is of Select only
  editor.setTool('brush')
  show()
  assert.equal(at(x, y - 40), undefined)
  marks.dispose()
})

test('the red lines leave out the selected thing, and wait while it is held', () => {
  const editor = createEditor(mapOf({ objects: [rock('a', 0), rock('b', 30)] }))
  const errors = new Set(['a', 'b'])
  const marks = createMarks()
  const show = (held: boolean) => marks.update(editor.getSnapshot(), errors, [], undefined, held)
  const red = lines(marks, 'errors')
  show(false)
  const both = segments(red)
  assert.ok(both > 0)
  // Taken by a press: left out at once, although it is held
  editor.select('a')
  show(true)
  assert.equal(segments(red), both / 2)
  const before = red.geometry
  editor.dragTo([10, 10])
  show(true)
  assert.equal(red.geometry, before)
  editor.endDrag()
  show(false)
  assert.notEqual(red.geometry, before)
  editor.escape()
  show(false)
  assert.equal(segments(red), both)
  marks.dispose()
})

test('of two things with one id, only the selected one loses its red mark', () => {
  const editor = createEditor(mapOf({ objects: [rock('a', 0), rock('a', 30)] }))
  const marks = createMarks()
  const show = () => marks.update(editor.getSnapshot(), new Set(['a']), [], undefined, false)
  const red = lines(marks, 'errors')
  show()
  const both = segments(red)
  editor.select('a')
  show()
  assert.equal(segments(red), both / 2)
  // The first one is the selected one: the red ring is at the second
  assert.ok(red.geometry.attributes.instanceStart.getX(0) > 25)
  marks.dispose()
})

test('the ring of a selected object is at least 10 pixels in radius at every distance', () => {
  const editor = createEditor(mapOf({ objects: [rock('a', 30)] }))
  const camera = new PerspectiveCamera(50, 1000 / 800, 1, 20000)
  const marks = createMarks()
  const ring = lines(marks, 'selected')
  /** From the middle of the ring to its first place, which is to the right: in metres and in pixels. */
  const radius = (away: number) => {
    camera.position.set(30, away, away)
    camera.lookAt(30, 0, 0)
    camera.updateMatrixWorld()
    marks.update(editor.getSnapshot(), new Set(), [], undefined, false)
    marks.fit(camera, 800)
    ring.updateMatrixWorld()
    const first = new Vector3().fromBufferAttribute(ring.geometry.attributes.instanceStart, 0).applyMatrix4(ring.matrixWorld)
    const middle = new Vector3(30, first.y, 0)
    return { metres: first.distanceTo(middle), pixels: ((first.project(camera).x - middle.project(camera).x) * 1000) / 2 }
  }
  editor.select('a')
  // From near it has its size on the ground
  assert.ok(Math.abs(radius(10).metres - 1.85) < 1e-4)
  assert.ok(Math.abs(radius(1000).pixels - 10) < 0.01)
  // Lines of another selection are not made larger
  editor.escape()
  radius(1000)
  assert.deepEqual(ring.scale.toArray(), [1, 1, 1])
  assert.deepEqual(ring.position.toArray(), [0, 0, 0])
  marks.dispose()
})

test('the handle of the turn and the (+) of a road are found, and not while another thing is held', () => {
  const editor = createEditor(mapOf({ roads: [{ id: 'a', surface: 'asphalt', width: 10.6, points: [[-20, 0], [20, 0]] }], objects: [{ ...rock('r', 0), z: 20 }] }))
  const camera = new PerspectiveCamera(50, 1000 / 800, 1, 2000)
  camera.position.set(0, 60, 60)
  camera.lookAt(0, 0, 0)
  camera.updateMatrixWorld()
  const marks = createMarks()
  const show = (held = false, turning = false) => {
    marks.update(editor.getSnapshot(), new Set(), [], undefined, held, turning)
    marks.fit(camera, 800)
  }
  const grip = (kind: string) => {
    const found = marks.root.getObjectByName(`marks-${kind}`)
    assert.ok(found)
    return found
  }
  const under = (kind: string) => {
    const on = grip(kind).position.clone().project(camera)
    const found = marks.at(((on.x + 1) / 2) * 1000, ((1 - on.y) / 2) * 800, camera, 1000, 800)
    return typeof found === 'object' && 'handle' in found ? found.handle.kind : found
  }
  const shown = () => ['turn', 'start', 'end'].filter((kind) => grip(kind).visible)

  editor.press([0, 20], 1, 0)
  editor.endDrag()
  show()
  assert.deepEqual(shown(), ['turn'])
  // In the direction of the turn 0
  assert.ok(grip('turn').position.x > 0 && grip('turn').position.z === 20)
  assert.equal(under('turn'), 'turn')
  // Another thing is held
  show(true)
  assert.deepEqual(shown(), [])
  assert.equal(under('turn'), undefined)
  show(true, true)
  assert.deepEqual(shown(), ['turn'])

  editor.press([10, 0], 1, 1000)
  editor.endDrag()
  show()
  assert.deepEqual(shown(), ['start', 'end'])
  assert.ok(grip('start').position.x < -20 && grip('end').position.x > 20)
  assert.equal(under('start'), 'start')
  assert.equal(under('end'), 'end')
  // A road that gets longer has none
  editor.extend('end')
  show()
  assert.deepEqual(shown(), [])
  marks.dispose()
})

test('the rings of chosen objects, and only they, grow to 10 pixels in the shader', () => {
  const editor = createEditor(mapOf({ objects: [rock('a', 30), rock('b', 40)] }))
  const marks = createMarks()
  const { material } = lines(marks, 'selected')
  const least = () => {
    marks.update(editor.getSnapshot(), new Set(), [], undefined, false)
    return material.uniforms.least?.value
  }
  // Three.js can change its shader: then these texts are not found and the rings stay small
  assert.match(material.vertexShader, /vec3 grown\([\s\S]*vec4\( grown\( instanceStart \), 1\.0 \)[\s\S]*vec4\( grown\( instanceEnd \), 1\.0 \)/)
  editor.choose(['a', 'b'])
  assert.equal(least(), 10)
  editor.select('a')
  assert.equal(least(), 0)
  marks.dispose()
})
