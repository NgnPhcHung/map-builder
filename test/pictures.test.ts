import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { ASSETS, GRASS_KINDS, HOLES, WALL_KINDS } from '../src/assets.ts'
import { CARDS, LEAVES, TOP, cellAt } from '../src/pictures.ts'

const assets = [...ASSETS.keys()]

test('the top sheet has each of the 48 assets once, and its square is large enough for the thing', () => {
  assert.equal(assets.length, 48)
  assert.deepEqual(Object.keys(TOP.metres), assets)
  for (const [name, { crown, radius }] of ASSETS) {
    assert.ok(TOP.metres[name] > 0, name)
    assert.ok(TOP.metres[name] >= 2 * (crown ?? radius) * 0.8, `${name}: ${TOP.metres[name]} m is too small`)
  }
})

test('the card sheet has the assets, holes, walls and kinds of grass', () => {
  const names = [...assets, ...HOLES.keys(), ...WALL_KINDS.keys(), ...GRASS_KINDS]
  assert.equal(names.length, 62)
  assert.deepEqual([...CARDS.names].sort(), names.sort())
  assert.deepEqual(Object.keys(CARDS.metres).sort(), names)
  for (const name of CARDS.names) assert.ok(CARDS.metres[name] > 0, name)
})

test('each tree has a circle of leaves inside its picture', () => {
  assert.deepEqual(Object.keys(LEAVES), [...ASSETS].filter(([, { crown }]) => crown).map(([name]) => name))
  for (const [name, { x, z, radius }] of Object.entries(LEAVES)) {
    assert.ok(radius > 0 && Math.max(Math.abs(x), Math.abs(z)) + radius <= TOP.metres[name] / 2, name)
  }
})

test('a cell is found row by row', () => {
  assert.deepEqual(cellAt(0, 256, 8), [0, 0])
  assert.deepEqual(cellAt(7, 256, 8), [1792, 0])
  assert.deepEqual(cellAt(9, 256, 8), [256, 256])
})

/** The size of the picture in a WebP file, in pixels. */
function webpSize(data: Buffer): [number, number] {
  assert.equal(data.toString('ascii', 0, 4), 'RIFF')
  assert.equal(data.toString('ascii', 8, 12), 'WEBP')
  const chunk = data.toString('ascii', 12, 16)
  if (chunk === 'VP8X') return [data.readUIntLE(24, 3) + 1, data.readUIntLE(27, 3) + 1]
  if (chunk === 'VP8L') return [(data.readUInt32LE(21) & 0x3fff) + 1, ((data.readUInt32LE(21) >>> 14) & 0x3fff) + 1]
  assert.equal(chunk, 'VP8 ')
  return [data.readUInt16LE(26) & 0x3fff, data.readUInt16LE(28) & 0x3fff]
}

test('both sheets are WebP files of the size of their cells, together below 1.5 MB', async () => {
  let bytes = 0
  for (const [{ file, cell, columns }, count] of [[TOP, assets.length], [CARDS, CARDS.names.length]] as const) {
    const data = await readFile(new URL(`../public/${file}`, import.meta.url))
    bytes += data.length
    assert.deepEqual(webpSize(data), [columns * cell, Math.ceil(count / columns) * cell], file)
  }
  assert.ok(bytes < 1_500_000, `${bytes} bytes`)
})
