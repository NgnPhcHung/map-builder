import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createEditor, emptyMap } from '../src/editor.ts'
import { MAX_FILE_BYTES, exportMap, fileName, freshIds, openFile } from '../src/files.ts'
import { readMap } from '../src/map-file.ts'
import type { MapFile } from '../src/map-file.ts'

const file = (text: string, size = text.length) => ({ size, text: async () => text })
const map: MapFile = { ...emptyMap(), garage: { id: 'garage', x: 8, z: 21.5, turn: 0 }, roads: [{ id: 'r1', surface: 'asphalt', width: 10, points: [[-60, -30], [60, -30]] }] }

test('open and new are one undo step each', async () => {
  const editor = createEditor()
  const first = editor.getSnapshot().map
  assert.equal((await openFile(editor, file(JSON.stringify(map)))).message, undefined)
  assert.deepEqual(editor.getSnapshot().map, map)
  editor.newMap()
  assert.equal(editor.getSnapshot().map.roads.length, 0)
  assert.notEqual(editor.getSnapshot().map.id, first.id)
  editor.undo()
  assert.deepEqual(editor.getSnapshot().map, map)
  editor.undo()
  assert.equal(editor.getSnapshot().map, first)
  assert.equal(editor.getSnapshot().canUndo, false)
})

test('a wrong file changes nothing', async () => {
  const editor = createEditor()
  const before = editor.getSnapshot()
  for (const wrong of [file('{'), file('{"version": 2}'), file('[]'), file('{}', MAX_FILE_BYTES + 1)]) {
    assert.match((await openFile(editor, wrong)).message ?? '', /^Not opened: /)
  }
  assert.equal(editor.getSnapshot(), before)
})

test('a map with problems opens, but cannot be saved', async () => {
  const bad = { ...map, roads: [{ ...map.roads[0], points: [] }] }
  const editor = createEditor()
  const { problems } = await openFile(editor, file(JSON.stringify(bad)))
  assert.ok(problems?.some(({ id }) => id === 'r1'))
  assert.equal(exportMap(editor.getSnapshot().map, []).text, undefined)
})

test('the exported text reads back as the same map; a warning does not block', () => {
  for (const good of [map, emptyMap()]) {
    const { text } = exportMap(good, [])
    assert.ok(text)
    assert.deepEqual(readMap(JSON.parse(text)).map, good)
  }
  assert.equal(fileName(new Date(2026, 0, 5)), 'map-2026-01-05.json')
})

test('an opened file gets new ids for repeats, so one thing is moved and deleted', async () => {
  const object = { id: 'r1', asset: 'Rock_Single_A', x: 40, z: -60, turn: 0, scale: 1, seed: 1 }
  const editor = createEditor()
  const { problems } = await openFile(editor, file(JSON.stringify({ ...map, objects: [object, { ...object, x: 80 }] })))
  const { roads, objects } = editor.getSnapshot().map
  assert.equal(roads[0].id, 'r1')
  assert.equal(new Set(['r1', ...objects.map(({ id }) => id)]).size, 3)
  assert.ok(problems?.every(({ message }) => message !== 'id is used twice'))
  assert.ok(exportMap(editor.getSnapshot().map, []).text)
  editor.select(objects[1].id)
  editor.remove()
  assert.deepEqual(editor.getSnapshot().map.objects, [objects[0]])
})

test('the saved text has the given bridges and opens again; an empty list gives no field', async () => {
  const bridges = [{ road: 'r1', from: 40, to: 60, ramp: 109.5, height: 6.2 }]
  const { text } = exportMap(map, bridges)
  assert.ok(text)
  assert.deepEqual(JSON.parse(text), { ...map, bridges })
  const editor = createEditor()
  assert.deepEqual(await openFile(editor, file(text)), { problems: [] })
  // The editor never holds them
  assert.deepEqual(editor.getSnapshot().map, map)

  const plain = exportMap(editor.getSnapshot().map, []).text
  assert.ok(plain)
  assert.deepEqual(JSON.parse(plain), map)
  assert.ok(!plain.includes('bridges'))
})

test('a map without heights is saved exactly as before; heights stay, and a written 0 goes', async () => {
  const save = async (text: string) => {
    const editor = createEditor()
    await openFile(editor, file(text))
    return exportMap(editor.getSnapshot().map, []).text
  }
  const flat = JSON.stringify(map)
  assert.equal(await save(flat), flat)
  const high = JSON.stringify({ ...map, roads: [{ ...map.roads[0], points: [[-60, -30], [0, -30, 4.25], [60, -30]] }] })
  assert.equal(await save(high), high)
  assert.equal(await save(flat.replace('[60,-30]', '[60,-30,0]')), flat)
})

test('a garage with the id of a road gets a new id; a map without a garage gets no field', async () => {
  const garage = { id: 'r1', x: 100, z: 200, turn: 1 }
  const editor = createEditor()
  await openFile(editor, file(JSON.stringify({ ...map, garage })))
  const { roads, garage: opened } = editor.getSnapshot().map
  assert.equal(roads[0].id, 'r1')
  assert.ok(opened)
  assert.notEqual(opened.id, 'r1')
  assert.deepEqual({ ...opened, id: 'r1' }, garage)
  assert.equal(Object.hasOwn(freshIds(emptyMap()), 'garage'), false)
})
