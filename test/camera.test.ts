import assert from 'node:assert/strict'
import { test } from 'node:test'
import { MAX_ZOOM, MIN_ZOOM, fitCamera, gridStep, screenToWorld, worldToScreen, zoomAt } from '../src/camera.ts'

const camera = { zoom: 12.5, panX: 340, panY: -75 }
const close = (a: number[], b: number[]) => a.forEach((value, i) => assert.ok(Math.abs(value - b[i]) < 1e-9, `${a} is not ${b}`))

test('screen to metres and back', () => {
  close(screenToWorld(camera, 340, -75), [0, 0])
  close(screenToWorld(camera, 465, 50), [10, 10])
  close(worldToScreen(camera, screenToWorld(camera, 123.4, 567.8)), [123.4, 567.8])
})

test('the point under the mouse stays while zooming, also at a limit', () => {
  for (const factor of [1.37, 0.4, 1e9, 1e-9]) close(screenToWorld(zoomAt(camera, 200, 100, factor), 200, 100), screenToWorld(camera, 200, 100))
})

test('zoom limits and bad factors', () => {
  assert.equal(zoomAt(camera, 0, 0, 1e9).zoom, MAX_ZOOM)
  assert.equal(zoomAt(camera, 0, 0, 1e-9).zoom, MIN_ZOOM)
  for (const factor of [0, -1, NaN, Infinity]) assert.equal(zoomAt(camera, 0, 0, factor), camera)
  assert.ok(4000 * MIN_ZOOM <= 800)
})

test('fit puts the box in the middle', () => {
  const cam = fitCamera({ minX: 0, maxX: 10, minZ: 0, maxZ: 20 }, 800, 480)
  assert.equal(cam.zoom, 20)
  close(worldToScreen(cam, [5, 10]), [400, 240])
})

test('grid step is 1, 2 or 5 times a power of ten', () => {
  assert.deepEqual([200, 20, 19, 10, 4, 2, 0.1].map((zoom) => gridStep(zoom, 20)), [1, 1, 2, 2, 5, 10, 200])
})
