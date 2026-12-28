// The grass squares: a colour for the height, lines for high and mixed, dots for a plate. Shapes are built once for each grass list.
import { GRASS, GRASS_SIZE } from './assets.ts'
import type { GrassKind } from './assets.ts'
import type { Camera } from './camera.ts'
import type { Grass } from './map-file.ts'

const CHUNK = 16 // squares on one side of a part that is drawn or left out as a whole
const TILE = 32 // pixels of the pattern of one square
const FLAT = 8 // pixels: a smaller square gets its colour only

type Style = { colour: string; lines: 'none' | 'one' | 'many'; dots: boolean }
const HIGH = 'rgba(27, 94, 32, 0.45)', LOW = 'rgba(139, 195, 74, 0.4)', MIX = 'rgba(175, 150, 20, 0.4)'
const STYLES: Record<GrassKind, Style> = {
  Field_High: { colour: HIGH, lines: 'many', dots: false },
  Plate_High: { colour: HIGH, lines: 'many', dots: true },
  Field_Low: { colour: LOW, lines: 'none', dots: false },
  Plate_Low: { colour: LOW, lines: 'none', dots: true },
  Field_Mix: { colour: MIX, lines: 'one', dots: false },
  Plate_Mix: { colour: MIX, lines: 'one', dots: true },
}

const tiles = new Map<Style, HTMLCanvasElement>()
function tileOf(style: Style) {
  let tile = tiles.get(style)
  if (tile) return tile
  tile = document.createElement('canvas')
  tile.width = tile.height = TILE
  const ctx = tile.getContext('2d')
  if (ctx) {
    ctx.fillStyle = style.colour
    ctx.fillRect(0, 0, TILE, TILE)
    ctx.strokeStyle = ctx.fillStyle = 'rgba(0, 40, 0, 0.55)'
    ctx.lineWidth = 1.5
    ctx.beginPath()
    // Lines that go on in the next square
    if (style.lines === 'one') {
      ctx.moveTo(0, 0)
      ctx.lineTo(TILE, TILE)
    } else if (style.lines === 'many') {
      for (const at of [TILE / 4, (3 * TILE) / 4, (5 * TILE) / 4, (7 * TILE) / 4]) {
        ctx.moveTo(at, 0)
        ctx.lineTo(at - TILE, TILE)
      }
    }
    ctx.stroke()
    if (style.dots) for (const [x, y] of [[0.75, 0.25], [0.25, 0.75]]) ctx.fillRect(x * TILE - 3, y * TILE - 3, 6, 6)
  }
  tiles.set(style, tile)
  return tile
}

type Chunk = { x: number; z: number; paths: Map<Style, Path2D> } // x, z in chunks; the paths in metres
const built = new WeakMap<readonly Grass[], Chunk[]>()

function chunksOf(grass: readonly Grass[]): Chunk[] {
  let chunks = built.get(grass)
  if (chunks) return chunks
  const found = new Map<number, Chunk>()
  for (const { asset, plates } of grass) {
    const kind = GRASS.get(asset)
    if (!kind) continue
    const style = STYLES[kind]
    for (const [column, row] of plates) {
      const x = Math.floor(column / CHUNK), z = Math.floor(row / CHUNK)
      const key = x * 10000 + z
      let chunk = found.get(key)
      if (!chunk) found.set(key, (chunk = { x, z, paths: new Map() }))
      let path = chunk.paths.get(style)
      if (!path) chunk.paths.set(style, (path = new Path2D()))
      path.rect(column * GRASS_SIZE, row * GRASS_SIZE, GRASS_SIZE, GRASS_SIZE)
    }
  }
  chunks = [...found.values()]
  built.set(grass, chunks)
  return chunks
}

export function drawGrass(ctx: CanvasRenderingContext2D, { zoom, panX, panY }: Camera, width: number, height: number, grass: readonly Grass[]) {
  const side = CHUNK * GRASS_SIZE * zoom
  const flat = GRASS_SIZE * zoom < FLAT
  const fills = new Map<Style, string | CanvasPattern>()
  const fillOf = (style: Style) => {
    let fill = fills.get(style)
    if (fill !== undefined) return fill
    const pattern = flat ? null : ctx.createPattern(tileOf(style), 'repeat')
    // One tile is one square; the path and the pattern are both in metres
    pattern?.setTransform({ a: GRASS_SIZE / TILE, d: GRASS_SIZE / TILE })
    fill = pattern ?? style.colour
    fills.set(style, fill)
    return fill
  }
  ctx.save()
  ctx.translate(panX, panY)
  ctx.scale(zoom, zoom)
  for (const { x, z, paths } of chunksOf(grass)) {
    const left = panX + x * side, top = panY + z * side
    if (left > width || top > height || left + side < 0 || top + side < 0) continue
    for (const [style, path] of paths) {
      ctx.fillStyle = fillOf(style)
      ctx.fill(path)
    }
  }
  ctx.restore()
}
