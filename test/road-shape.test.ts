import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import type { Bridge } from '../src/bridges.ts'
import { lineOf } from '../src/curve.ts'
import type { RoadPoint } from '../src/curve.ts'
import { heightAt } from '../src/heights.ts'
import type { Road } from '../src/map-file.ts'
import { lengthOf, nearestOn, pointAt, rampHeight, riderAt, roadMesh, roadOfHole, roadToRide, topAt } from '../src/road-shape.ts'
import type { RoadMesh } from '../src/road-shape.ts'

const bridged: { heightTolerance: number; cases: { name: string; roads: Road[]; bridges: Bridge[]; heights: { at: number; height: number }[] }[] } =
  JSON.parse(readFileSync(new URL('bridge-heights.json', import.meta.url), 'utf8'))
const hilly: { roads: { name: string; points: RoadPoint[]; heights: { at: number }[] }[] } =
  JSON.parse(readFileSync(new URL('road-heights.json', import.meta.url), 'utf8'))

const road = (id: string, points: RoadPoint[], patch: Partial<Road> = {}): Road => ({ id, surface: 'asphalt', width: 10.6, points, ...patch })
const straight = road('a', [[0, 0], [60, 0]])
// Along +X, so x is the metres along the road
const over = road('b', [[0, 0], [300, 0]])
const deck: Bridge = { road: 'b', from: 139.4, to: 160.6, ramp: 109.5, height: 6.2 }
const colours = { road: [1, 0, 0], paint: [0, 1, 0], side: [0, 0, 1] } as const

type Corner = { x: number; y: number; z: number; kind: 'road' | 'paint' | 'side' }

function trianglesOf({ position, color }: RoadMesh, list: number[]): Corner[][] {
  const corner = (i: number): Corner => ({ x: position[3 * i], y: position[3 * i + 1], z: position[3 * i + 2], kind: color[3 * i] ? 'road' : color[3 * i + 1] ? 'paint' : 'side' })
  return Array.from({ length: list.length / 3 }, (_, t) => list.slice(3 * t, 3 * t + 3).map(corner))
}

const allOf = (mesh: RoadMesh) => trianglesOf(mesh, [...mesh.flat, ...mesh.raised])
const cornersOf = (mesh: RoadMesh) => allOf(mesh).flat()
const isTop = (triangle: Corner[]) => triangle.every(({ kind }) => kind !== 'side')

function normalOf([a, b, c]: Corner[]) {
  const ux = b.x - a.x, uy = b.y - a.y, uz = b.z - a.z, vx = c.x - a.x, vy = c.y - a.y, vz = c.z - a.z
  return { x: uy * vz - uz * vy, y: uz * vx - ux * vz, z: ux * vy - uy * vx }
}

const close = (a: number, b: number) => Math.abs(a - b) < 1e-9
const near = (actual: number[], expected: number[]) => assert.ok(actual.length === expected.length && actual.every((value, i) => close(value, expected[i])), `${actual} is not ${expected}`)

test('the top of a road with a bridge has the shared heights', () => {
  for (const { name, roads, bridges, heights } of bridged.cases) {
    for (const each of roads) {
      if (each.id === bridges[0].road) {
        for (const { at, height } of heights) assert.ok(Math.abs(topAt(each, bridges, at) - height) <= bridged.heightTolerance, `${name} at ${at}: ${topAt(each, bridges, at)}`)
      } else {
        for (let at = 0; at <= lengthOf(each); at++) assert.equal(topAt(each, bridges, at), 0, `${name}, ${each.id} at ${at}`)
      }
    }
  }
})

test('a hill has the height of heightAt', () => {
  for (const { name, points, heights } of hilly.roads) {
    for (const { at } of heights) assert.equal(topAt(road(name, points), [], at), heightAt(points, at), `${name} at ${at}`)
  }
})

test('the ramp is 0 at its foot, right at 32 m, full at the top', () => {
  const bridge: Bridge = { road: 'a', from: 200, to: 220, ramp: 109.5, height: 6.2 }
  near([90.5, 122.5, 200, 210, 329.5].map((at) => rampHeight(at, bridge)), [0, 1.28, 6.2, 6.2, 0])
})

test('the band is as wide as asked and lies on the road', () => {
  const mesh = roadMesh(straight, [], colours)
  const corners = cornersOf(mesh)
  near([Math.min(...corners.map(({ z }) => z)), Math.max(...corners.map(({ z }) => z))], [-5.3, 5.3])
  near([Math.min(...corners.map(({ x }) => x)), Math.max(...corners.map(({ x }) => x))], [0, 60])
  assert.ok(corners.every(({ y }) => y === 0))
  assert.deepEqual(mesh.raised, [])
  assert.equal(mesh.color.length, mesh.position.length)
  assert.ok(mesh.flat.every((i) => Number.isInteger(i) && i >= 0 && i < mesh.position.length / 3))
})

test('the band of a hill has the height of the road at every section', () => {
  const hill = road('h', [[0, 0], [50, 0, 4], [100, 0]])
  const edge = allOf(roadMesh(hill, [], colours)).filter(isTop).flat().filter(({ z }) => close(z, 5.3))
  assert.ok(edge.length > 100)
  for (const { x, y } of edge) assert.ok(close(y, topAt(hill, [], x)), `at ${x}: ${y}`)
})

test('paint: edge lines and dashes only on asphalt', () => {
  const paint = allOf(roadMesh(straight, [], colours)).filter((triangle) => triangle[0].kind === 'paint')
  const middle = paint.filter((triangle) => triangle.every(({ z }) => close(Math.abs(z), 0.075)))
  const sides = paint.filter((triangle) => triangle.every(({ z }) => close(Math.abs(z), 5.07) || close(Math.abs(z), 4.93)))
  assert.equal(middle.length + sides.length, paint.length)
  // Both edge lines run the whole road: 60 parts of 1 m, 2 triangles each
  assert.equal(sides.length, 2 * 60 * 2)
  const dashed = new Set(middle.map((triangle) => Math.round(Math.min(...triangle.map(({ x }) => x)))))
  assert.deepEqual([...dashed], Array.from({ length: 60 }, (_, metre) => metre).filter((metre) => metre % 6 < 3))

  const painted = (patch: Partial<Road>) => cornersOf(roadMesh({ ...straight, ...patch }, [], colours)).some(({ kind }) => kind === 'paint')
  assert.equal(painted({ surface: 'dirt' }), false)
  assert.equal(painted({ width: 2 }), false)
  assert.equal(painted({ width: 3 }), true)
})

test('under the deck the road is free, the ramps are closed', () => {
  const corners = cornersOf(roadMesh(over, [deck], colours))
  const under = corners.filter(({ x, y }) => x > deck.from + 1e-6 && x < deck.to - 1e-6 && y < deck.height - 1.2 - 1e-6)
  assert.deepEqual(under, [])
  assert.ok(corners.some(({ x, y }) => x > deck.from && x < deck.to && close(y, deck.height - 1.2)), 'no underside')
  for (const end of [deck.from, deck.to]) {
    // Only the triangles that lie across the road: the sides have corners there too
    const wall = allOf(roadMesh(over, [deck], colours)).filter((triangle) => triangle.every(({ x }) => close(x, end))).flat()
    for (const [z, y] of [[-5.3, 0], [5.3, 0], [-5.3, 5], [5.3, 5]]) assert.ok(wall.some((corner) => close(corner.z, z) && close(corner.y, y)), `no wall at ${end}: ${z}, ${y}`)
  }
})

test('the sides of ramps and hills reach the ground', () => {
  const hill = road('h', [[0, 0], [50, 0, 4], [100, 0]])
  // x = 100 is on the first ramp of the deck
  for (const [each, bridges, x] of [[over, [deck], 100], [hill, [], 50]] satisfies [Road, Bridge[], number][]) {
    const sides = allOf(roadMesh(each, bridges, colours)).filter((triangle) => !isTop(triangle)).flat()
    const top = topAt(each, bridges, x)
    assert.ok(top > 1.2)
    for (const [z, y] of [[-5.3, 0], [5.3, 0], [-5.3, top], [5.3, top]]) assert.ok(sides.some((corner) => close(corner.x, x) && close(corner.z, z) && close(corner.y, y)), `${each.id}: no side at x ${x}, z ${z}, y ${y}`)
  }
})

test('the bridge of another road changes nothing', () => {
  const other = { ...over, id: 'c' }
  assert.deepEqual(roadMesh(other, [deck], colours), roadMesh(other, [], colours))
})

test('the parts of a bridge road leave no gap', () => {
  const mesh = roadMesh(over, [deck], colours)
  const flat = trianglesOf(mesh, mesh.flat).flat()
  const raised = trianglesOf(mesh, mesh.raised).filter(isTop).flat()
  const sections = [...new Set([...flat, ...raised].map(({ x }) => Math.round(x * 1e6) / 1e6))].sort((a, b) => a - b)
  near([sections[0], sections[sections.length - 1]], [0, 300])
  assert.ok(sections.every((x, i) => i === 0 || x - sections[i - 1] <= 1 + 1e-9))
  assert.ok(sections.includes(deck.from) && sections.includes(deck.to))

  const lastFlat = Math.max(...flat.filter(({ x }) => x < 150).map(({ x }) => x))
  const firstRaised = Math.min(...raised.map(({ x }) => x))
  near([lastFlat], [firstRaised])
  const lastRaised = Math.max(...raised.map(({ x }) => x))
  const nextFlat = Math.min(...flat.filter(({ x }) => x > 150).map(({ x }) => x))
  near([nextFlat], [lastRaised])
  for (const { x, y } of [...flat, ...raised]) if (close(x, firstRaised) || close(x, lastRaised)) assert.equal(y, 0)
})

test('the triangles face out', () => {
  for (const { name, roads, bridges } of bridged.cases) {
    const triangles = allOf(roadMesh(roads.find(({ id }) => id === bridges[0].road)!, bridges, colours))
    const top = triangles.filter(isTop)
    const underside = triangles.filter((triangle) => !isTop(triangle) && triangle.every(({ y }) => y > 0 && y === triangle[0].y))
    assert.ok(top.length > 0 && top.every((triangle) => normalOf(triangle).y > 0), name)
    assert.ok(underside.length > 0 && underside.every((triangle) => normalOf(triangle).y < 0), name)
  }

  // Raised at both ends: walls across there, and at the two ends of the deck
  const ends = road('b', [[0, 0, 2], [20, 0], [280, 0], [300, 0, 2]])
  const upright = allOf(roadMesh(ends, [deck], colours)).filter((triangle) => !isTop(triangle))
  // A triangle at the foot of a ramp can have no area, so 0 is allowed
  const faces = (where: (corner: Corner) => boolean, out: (normal: { x: number; z: number }) => number) => {
    const found = upright.filter((triangle) => triangle.every(where)).map((triangle) => out(normalOf(triangle)))
    assert.ok(found.some((size) => size > 0) && found.every((size) => size >= 0), `${where}`)
  }
  faces(({ z }) => close(z, 5.3), ({ z }) => z)
  faces(({ z }) => close(z, -5.3), ({ z }) => -z)
  faces(({ x }) => close(x, 0), ({ x }) => -x)
  faces(({ x }) => close(x, 300), ({ x }) => x)
  faces(({ x }) => close(x, deck.from), ({ x }) => x)
  faces(({ x }) => close(x, deck.to), ({ x }) => -x)
})

test('a road of one point or two equal points has no triangles and no ride', () => {
  const empty = { position: [], color: [], flat: [], raised: [] }
  for (const points of [[], [[5, 5]], [[5, 5], [5, 5]]] satisfies RoadPoint[][]) {
    const dot = road('d', points)
    assert.equal(lengthOf(dot), 0)
    assert.deepEqual(roadMesh(dot, [], colours), empty)
    assert.equal(roadToRide([dot]), undefined)
    assert.equal(roadToRide([dot], 'd'), undefined)
    assert.doesNotThrow(() => pointAt(dot, 3))
    assert.equal(nearestOn([5, 8], lineOf(points), 10), undefined)
  }
  assert.deepEqual(roadMesh({ ...straight, width: 0 }, [], colours), empty)
  assert.deepEqual(roadMesh({ ...straight, width: -3 }, [], colours), empty)

  near([lengthOf(straight)], [60])
  near(pointAt(straight, -5).at, [0, 0])
  near(pointAt(straight, 99).at, [60, 0])
  near(pointAt(straight, 99).along, [1, 0])

  // So short that its last samples are equal: the end still has a direction
  const tiny = road('t', [[1000, 0], [1000.0000000000001, 0]])
  const { samples } = lineOf(tiny.points)
  assert.deepEqual(samples.at(-1), samples.at(-2))
  near(pointAt(tiny, lengthOf(tiny)).along, [1, 0])
})

test('a hole lies on the highest road that it is fully on', () => {
  const { roads, bridges } = bridged.cases[0]
  const hole = { id: 'h', asset: 'Road_Pothole', x: 0, z: 0, turn: 0 }
  assert.equal(roadOfHole(hole, roads, bridges)?.id, 'r2')
  assert.equal(roadOfHole(hole, roads.toReversed(), bridges)?.id, 'r2')
  assert.equal(roadOfHole({ ...hole, x: 40 }, roads, bridges)?.id, 'r1')
  assert.equal(roadOfHole({ ...hole, x: 20, z: 20 }, roads, bridges), undefined)
  assert.equal(roadOfHole({ ...hole, asset: 'Road_Crater' }, roads, bridges), undefined)
  // At the same height the later road wins
  assert.equal(roadOfHole(hole, roads, [])?.id, 'r2')
  assert.equal(roadOfHole(hole, roads.toReversed(), [])?.id, 'r1')
  // A road of length 0 is not drawn, so no hole lies on it, however high its point is
  const dot = road('d', [[5, 0, 3], [5, 0, 3]])
  assert.equal(roadOfHole({ ...hole, x: 5 }, [straight, dot], [])?.id, 'a')
  assert.equal(roadOfHole({ ...hole, x: 5 }, [dot], []), undefined)
})

test('the ride takes the selected road, otherwise the road at the garage', () => {
  const far = road('far', [[-50, -100], [50, -100]])
  const garage = road('garage', [[-50, 0], [50, 0]])
  const dot = road('dot', [[8, 8]])
  const roads = [far, garage, dot]
  assert.equal(roadToRide(roads), garage)
  assert.equal(roadToRide(roads, 'far'), far)
  assert.equal(roadToRide(roads, 'dot'), garage)
  assert.equal(roadToRide(roads, 'a tree'), garage)
  assert.equal(roadToRide([]), undefined)
})

test('the rider sits on the right, 1.5 m above the road', () => {
  const rider = riderAt(straight, [], 10)
  near(rider.eye, [10, 1.5, 2.65])
  near(rider.look, [20, 1.5, 2.65])
  near(riderAt(road('back', [[60, 0], [0, 0]]), [], 10).eye, [50, 1.5, -2.65])
  near(riderAt(over, [deck], 145).eye, [145, 6.2 + 1.5, 2.65])
  const end = riderAt(straight, [], 60)
  near(end.eye, [60, 1.5, 2.65])
  near(end.look, [70, 1.5, 2.65])
})

test('nearestOn gives nothing past an end of the road', () => {
  const line = lineOf(straight.points)
  const found = nearestOn([30, 3], line, 10)
  assert.ok(found)
  near([found.metres, ...found.at, ...found.along], [30, 30, 0, 1, 0])
  assert.equal(nearestOn([63, 0], line, 10), undefined)
  assert.equal(nearestOn([-3, 0], line, 10), undefined)
  assert.equal(nearestOn([30, 9], line, 5), undefined)
})
