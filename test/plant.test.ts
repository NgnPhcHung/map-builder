import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import type { BufferGeometry } from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { plant, recipeNames } from '../src/plant.ts'

const file = await readFile(new URL('../public/models/kit.glb', import.meta.url))
const { scene: kit } = await new GLTFLoader().parseAsync(new Uint8Array(file).buffer, '')

function numbers(geometry: BufferGeometry): number[] {
  return [...['position', 'color', '_sway'].flatMap((name) => [...geometry.getAttribute(name).array]), ...(geometry.index?.array ?? [])]
}

test('the same seed gives the same plant, another seed another one', () => {
  assert.equal(recipeNames(kit).length, 15)
  for (const name of recipeNames(kit)) {
    const make = (seed: number) => numbers(plant(kit, name, { size: 0.9, seed }))
    assert.deepEqual(make(3), make(3), name)
    assert.notDeepEqual(make(3), make(4), name)
    assert.notDeepEqual(make(3), make(0), name)
  }
})

test('the numbers are those of the game', () => {
  const drawn = plant(kit, 'Tree_Almond', { size: 0.9, seed: 3 })
  const sum = (name: string) => Array.from(drawn.getAttribute(name).array).reduce((total, value) => total + value, 0)
  assert.deepEqual([drawn.getAttribute('position').count, drawn.index?.count], [342, 1596])
  for (const [name, want] of Object.entries({ position: 1283.264, color: 112.765, _sway: 503.667 })) assert.ok(Math.abs(sum(name) - want) < 0.01, `${name}: ${sum(name)}`)
})
