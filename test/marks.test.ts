import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Mesh, MeshBasicMaterial, Vector3 } from 'three'
import type { Object3D } from 'three'
import { LineMaterial } from 'three/addons/lines/LineMaterial.js'
import { LineSegments2 } from 'three/addons/lines/LineSegments2.js'
import { createEditor } from '../src/editor.ts'
import type { Tool } from '../src/editor.ts'
import type { MapFile } from '../src/map-file.ts'
import { createMarks } from '../src/marks.ts'
import type { Marks } from '../src/marks.ts'
import type { PictureState } from '../src/picture-store.ts'
import { toWorld } from '../src/picture.ts'
import type { Point } from '../src/curve.ts'
import type { Size } from '../src/picture.ts'
import { createTopView } from '../src/top-view.ts'

const mapOf = (patch: Partial<MapFile> = {}): MapFile => ({ version: 1, id: 'test', gates: [], roads: [], objects: [], walls: [], holes: [], ...patch })
const rock = (id: string, x: number) => ({ id, asset: 'Rock_Single_A', x, z: 0, turn: 0, scale: 2, seed: 0 })
const lines = (marks: Marks, name: string) => {
  const found = marks.root.getObjectByName(`marks-${name}`)
  assert.ok(found instanceof LineSegments2)
  return found
}
const segments = (object: LineSegments2) => (object.visible ? object.geometry.attributes.instanceStart.count : 0)
/** The camera of the map over `at`, which shows `metres` from top to bottom on a picture of 1000 x 800 pixels. */
function cameraOver(metres: number, at: Point = [0, 0]) {
  const view = createTopView(null, { at, metres })
  view.resize(1000 / 800)
  view.camera.updateMatrixWorld()
  return view.camera
}

test('a ball and the arrow are found by their pixels, and keep their size', () => {
  const editor = createEditor(mapOf({ roads: [{ id: 'a', surface: 'asphalt', width: 10.6, points: [[-20, 0], [0, 0, 10], [20, 0]] }] }))
  let camera = cameraOver(60)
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
  // The edge of the ball is 6 pixels from its middle at every zoom
  const ball = marks.root.children.find((object) => object.visible && object.position.equals(middle) && object.name === '')
  assert.ok(ball)
  for (const metres of [60, 600]) {
    camera = cameraOver(metres)
    show()
    const edge = new Vector3(6, 0, 0).applyQuaternion(ball.quaternion).multiplyScalar(ball.scale.x).add(middle)
    const [atX, atY] = pixels(middle)
    assert.ok(Math.abs(Math.hypot(pixels(edge)[0] - atX, pixels(edge)[1] - atY) - 6) < 0.01)
    assert.equal(at(atX, atY - 40), 'arrow')
  }
  camera = cameraOver(60)

  // The height arrow is of Select only
  editor.setTool('brush')
  show()
  assert.equal(at(x, y - 40), undefined)
  marks.dispose()
})

test('a point of the selected road comes before a handle that lies on it', () => {
  const loop: Point[] = [[-20, 0], [-20, 40], [60, 40], [60, 0], [0, 0], [20, 0]]
  // A metre to a pixel: the (+) is 26 m from the end of the road, at (46, 0), and a point can lie there
  const camera = cameraOver(800, [20, 20])
  const found = (points: Point[]) => {
    const editor = createEditor(mapOf({ roads: [{ id: 'a', surface: 'asphalt', width: 10.6, points }] }))
    editor.select('a')
    const marks = createMarks()
    marks.update(editor.getSnapshot(), new Set(), [], undefined, false)
    marks.fit(camera, 800)
    const hit = marks.at(500 + 46 - 20, 400 - 20, camera, 1000, 800)
    marks.dispose()
    return hit
  }
  const plus = found(loop)
  assert.ok(typeof plus === 'object' && 'handle' in plus && plus.handle.kind === 'end')
  assert.deepEqual(found(loop.with(0, [46, 0])), { point: 0 })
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

test('the ring of a selected object is at least 10 pixels in radius at every zoom', () => {
  const editor = createEditor(mapOf({ objects: [rock('a', 30)] }))
  const marks = createMarks()
  const ring = lines(marks, 'selected')
  /** From the middle of the ring to its first place, which is to the right: in metres and in pixels. */
  const radius = (metres: number) => {
    const camera = cameraOver(metres, [30, 0])
    marks.update(editor.getSnapshot(), new Set(), [], undefined, false)
    marks.fit(camera, 800)
    ring.updateMatrixWorld()
    const first = new Vector3().fromBufferAttribute(ring.geometry.attributes.instanceStart, 0).applyMatrix4(ring.matrixWorld)
    const middle = new Vector3(30, first.y, 0)
    return { metres: first.distanceTo(middle), pixels: ((first.project(camera).x - middle.project(camera).x) * 1000) / 2 }
  }
  editor.select('a')
  // Near it has its size on the ground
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
  const camera = cameraOver(80, [0, 10])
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

test('the two points of the scale are crosses with a line between them', () => {
  const editor = createEditor(mapOf())
  const marks = createMarks()
  const place = { x: 10, z: -20, scale: 0.5, turn: 0.4 }
  const image = { width: 400, height: 200 }
  const points: Point[] = [[100, 50], [300, 150]]
  const show = (count: number, shown = true) => {
    const picture: PictureState<Size> = { loaded: { image, place, first: place, opacity: 0.6, shown }, points: points.slice(0, count), message: '' }
    marks.update(editor.getSnapshot(), new Set(), [], undefined, false, false, picture)
  }
  const line = lines(marks, 'scale')
  const crosses = () => marks.root.children.filter((object) => object.name === 'marks-cross' && object.visible)
  const colourOf = (object: Object3D) => {
    assert.ok(object instanceof Mesh)
    const [material] = [object.material].flat()
    assert.ok(material instanceof MeshBasicMaterial || material instanceof LineMaterial)
    return material.color.getHexString()
  }
  const at = points.map((point) => toWorld(place, image, point))
  const isAt = (found: Vector3, [x, z]: Point) => assert.ok(Math.hypot(found.x - x, found.z - z) < 1e-4, `${found.toArray()} is not ${[x, z]}`)

  editor.setTool('scale')
  show(0)
  assert.equal(crosses().length + segments(line), 0)
  show(1)
  assert.deepEqual([crosses().length, segments(line)], [1, 0])
  isAt(crosses()[0].position, at[0])
  show(2)
  assert.deepEqual([crosses().length, segments(line)], [2, 1])
  crosses().forEach((cross, i) => isAt(cross.position, at[i]))
  const { instanceStart, instanceEnd } = line.geometry.attributes
  isAt(new Vector3().fromBufferAttribute(instanceStart, 0), at[0])
  isAt(new Vector3().fromBufferAttribute(instanceEnd, 0), at[1])
  assert.deepEqual([line, ...crosses()].map(colourOf), ['d500f9', 'd500f9', 'd500f9'])

  // The arms of a cross are 7 pixels long at every zoom
  for (const metres of [30, 600]) {
    const camera = cameraOver(metres)
    marks.fit(camera, 800)
    const [cross] = crosses()
    const end = new Vector3(7, 0, 0).applyQuaternion(cross.quaternion).multiplyScalar(cross.scale.x).add(cross.position)
    assert.ok(Math.abs(((end.project(camera).x - cross.position.clone().project(camera).x) * 1000) / 2 - 7) < 0.1)
  }

  // Only with "Set scale", and only on a shown screenshot
  show(2, false)
  assert.equal(crosses().length + segments(line), 0)
  show(2)
  editor.setTool('picture')
  show(2)
  assert.equal(crosses().length + segments(line), 0)
  marks.dispose()
})

test('the keep-free zone of the garage is outlined while something is added, and only in a map with a garage', () => {
  const editor = createEditor(mapOf({ garage: { id: 'garage', x: 8, z: 21.5, turn: 0 } }))
  const marks = createMarks()
  const outline = lines(marks, 'zone')
  const tools: Tool[] = ['select', 'asphalt', 'dirt', 'sand', 'wet', 'object', 'brush', 'row', 'grass', 'hole', 'gate', 'wall', 'scale', 'picture']
  const outlinedBy = (tool: Tool) => {
    editor.setTool(tool)
    marks.update(editor.getSnapshot(), new Set(), [], undefined, false)
    return segments(outline) > 0
  }
  assert.deepEqual(tools.filter(outlinedBy), ['asphalt', 'dirt', 'sand', 'wet', 'object', 'brush', 'row', 'grass', 'hole', 'gate', 'wall'])
  assert.ok(outlinedBy('wall'))
  // The four sides of the keep-free zone, flat on the ground, in the orange of the zone
  const { instanceStart } = outline.geometry.attributes
  const corners = Array.from({ length: segments(outline) }, (_, i) => [instanceStart.getX(i), instanceStart.getY(i), instanceStart.getZ(i)])
  assert.deepEqual(corners, [[1, 0, 8], [15, 0, 8], [15, 0, Math.fround(13.2)], [1, 0, Math.fround(13.2)]])
  assert.equal(outline.material.color.getHexString(), 'b56f00')
  marks.dispose()

  const gated = createEditor(mapOf({ gates: [{ id: 'g', x: 0, z: -30, height: 0, turn: 0, width: 8 }] }))
  const none = createMarks()
  gated.setTool('wall')
  none.update(gated.getSnapshot(), new Set(), [], undefined, false)
  assert.equal(segments(lines(none, 'zone')), 0)
  none.dispose()
})

test('the keep-free zone follows the place and turn of the garage, and goes with it', () => {
  const editor = createEditor(mapOf({ garage: { id: 'h', x: 5000, z: -3000, turn: Math.PI / 2 } }))
  const marks = createMarks()
  const outline = lines(marks, 'zone')
  const corners = () => {
    marks.update(editor.getSnapshot(), new Set(), [], undefined, false)
    const { instanceStart } = outline.geometry.attributes
    return Array.from({ length: segments(outline) }, (_, i) => [instanceStart.getX(i), instanceStart.getZ(i)])
  }
  /** Turned by a quarter, the door looks to -x. */
  const zoneAt = (actual: number[][], x: number, z: number) => {
    const wanted = [[x - 13.5, z + 7], [x - 13.5, z - 7], [x - 8.3, z - 7], [x - 8.3, z + 7]]
    assert.equal(actual.length, 4)
    actual.forEach(([px, pz], i) => assert.ok(Math.hypot(px - wanted[i][0], pz - wanted[i][1]) < 0.01, `${px}, ${pz} is not ${wanted[i]}`))
  }
  editor.setTool('wall')
  zoneAt(corners(), 5000, -3000)
  editor.setTool('garage')
  editor.press([100, 200], 1, 0)
  zoneAt(corners(), 100, 200)
  editor.setTool('select')
  editor.select('h')
  editor.remove()
  editor.setTool('garage')
  assert.equal(corners().length, 0)
  marks.dispose()
})
