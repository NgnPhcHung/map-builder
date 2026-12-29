import assert from 'node:assert/strict'
import { test } from 'node:test'
import { MAX_ZOOM, fitZoom, gridStep } from '../src/camera.ts'

test('fit takes the side that needs more room, with its margin', () => {
  assert.equal(fitZoom({ minX: 0, maxX: 10, minZ: 0, maxZ: 20 }, 800, 480), 20)
  assert.equal(fitZoom({ minX: 0, maxX: 36, minZ: 0, maxZ: 20 }, 800, 480), 20)
  assert.equal(fitZoom({ minX: 0, maxX: 72, minZ: 0, maxZ: 20 }, 800, 480), 10)
})

test('zoom limits of the fit', () => {
  assert.equal(fitZoom({ minX: 0, maxX: 0, minZ: 0, maxZ: 0 }, 800, 480), MAX_ZOOM)
  assert.equal(fitZoom({ minX: -1e6, maxX: 1e6, minZ: 0, maxZ: 1 }, 800, 480), 720 / 2e6)
})

test('grid step is 1, 2 or 5 times a power of ten', () => {
  assert.deepEqual([200, 20, 19, 10, 4, 2, 0.1].map((zoom) => gridStep(zoom, 20)), [1, 1, 2, 2, 5, 10, 200])
})

test('fit gives a number for a box of one point in a picture as high or as wide as its margins', () => {
  const point = { minX: 5, maxX: 5, minZ: 5, maxZ: 5 }
  assert.equal(fitZoom(point, 1440, 200, 100), MAX_ZOOM)
  assert.equal(fitZoom(point, 200, 600, 100), MAX_ZOOM)
})

test('fit keeps half of a view that is lower than two margins, so it does not zoom far out', () => {
  assert.equal(fitZoom({ minX: 0, maxX: 1, minZ: 0, maxZ: 1000 }, 800, 190, 100), 95 / 1000)
  const zoom = fitZoom({ minX: 0, maxX: 1, minZ: 0, maxZ: 1 }, 0, 0)
  assert.ok(zoom > 0 && Number.isFinite(zoom))
})
