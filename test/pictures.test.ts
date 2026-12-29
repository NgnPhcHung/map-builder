import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { ASSETS, GRASS_KINDS, HOLES, WALL_KINDS } from '../src/assets.ts'
import { CARDS, cellAt } from '../src/pictures.ts'

const assets = [...ASSETS.keys()]

test('the card sheet has the assets, holes, walls and kinds of grass', () => {
  const names = [...assets, ...HOLES.keys(), ...WALL_KINDS.keys(), ...GRASS_KINDS]
  assert.equal(names.length, 62)
  assert.deepEqual([...CARDS.names].sort(), names.sort())
  assert.deepEqual(Object.keys(CARDS.metres).sort(), names)
  for (const name of CARDS.names) assert.ok(CARDS.metres[name] > 0, name)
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

test('the sheet is a WebP file of the size of its cells, below 1.5 MB', async () => {
  const { file, cell, columns, names } = CARDS
  const data = await readFile(new URL(`../public/${file}`, import.meta.url))
  assert.deepEqual(webpSize(data), [columns * cell, Math.ceil(names.length / columns) * cell])
  assert.ok(data.length < 1_500_000, `${data.length} bytes`)
})
