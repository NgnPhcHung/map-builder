// Simple top view of gates, holes and objects. No allocation for each object; one big path for a group is slow in Chrome.
import { ASSETS, HOLES } from './assets.ts'
import type { Asset } from './assets.ts'
import type { Camera } from './camera.ts'
import type { Point } from './curve.ts'
import { GATE_DEPTH } from './items.ts'
import { LIMITS } from './map-file.ts'
import type { MapFile, MapObject, Wall } from './map-file.ts'
import { areaOf, onPiece, placesOf, toWorld } from './walls.ts'

const MIN_RADIUS = 3 // pixels
const TINY = 4 // pixels: up to this radius a square, no path and no outline
const SPRITE = 64 // pixels, radius of the crown picture
const CROWN = 'rgba(46, 125, 50, 0.16)'

let crownSprite: HTMLCanvasElement | undefined
/** One picture of a crown: copying it is much cheaper than a path for each small tree. */
function crownPicture() {
  if (crownSprite) return crownSprite
  crownSprite = document.createElement('canvas')
  crownSprite.width = crownSprite.height = SPRITE * 2
  const ctx = crownSprite.getContext('2d')
  if (ctx) {
    ctx.fillStyle = CROWN
    ctx.arc(SPRITE, SPRITE, SPRITE, 0, 2 * Math.PI)
    ctx.fill()
  }
  return crownSprite
}

// Corners at radius 1, own x then own z; the far corner along x shows the turn
const ROCK = [1, 0, 0.35, 0.75, -0.6, 0.65, -0.75, -0.5, 0.3, -0.85]
const SMALL = [1, 0, -0.6, 0.75, -0.6, -0.75]
const BRANCH = [1, 0, 0, 0.25, -1, 0, 0, -0.25]
const BUSH = [1, 0, 0.5, 0.87, -0.5, 0.87, -1, 0, -0.5, -0.87, 0.5, -0.87]

const STYLES: [Asset['group'], string, string][] = [
  ['small', '#c0ca33', '#6b7300'],
  ['bush', 'rgba(124, 179, 66, 0.6)', '#4b7a1f'],
  ['rock', '#9e9e9e', '#4a4a4a'],
  ['tree', '#2e7d32', '#0f3d13'],
]

/** The hill area light with a dashed edge, the wall line thick in front of it. Errors: a red edge and "!". */
export function drawWalls(ctx: CanvasRenderingContext2D, { zoom, panX, panY }: Camera, width: number, height: number, walls: readonly Wall[], selected: string | undefined, errors: ReadonlySet<string>) {
  const screen = ([x, z]: Point): Point => [panX + x * zoom, panY + z * zoom]
  const trace = (path: Path2D, points: readonly Point[]) => points.forEach((point, i) => (i ? path.lineTo(...screen(point)) : path.moveTo(...screen(point))))
  for (const wall of walls) {
    const area = areaOf(wall)
    const [left, top] = screen([area.minX, area.minZ]), [right, bottom] = screen([area.maxX, area.maxZ])
    if (right < -10 || left > width + 10 || bottom < -10 || top > height + 10) continue
    const wrong = errors.has(wall.id), marked = wall.id === selected

    const ground = new Path2D()
    for (const { points } of area.shapes) {
      trace(ground, points)
      ground.closePath()
    }
    ctx.fillStyle = 'rgba(141, 110, 74, 0.25)'
    for (const { points } of area.shapes) {
      const one = new Path2D()
      trace(one, points)
      ctx.fill(one)
    }
    // Piece borders thin and dashed
    ctx.setLineDash([4, 3])
    ctx.lineWidth = wrong || marked ? 2 : 1
    ctx.strokeStyle = wrong ? '#d50000' : marked ? '#1565c0' : '#8d6e4a'
    ctx.stroke(ground)
    ctx.setLineDash([])

    const places = placesOf(wall)
    const line = new Path2D()
    trace(line, [...wall.pieces.flatMap((piece, i) => [0, 0.25, 0.5, 0.75].map((part) => onPiece(places[i], piece, part))), [places[places.length - 1].x, places[places.length - 1].z]])
    const thick = Math.max(0.8 * zoom, 4)
    if (marked || wrong) {
      ctx.strokeStyle = marked ? '#1565c0' : '#d50000'
      ctx.lineWidth = thick + 5
      ctx.stroke(line)
    }
    ctx.strokeStyle = '#4e342e'
    ctx.lineWidth = thick
    ctx.stroke(line)
    // A bar across each end of the row
    const ends = new Path2D()
    for (const place of [places[0], places[places.length - 1]]) {
      const [x, y] = screen([place.x, place.z]), [bx, by] = screen(toWorld(place, [0, 1]))
      const size = thick + 3, dx = (bx - x) / zoom, dy = (by - y) / zoom
      ends.moveTo(x - dx * size, y - dy * size)
      ends.lineTo(x + dx * size * 2, y + dy * size * 2)
    }
    ctx.lineWidth = 3
    ctx.stroke(ends)
    if (wrong) {
      const [x, y] = screen([places[0].x, places[0].z])
      ctx.fillStyle = '#d50000'
      ctx.font = 'bold 18px system-ui, sans-serif'
      ctx.fillText('!', x, y - thick - 12)
    }
  }
}

/** A red square around each object, hole and gate with an error, also one of an unknown asset. */
export function drawErrors(ctx: CanvasRenderingContext2D, { zoom, panX, panY }: Camera, width: number, height: number, { gates, holes, objects }: MapFile, errors: ReadonlySet<string>) {
  ctx.strokeStyle = '#d50000'
  ctx.lineWidth = 2
  const mark = ({ id, x, z }: { id: string; x: number; z: number }, metres: number) => {
    if (!errors.has(id)) return
    const r = Math.max(Math.min(metres, LIMITS.width) * zoom, MIN_RADIUS) + 3
    const px = panX + x * zoom, py = panY + z * zoom
    if (px >= -r && px <= width + r && py >= -r && py <= height + r) ctx.strokeRect(px - r, py - r, 2 * r, 2 * r)
  }
  for (const item of objects) mark(item, (ASSETS.get(item.asset)?.radius ?? 0) * item.scale)
  for (const item of holes) mark(item, (HOLES.get(item.asset)?.length ?? 0) / 2)
  for (const item of gates) mark(item, item.width / 2)
}

export function drawItems(ctx: CanvasRenderingContext2D, cam: Camera, width: number, height: number, { gates, holes, objects }: MapFile, selected?: string) {
  const { zoom, panX, panY } = cam
  let marked: MapObject | undefined
  ctx.lineWidth = 1

  for (const { id, x, z, turn, width: metres } of gates) {
    ctx.save()
    ctx.translate(panX + x * zoom, panY + z * zoom)
    ctx.rotate(-turn)
    const deep = Math.max(GATE_DEPTH * zoom, 6), long = Math.max(metres * zoom, 12)
    ctx.fillStyle = 'rgba(123, 31, 162, 0.75)'
    ctx.fillRect(-deep / 2, -long / 2, deep, long)
    // The arrow shows the riding direction
    ctx.beginPath()
    ctx.moveTo(-deep / 2 - 12, 0)
    ctx.lineTo(deep / 2 + 4, 0)
    ctx.strokeStyle = '#7b1fa2'
    ctx.lineWidth = 3
    ctx.stroke()
    ctx.beginPath()
    ctx.moveTo(deep / 2 + 14, 0)
    ctx.lineTo(deep / 2 + 3, -7)
    ctx.lineTo(deep / 2 + 3, 7)
    ctx.fillStyle = '#7b1fa2'
    ctx.fill()
    if (id === selected) {
      ctx.strokeStyle = '#1565c0'
      ctx.lineWidth = 3
      ctx.strokeRect(-deep / 2 - 3, -long / 2 - 3, deep + 6, long + 6)
    }
    ctx.restore()
  }

  for (const { id, asset, x, z, turn } of holes) {
    const size = HOLES.get(asset)
    const px = panX + x * zoom, py = panY + z * zoom
    if (!size) continue
    // Both sides grow together, so the turn stays visible
    const grow = Math.max(zoom, 10 / size.width) / 2
    const rx = size.length * grow, ry = size.width * grow
    if (px < -rx || px > width + rx || py < -rx || py > height + rx) continue
    ctx.beginPath()
    ctx.ellipse(px, py, rx, ry, -turn, 0, 2 * Math.PI)
    ctx.fillStyle = '#1a1208'
    ctx.fill()
    ctx.strokeStyle = id === selected ? '#1565c0' : '#ff9800'
    ctx.lineWidth = id === selected ? 4 : 1.5
    ctx.stroke()
    ctx.beginPath()
    ctx.moveTo(px - rx * Math.cos(turn), py + rx * Math.sin(turn))
    ctx.lineTo(px + rx * Math.cos(turn), py - rx * Math.sin(turn))
    ctx.lineWidth = 1
    ctx.stroke()
  }

  // Crowns first, so every trunk is on top
  ctx.fillStyle = CROWN
  for (const item of objects) {
    const crown = ASSETS.get(item.asset)?.crown
    if (!crown) continue
    const r = crown * item.scale * zoom
    const x = panX + item.x * zoom, y = panY + item.z * zoom
    if (r <= MIN_RADIUS || x < -r || x > width + r || y < -r || y > height + r) continue
    if (r <= SPRITE) ctx.drawImage(crownPicture(), x - r, y - r, 2 * r, 2 * r)
    else {
      ctx.beginPath()
      ctx.arc(x, y, r, 0, 2 * Math.PI)
      ctx.fill()
    }
  }

  for (const [group, fill, stroke] of STYLES) {
    ctx.fillStyle = fill
    ctx.strokeStyle = stroke
    ctx.lineWidth = 1
    for (const item of objects) {
      const asset = ASSETS.get(item.asset)
      if (asset?.group !== group) continue
      if (item.id === selected) marked = item
      const r = Math.max(asset.radius * item.scale * zoom, MIN_RADIUS)
      const x = panX + item.x * zoom, y = panY + item.z * zoom
      if (x < -r || x > width + r || y < -r || y > height + r) continue
      if (r <= TINY) {
        ctx.fillRect(x - 0.8 * r, y - 0.8 * r, 1.6 * r, 1.6 * r)
        continue
      }
      ctx.beginPath()
      if (group === 'tree') ctx.arc(x, y, r, 0, 2 * Math.PI)
      else {
        const shape = group === 'rock' ? ROCK : group === 'bush' ? BUSH : item.asset.startsWith('Branch') ? BRANCH : SMALL
        const cos = Math.cos(item.turn) * r, sin = Math.sin(item.turn) * r
        for (let i = 0; i < shape.length; i += 2) {
          const px = x + shape[i] * cos + shape[i + 1] * sin, py = y - shape[i] * sin + shape[i + 1] * cos
          if (i === 0) ctx.moveTo(px, py)
          else ctx.lineTo(px, py)
        }
        ctx.closePath()
      }
      ctx.fill()
      ctx.stroke()
    }
  }

  if (marked) {
    ctx.beginPath()
    ctx.arc(panX + marked.x * zoom, panY + marked.z * zoom, Math.max((ASSETS.get(marked.asset)?.radius ?? 0) * marked.scale * zoom, MIN_RADIUS) + 3, 0, 2 * Math.PI)
    ctx.strokeStyle = '#1565c0'
    ctx.lineWidth = 3
    ctx.stroke()
  }

  // Last and not rotated: readable on top of everything
  ctx.save()
  ctx.font = 'bold 12px system-ui, sans-serif'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.lineWidth = 3
  ctx.strokeStyle = '#fff'
  ctx.fillStyle = '#4a148c'
  for (const [i, { x, z, turn, width: metres }] of gates.entries()) {
    // Past one end of the gate bar
    const away = Math.max(metres * zoom, 12) / 2 + 12
    const px = panX + x * zoom + Math.sin(turn) * away, py = panY + z * zoom + Math.cos(turn) * away
    const label = i === 0 ? 'In' : 'Out'
    ctx.strokeText(label, px, py)
    ctx.fillText(label, px, py)
  }
  ctx.restore()
}
