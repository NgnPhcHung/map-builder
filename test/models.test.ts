import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import { Box3, Mesh, Vector3 } from 'three'
import type { BufferGeometry } from 'three'
import { ASSETS, GRASS, GRASS_SIZE, HOLES, WALL_KINDS, WALL_STEPS } from '../src/assets.ts'
import { houseArea } from '../src/garage.ts'
import { loadModels, loadPlates } from '../src/models.ts'
import type { ModelFile } from '../src/models.ts'
import { piecesOf } from '../src/walls.ts'

const read = async (file: ModelFile) => new Uint8Array(await readFile(new URL('../public/models/' + file, import.meta.url))).buffer
const { shapes, plants, home } = await loadModels(read)
const plates = await loadPlates(read)

test('every name that a map can use is in the models', () => {
  for (const name of ASSETS.keys()) assert.ok(shapes.has(name) || plants.has(name), name)
  for (const name of HOLES.keys()) assert.ok(shapes.has(`${name}_Lid`), name)
  for (const name of [...GRASS.keys(), 'Grass_Field_High_Far', 'Grass_Field_Low_Far']) assert.ok(plates.has(name), name)
  for (const [asset, kind] of WALL_KINDS) for (const piece of [...piecesOf(kind), 'End_Start', 'End_Finish']) assert.ok(shapes.has(`${asset}_${piece}`), `${asset}_${piece}`)
})

test('all shapes have the same attributes, no hulls', () => {
  for (const map of [shapes, plates]) {
    const names = ['color', 'position']
    for (const [name, geometry] of map) {
      assert.ok(!name.includes('_Hull_'), name)
      assert.ok(geometry.index, name)
      assert.deepEqual(Object.keys(geometry.attributes).sort(), names, name)
      for (const key of names) {
        const attribute = geometry.getAttribute(key)
        assert.ok(attribute.array instanceof Float32Array && attribute.itemSize === 3, `${name} ${key}`)
      }
      assert.ok(geometry.getAttribute('color').array.every((value) => value >= 0 && value <= 1), name)
    }
  }
})

// The node transforms are not read, so a file exported with a scale on its nodes would give other sizes
test('the shapes are in metres', () => {
  const width = (shape: BufferGeometry | undefined) => {
    assert.ok(shape)
    shape.computeBoundingBox()
    return shape.boundingBox!.getSize(new Vector3()).x
  }
  const close = (got: number, want: number) => assert.ok(Math.abs(got - want) <= 0.01, `${got} is not ${want}`)
  close(width(shapes.get('Rock_Single_A')) / 2, ASSETS.get('Rock_Single_A')!.radius)
  close(width(shapes.get('Wall_Stone_Straight')), WALL_STEPS.length)
  close(width(shapes.get('Road_Pothole_Lid')), HOLES.get('Road_Pothole')!.length)
  // The blades of a plate hang over the edge of its square
  const grass = width(plates.get('Grass_Plate_Low_A'))
  assert.ok(grass >= GRASS_SIZE && grass <= GRASS_SIZE + 0.5, `${grass}`)
})

test('the house stands on its place', () => {
  const HOUSE = houseArea({ id: 'garage', x: 8, z: 21.5, turn: 0 })
  // The models are around 0, 0: the scene puts a copy at the place of the garage
  assert.deepEqual([home.position.x, home.position.y, home.position.z], [0, 0, 0])
  const placed = home.clone()
  placed.position.set(8, 0, 21.5)
  const box = new Box3().setFromObject(placed)
  for (const [got, want] of [[box.min.x, HOUSE.minX], [box.max.x, HOUSE.maxX], [box.max.z, HOUSE.maxZ]]) assert.ok(Math.abs(got - want) <= 0.6, `${got} is not ${want}`)
  // The roof and the flat drive reach further to the front than the house, so the door gives that side
  const door = placed.getObjectByName('House_Door_1')
  assert.ok(door, 'House_Door_1 is not in the home')
  const front = new Box3().setFromObject(door).min.z
  assert.ok(Math.abs(front - HOUSE.minZ) <= 0.05, `${front} is not ${HOUSE.minZ}`)
})

test('every mesh of the house has normals', () => {
  let meshes = 0
  home.traverse((object) => {
    if (!(object instanceof Mesh)) return
    meshes++
    assert.ok(object.geometry.getAttribute('normal'), object.name)
  })
  assert.ok(meshes > 0)
})

test('the map needs no model of the grass blades: it is only for the pictures of the tray', async () => {
  const asked: ModelFile[] = []
  await loadModels((file) => (asked.push(file), read(file)))
  assert.ok(asked.includes('nature.glb') && !asked.includes('grass.glb'), `${asked}`)
})

test('a missing or broken file is named', async () => {
  await assert.rejects(loadModels((file) => (file === 'wall.glb' ? Promise.reject(new Error('gone')) : read(file))), /wall\.glb/)
  await assert.rejects(loadModels(async (file) => (file === 'house.glb' ? new TextEncoder().encode('<!doctype html>').buffer : read(file))), /house\.glb/)
  await assert.rejects(loadPlates(() => Promise.reject(new Error('gone'))), /grass\.glb/)
})
