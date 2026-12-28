// A copy of the game's src/plant.ts (with randomOf of its layout.ts): copy it again when the game changes it, and keep recipeNames, which is ours
// Builds a tree, bush or big rock from the parts and recipes of kit.glb: the TypeScript version of plant.js, which is described in map-spec.md
import { BufferAttribute, BufferGeometry, Mesh, Quaternion, Vector3 } from 'three'
import type { Object3D } from 'three'

type Part = { p: string; at: number[]; q: number[]; s: number[]; top: number[]; under: number[]; f: number[]; ph: number; spin: number; leaf: number } // p: the mesh; at, q, s: its place, turn and scale; top, under: colours; f, ph: flutter and its phase; spin: how far a seed may turn it, in radians
type Plug = { keep?: number; parts: Part[] } // keep: also a small plant has it
type Recipe = { height: number; stone: number; plugs: Plug[] }
type Options = { size?: number; seed?: number; full?: number } // seed: 0 is as drawn; full: 0 to 1, how many of the plugs that may go are in

const UP = new Vector3(0, 1, 0)

/**
 * The geometry of a recipe of `kit`, the scene of kit.glb. The same seed always gives the same plant.
 * `userData.foliage` has the vertices of the leaves, without the ones that hang on the wood and never move.
 */
export function plant(kit: Object3D, name: string, { size = 1, seed = 0, full = Math.min(1, size) }: Options = {}): BufferGeometry {
  const { height: drawn, stone, plugs: all } = recipeOf(kit, name)
  const random = randomOf(seed)
  const vary = (amount: number) => (seed ? 1 + amount * (2 * random() - 1) : 1)
  // The order of the random calls is that of plant.js, or a seed would give another plant than its preview
  const order = all.map((plug, i) => ({ plug, rank: plug.keep ? -1 : seed ? random() : i })).sort((a, b) => a.rank - b.rank)
  const kept = all.filter(({ keep }) => keep).length
  const plugs = order.slice(0, kept + Math.round((order.length - kept) * Math.min(1, Math.max(0, full))))
  const wide = vary(0.08)
  const tall = vary(0.08)
  const height = drawn * size

  const position: number[] = []
  const color: number[] = []
  const sway: number[] = []
  const index: number[] = []
  const foliage: number[] = []
  const point = new Vector3()
  const turn = new Quaternion()
  const more = new Quaternion()
  for (const part of plugs.flatMap(({ plug }) => plug.parts)) {
    const { points, kinds, corners } = meshOf(kit, name, part.p)
    const first = position.length / 3
    // Leaves shrink less than the wood, or a small plant looks bare
    const grow = part.leaf ? size ** (size < 1 ? 0.75 : 1) * vary(0.1) : size
    const light = part.leaf || stone ? vary(0.08) : 1
    turn.fromArray(part.q)
    if (seed) turn.premultiply(more.setFromAxisAngle(UP, part.spin * (2 * random() - 1)))
    for (let i = 0; i < points.count; i++) {
      point.fromBufferAttribute(points, i)
      point.set(point.x * part.s[0], point.y * part.s[1], point.z * part.s[2]).multiplyScalar(grow).applyQuaternion(turn)
      point.set((point.x + part.at[0] * size) * wide, (point.y + part.at[1] * size) * tall, (point.z + part.at[2] * size) * wide)
      position.push(point.x, point.y, point.z)
      const mix = kinds.getX(i)
      for (let c = 0; c < 3; c++) color.push(Math.min(1, (part.under[c] + (part.top[c] - part.under[c]) * mix) * light))
      // The wind moves every top by up to 1 m, so a low plant gets its share of it
      const lean = stone ? 0 : Math.min(1.1, Math.max(0, point.y / height) ** 1.6) * Math.min(1, height / 8)
      sway.push(lean, (part.f[0] + part.f[1] * kinds.getY(i)) * Math.min(1, size), (part.ph + kinds.getZ(i)) % 1)
      if (part.leaf && kinds.getY(i) > 0) foliage.push(first + i)
    }
    for (let i = 0; i < corners.count; i++) index.push(first + corners.getX(i))
  }

  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new BufferAttribute(new Float32Array(position), 3))
  geometry.setAttribute('color', new BufferAttribute(new Float32Array(color), 3))
  geometry.setAttribute('_sway', new BufferAttribute(new Float32Array(sway), 3))
  geometry.setIndex(index)
  geometry.userData.foliage = foliage
  return geometry
}

// -- What the file has --

function recipeOf(kit: Object3D, name: string): Recipe {
  const recipes = recipesOf(kit)
  const recipe = isRecord(recipes) ? recipes[name] : undefined
  if (recipe === undefined) throw new Error(`kit.glb: missing recipe ${name}`)
  if (!isRecipe(recipe)) throw new Error(`kit.glb: the recipe ${name} has a wrong shape`)
  return recipe
}

function recipesOf(kit: Object3D): unknown {
  const text: unknown = kit.userData.recipes
  return typeof text === 'string' ? JSON.parse(text) : undefined
}

function meshOf(kit: Object3D, name: string, part: string) {
  const mesh = kit.getObjectByName(part)
  const geometry: BufferGeometry | undefined = mesh instanceof Mesh ? mesh.geometry : undefined
  const { position: points, _kit: kinds } = geometry?.attributes ?? {}
  if (!geometry?.index || !points || !kinds) throw new Error(`kit.glb: missing or wrong mesh ${part} of ${name}`)
  return { points, kinds, corners: geometry.index }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

function isRecipe(value: unknown): value is Recipe {
  return isRecord(value) && areNumbers([value.height, value.stone], 2) && Array.isArray(value.plugs) && value.plugs.every(isPlug)
}

function isPlug(value: unknown): value is Plug {
  return isRecord(value) && Array.isArray(value.parts) && value.parts.every(isPart)
}

function isPart(value: unknown): value is Part {
  if (!isRecord(value) || typeof value.p !== 'string') return false
  const { at, q, s, top, under, f, ph, spin, leaf } = value
  return [at, s, top, under].every((list) => areNumbers(list, 3)) && areNumbers(q, 4) && areNumbers(f, 2) && areNumbers([ph, spin, leaf], 3)
}

function areNumbers(value: unknown, count: number): boolean {
  return Array.isArray(value) && value.length === count && value.every(Number.isFinite)
}

export function recipeNames(kit: Object3D): string[] {
  const recipes = recipesOf(kit)
  if (!isRecord(recipes)) throw new Error('kit.glb: no recipes')
  return Object.keys(recipes)
}

/** Numbers from 0 to 1, always the same ones for a seed. */
export function randomOf(seed: number): () => number {
  let state = seed * 0x9e3779b9
  return () => {
    state = (state + 0x6d2b79f5) | 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
