import assert from 'node:assert/strict'
import test from 'node:test'
import { drawItems } from '../src/draw-items.ts'
import { draw } from '../src/draw.ts'
import { createEditor, emptyMap } from '../src/editor.ts'
import type { MapFile } from '../src/map-file.ts'

// Walls are drawn with paths, and Node has none
Object.assign(globalThis, { Path2D: class { moveTo() {} lineTo() {} closePath() {} } })

type Call = { name: string; args: unknown[]; stroke: unknown; alpha: unknown }
/** A canvas context that only writes down what is called, with the styles of that moment. */
function recording() {
  const calls: Call[] = []
  const saved: Record<string, unknown>[] = []
  let style: Record<string, unknown> = { globalAlpha: 1 }
  const ctx: CanvasRenderingContext2D = new Proxy(Object.create(null), {
    get: (_, name: string) => name in style ? style[name] : (...args: unknown[]) => {
      if (name === 'save') saved.push({ ...style })
      if (name === 'restore') style = saved.pop() ?? style
      calls.push({ name, args, stroke: style.strokeStyle, alpha: style.globalAlpha })
      return { width: 0 } // for measureText
    },
    set: (_, name: string, value: unknown) => {
      style[name] = value
      return true
    },
  })
  const named = (name: string) => calls.filter((call) => call.name === name)
  return { ctx, calls, named }
}

const sheet: CanvasImageSource = Object.create(null)
const thing = (asset: string, x = 2, z = 3, turn = 0.5) => ({ id: `${asset} ${x} ${z}`, asset, x, z, turn, scale: 1, seed: 0 })
const mapOf = (parts: Partial<MapFile>): MapFile => ({ ...emptyMap(), gates: [], ...parts })
function drawn(map: MapFile, { zoom = 30, selected, picture = true }: { zoom?: number; selected?: string; picture?: boolean } = {}) {
  const record = recording()
  drawItems(record.ctx, { zoom, panX: 100, panY: 200 }, 800, 600, map, selected, picture ? sheet : undefined)
  return record
}

test('a thing is drawn with its cell of the sheet, turned; without the sheet it is a shape', () => {
  const map = mapOf({ objects: [thing('Tree_Pine')] })
  const { named } = drawn(map)
  // Cell 34 of 8 in a row, 4.64 m wide
  assert.deepEqual(named('drawImage').map((call) => call.args), [[sheet, 512, 1024, 256, 256, -69.6, -69.6, 139.2, 139.2]])
  assert.deepEqual(named('translate').map((call) => call.args), [[160, 290]])
  assert.deepEqual(named('rotate').map((call) => call.args), [[-0.5]])

  const shape = drawn(map, { picture: false })
  assert.equal(shape.named('drawImage').length, 0)
  assert.ok(shape.named('arc').some((call) => call.args[0] === 160 && call.args[1] === 290))
})

test('the picture of a tree is a little see-through, the picture of a rock is not', () => {
  const alphaOf = (asset: string) => drawn(mapOf({ objects: [thing(asset)] })).named('drawImage')[0].alpha
  assert.equal(alphaOf('Rock_Single_A'), 1)
  const tree = alphaOf('Tree_Pine')
  assert.ok(typeof tree === 'number' && tree > 0.5 && tree < 1, `${tree}`)
})

test('in a map with few things a picture starts where the squares end, with many it starts later', () => {
  // 7.2 pixels from the middle to the side at this zoom
  const grass = (count: number) => mapOf({ objects: Array.from({ length: count }, () => thing('Grass_Short_A')) })
  assert.equal(drawn(grass(100), { zoom: 24 }).named('drawImage').length, 100)
  assert.equal(drawn(grass(10_000), { zoom: 24 }).named('drawImage').length, 0)
  // 3 pixels: a square
  assert.equal(drawn(grass(1), { zoom: 10 }).named('drawImage').length, 0)
})

test('a selected gate and hole come after the trees', () => {
  const map = mapOf({
    objects: [thing('Tree_Pine')],
    holes: [{ id: 'hole', asset: 'Road_Pothole', x: 2, z: 3, turn: 0 }],
    gates: [{ id: 'gate', x: 2, z: 3, height: 0, turn: 0, width: 8 }],
  })
  const order = (selected: string | undefined, mark: (call: Call) => boolean) => {
    const { calls } = drawn(map, { selected })
    return calls.findIndex(mark) - calls.findIndex((call) => call.name === 'drawImage')
  }
  const hole = (call: Call) => call.name === 'ellipse'
  const gate = (call: Call) => call.name === 'fillRect'
  assert.ok(order(undefined, hole) < 0 && order(undefined, gate) < 0)
  assert.ok(order('hole', hole) > 0 && order('hole', gate) < 0)
  assert.ok(order('gate', gate) > 0 && order('gate', hole) < 0)
})

test('a selected wall and a wall with an error come after the trees', () => {
  const wall = { id: 'wall', asset: 'Wall_Stone', x: 0, z: 0, turn: 0, pieces: ['Straight'] }
  const editor = createEditor(mapOf({ objects: [thing('Tree_Pine')], walls: [wall] }))
  const after = (selected: string | undefined, errors: string[], colour: string) => {
    const { ctx, calls } = recording()
    const state = { ...editor.getSnapshot(), selection: selected ? { item: selected } : undefined }
    draw(ctx, { zoom: 30, panX: 100, panY: 200 }, 800, 600, state, undefined, new Set(errors), undefined, [], sheet)
    const tree = calls.findIndex((call) => call.name === 'drawImage')
    assert.ok(tree >= 0)
    return calls.findIndex((call) => call.name === 'stroke' && call.stroke === colour) > tree
  }
  assert.equal(after('wall', [], '#1565c0'), true)
  assert.equal(after(undefined, ['wall'], '#d50000'), true)
  // Without a mark it stays under the tree
  assert.equal(after(undefined, [], '#8d6e4a'), false)
})
