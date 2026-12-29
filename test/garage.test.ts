import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Point } from '../src/curve.ts'
import { flatArea, garageArea, houseArea, keepFreeCorners, middleOf, wallAtGarage } from '../src/garage.ts'
import { columnOf, flatCorners, keyOf, LAND_STEP, rowOf } from '../src/ground.ts'
import type { Garage } from '../src/map-file.ts'
import { areaOf, circleInArea, distanceToShape, toWorld } from '../src/walls.ts'

const TODAY: Garage = { id: 'garage', x: 8, z: 21.5, turn: 0 }
const FAR: Garage = { id: 'garage', x: 5000, z: -3000, turn: 0.5 }
const near = (a: Point, b: Point) => assert.ok(Math.abs(a[0] - b[0]) < 1e-9 && Math.abs(a[1] - b[1]) < 1e-9, `${a} is not ${b}`)

test('at today’s place the flat corners are columns 0 to 4 with rows 1 to 8, and no garage has none', () => {
  const expected = [0, 1, 2, 3, 4].flatMap((column) => [1, 2, 3, 4, 5, 6, 7, 8].map((row) => keyOf(column, row)))
  assert.deepEqual([...flatCorners(TODAY)].toSorted((a, b) => a - b), expected.toSorted((a, b) => a - b))
  assert.equal(flatCorners(TODAY), flatCorners(TODAY))
  assert.equal(flatCorners(undefined).size, 0)
})

test('the areas of today’s garage are the old boxes, and its middle is the old middle', () => {
  const box = ({ minX, maxX, minZ, maxZ }: { minX: number; maxX: number; minZ: number; maxZ: number }) => [minX, maxX, minZ, maxZ].map((value) => Math.round(value * 1e6) / 1e6)
  assert.deepEqual(garageArea(TODAY).shapes.map(box), [[0.95, 15.05, 13.2, 29.5], [1, 15, 8, 13.2]])
  assert.deepEqual(houseArea(TODAY).shapes.map(box), [[0.95, 15.05, 13.2, 29.5]])
  assert.deepEqual(flatArea(TODAY).shapes.map(box), [[0.95, 15.05, 5.3, 29.5]])
  near(middleOf(TODAY), [8, 18.75])
  assert.equal(garageArea(TODAY), garageArea(TODAY))
})

test('a garage turned by a quarter has its door zone at -x', () => {
  const turned: Garage = { id: 'garage', x: 0, z: 0, turn: Math.PI / 2 }
  const corners = keepFreeCorners(turned)
  const expected = ([[-7, -13.5], [7, -13.5], [7, -8.3], [-7, -8.3]] satisfies Point[]).map((p) => toWorld(turned, p))
  assert.equal(corners.length, 4)
  corners.forEach((corner, i) => near(corner, expected[i]))
  near([corners.reduce((sum, [x]) => sum + x, 0) / 4, corners.reduce((sum, [, z]) => sum + z, 0) / 4], [-10.9, 0])
})

test('a far, slanted garage: its area and its flat corners are at its own place', () => {
  const middle = toWorld(FAR, [0, 0])
  assert.ok(circleInArea(garageArea(FAR), middle, 0.1))
  assert.ok(!circleInArea(garageArea(FAR), [8, 21.5], 0.1))
  const flat = flatCorners(FAR)
  // Every square with a place of the flat zone in it has its 4 corners
  for (let along = -7; along <= 7; along += 0.5) {
    for (let back = -16.1; back <= 7.9; back += 0.5) {
      const [x, z] = toWorld(FAR, [along, back])
      const column = Math.floor(x / LAND_STEP), row = Math.floor(z / LAND_STEP)
      for (const [dc, dr] of [[0, 0], [1, 0], [0, 1], [1, 1]]) assert.ok(flat.has(keyOf(column + dc, row + dr)), `no corner ${column + dc}, ${row + dr}`)
    }
  }
  // And no corner is farther from the zone than one square
  for (const key of flat) assert.ok(distanceToShape([columnOf(key) * LAND_STEP, rowOf(key) * LAND_STEP], flatArea(FAR).shapes[0]) <= LAND_STEP * Math.SQRT2)
})

test('a wall that only touches the door zone is at the garage, as the old boxes counted it', () => {
  // An unknown kind has whole and half numbers only: this row ends exactly at x + 10, and its hill is on its +Z
  const row = (x: number, z = 2) => areaOf({ id: 'w', asset: 'Wall_Nothing', x, z, turn: 0, pieces: ['Straight'] })
  assert.ok(wallAtGarage(TODAY, row(-9)))
  assert.ok(!wallAtGarage(TODAY, row(-9.001)))
  assert.ok(wallAtGarage(FAR, row(FAR.x, FAR.z)))
  assert.ok(!wallAtGarage(FAR, row(-9)))
})
