import type { Bridge } from './bridges.ts'
import { gridStep, screenToWorld, worldToScreen } from './camera.ts'
import type { Camera } from './camera.ts'
import { lineOf, partOf } from './curve.ts'
import type { Box, Point, RoadPoint } from './curve.ts'
import { drawGrass } from './draw-grass.ts'
import { drawChosen, drawErrors, drawItems, drawWalls } from './draw-items.ts'
import { WIDTHS, extendedRoad, isPaintTool, isRoadTool } from './editor.ts'
import type { EditorState, Surface } from './editor.ts'
import { GRIP } from './handles.ts'
import type { Handle } from './handles.ts'
import type { Found } from './items.ts'
import { HOUSE, KEEP_FREE, PLAYER_START } from './map-file.ts'
import type { MapFile, Wall } from './map-file.ts'
import type { PictureState } from './picture-store.ts'
import { toWorld } from './picture.ts'

export const COLOURS: Record<Surface, string> = { asphalt: '#55585e', dirt: '#b08454', sand: '#e9c46a', wet: '#6b4527' }

/** The thing a click would add to `map`, drawn as the map draws it once it is there. The caller makes it half clear. */
export function drawGhost(ctx: CanvasRenderingContext2D, cam: Camera, width: number, height: number, thing: Found, map: MapFile, sheet?: CanvasImageSource) {
  if (thing.kind === 'wall') return drawWalls(ctx, cam, width, height, [thing.value], undefined, new Set())
  const alone = { ...map, objects: thing.kind === 'object' ? [thing.value] : [], holes: thing.kind === 'hole' ? [thing.value] : [], gates: thing.kind === 'gate' ? [thing.value] : [] }
  drawItems(ctx, cam, width, height, alone, undefined, sheet, { objects: map.objects.length, gates: map.gates.length })
}

/** The round handle of the turn, or the (+) at an end of a road. */
function drawHandle(ctx: CanvasRenderingContext2D, [x, y]: Point, kind: Handle['kind']) {
  ctx.beginPath()
  ctx.arc(x, y, GRIP, 0, 2 * Math.PI)
  ctx.fillStyle = kind === 'turn' ? '#fff' : '#1565c0'
  ctx.fill()
  ctx.strokeStyle = kind === 'turn' ? '#1565c0' : '#fff'
  ctx.lineWidth = 2
  ctx.stroke()
  ctx.beginPath()
  if (kind === 'turn') ctx.arc(x, y, 4, 0, 1.5 * Math.PI)
  else {
    ctx.moveTo(x - 5, y)
    ctx.lineTo(x + 5, y)
    ctx.moveTo(x, y - 5)
    ctx.lineTo(x, y + 5)
  }
  ctx.stroke()
}

/** Sizes are CSS pixels: the caller has already scaled the context for the screen density. */
export function draw(ctx: CanvasRenderingContext2D, cam: Camera, width: number, height: number, state: EditorState, mouse?: Point, errors: ReadonlySet<string> = new Set(), picture?: PictureState<ImageBitmap>, bridges: readonly Bridge[] = [], sheet?: CanvasImageSource, handles: readonly Handle[] = []) {
  ctx.fillStyle = '#f4f2ec'
  ctx.fillRect(0, 0, width, height)

  const loaded = picture?.loaded
  if (loaded?.shown) {
    const { image, place, opacity } = loaded
    ctx.save()
    ctx.globalAlpha = opacity
    ctx.translate(...worldToScreen(cam, [place.x, place.z]))
    ctx.rotate(-place.turn)
    ctx.scale(place.scale * cam.zoom, place.scale * cam.zoom)
    ctx.drawImage(image, -image.width / 2, -image.height / 2)
    ctx.restore()
  }

  // Over the picture, under the grid, the roads and all things
  if (state.map.grass) drawGrass(ctx, cam, width, height, state.map.grass)

  const step = gridStep(cam.zoom, 20)
  const [minX, minZ] = screenToWorld(cam, 0, 0)
  const [maxX, maxZ] = screenToWorld(cam, width, height)
  const line = (value: number, vertical: boolean) => {
    const [x, y] = worldToScreen(cam, [value, value])
    ctx.fillStyle = value === 0 ? '#555' : '#d5d1c6'
    const thick = value === 0 ? 2 : 1
    if (vertical) ctx.fillRect(x - thick / 2, 0, thick, height)
    else ctx.fillRect(0, y - thick / 2, width, thick)
  }
  for (let i = Math.ceil(minX / step); i * step <= maxX; i++) line(i * step, true)
  for (let i = Math.ceil(minZ / step); i * step <= maxZ; i++) line(i * step, false)

  const selected = state.map.roads.find((road) => road.id === state.selection?.road)
  // edge: the colour of the sides of a raised part. start: metres of the road before the first sample, for the dashes
  const road = (samples: Point[], surface: Surface, metres: number, marked: boolean, wrong = false, edge?: string, start = 0) => {
    const path = new Path2D()
    for (const sample of samples) path.lineTo(...worldToScreen(cam, sample))
    const thick = Math.max(metres * cam.zoom, 2)
    ctx.lineJoin = 'round'
    if (wrong) {
      ctx.strokeStyle = '#d50000'
      ctx.lineWidth = thick + (marked ? 10 : 6)
      ctx.stroke(path)
    }
    if (marked) {
      ctx.strokeStyle = '#1565c0'
      ctx.lineWidth = thick + 4
      ctx.stroke(path)
    }
    const colour = COLOURS[surface]
    ctx.strokeStyle = edge ?? colour
    ctx.lineWidth = thick
    ctx.stroke(path)
    if (edge) {
      // The edge is inside the width of the road, so the marks of selection and error stay around it
      ctx.strokeStyle = colour
      ctx.lineWidth = thick - 2 * Math.min(Math.max(0.5 * cam.zoom, 2), thick / 4)
      ctx.stroke(path)
    }
    if (surface === 'asphalt' && thick > 8) {
      ctx.strokeStyle = '#f2f2f2'
      ctx.lineWidth = Math.max(0.15 * cam.zoom, 1)
      ctx.setLineDash([3 * cam.zoom, 3 * cam.zoom])
      ctx.lineDashOffset = start * cam.zoom
      ctx.stroke(path)
      ctx.lineDashOffset = 0
      ctx.setLineDash([])
    }
  }
  // The road being drawn, with its curve to the mouse
  const drawn = [...state.draft]
  const end = drawn.at(-1)
  if (end && mouse && Math.hypot(mouse[0] - end[0], mouse[1] - end[1]) * cam.zoom > 1) drawn.push(mouse)
  const { extending } = state
  const longer = state.map.roads.find(({ id }) => id === extending?.road)
  // A road that gets longer is drawn whole, in its place in the list, with its new curve
  for (const item of state.map.roads) road(lineOf(extending && item === longer ? extendedRoad(item, extending.end, drawn.slice(1)).points : item.points).samples, item.surface, item.width, item === selected, errors.has(item.id))

  // Raised parts after all roads, so they are over all of them. A bridge can be older than the map.
  for (const { road: id, from, to, ramp } of bridges) {
    const item = state.map.roads.find((other) => other.id === id)
    if (item?.surface !== 'asphalt') continue
    const raised = (start: number, end: number, edge: string) => road(partOf(lineOf(item.points), start, end), item.surface, item.width, item === selected, errors.has(item.id), edge, Math.max(start, 0))
    raised(from - ramp, to + ramp, '#b4b8bf') // the ramps: a light edge
    raised(from, to, '#141518') // over it the flat top: a dark edge
  }

  if (!longer && isRoadTool(state.tool) && drawn.length >= 2) road(lineOf(drawn).samples, state.tool, WIDTHS[state.tool], false)

  const box = ({ minX, maxX, minZ, maxZ }: Box, fill: string, stroke: string, label: string) => {
    const [x, y] = worldToScreen(cam, [minX, minZ])
    const w = (maxX - minX) * cam.zoom, h = (maxZ - minZ) * cam.zoom
    ctx.fillStyle = fill
    ctx.fillRect(x, y, w, h)
    ctx.strokeStyle = stroke
    ctx.lineWidth = 1.5
    ctx.strokeRect(x, y, w, h)
    ctx.fillStyle = '#222'
    if (w > 90 && h > 30 && ctx.measureText(label).width < w) ctx.fillText(label, x + w / 2, y + h / 2)
  }
  ctx.font = '12px system-ui, sans-serif'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  // With gates the map is a piece of the road: the garage is not part of it, so it is faded
  const joined = state.map.gates.length > 0
  ctx.globalAlpha = joined ? 0.25 : 1
  box(KEEP_FREE, 'rgba(230, 150, 30, 0.3)', '#b56f00', 'Keep free')
  box(HOUSE, 'rgba(80, 100, 130, 0.45)', '#34445c', joined ? 'Garage (not used with gates)' : 'Garage (locked)')

  // The door looks to -z
  const [left, top] = worldToScreen(cam, [HOUSE.minX, HOUSE.minZ])
  const [right] = worldToScreen(cam, [HOUSE.maxX, HOUSE.minZ])
  ctx.fillStyle = '#c62828'
  ctx.fillRect(left, top - 3, right - left, 6)
  if (!joined && right - left > 90) ctx.fillText('Door side', (left + right) / 2, top + 14)

  const [px, py] = worldToScreen(cam, PLAYER_START)
  ctx.fillStyle = '#1b7f3a'
  ctx.beginPath()
  ctx.arc(px, py, 5, 0, 2 * Math.PI)
  ctx.fill()
  // Zoomed out, it would be drawn over the garage label in the middle of the house
  const [, middle] = worldToScreen(cam, [PLAYER_START[0], (HOUSE.minZ + HOUSE.maxZ) / 2])
  if (!joined && right - left > 90 && middle - py >= 28) ctx.fillText('Player start', px, py + 14)

  ctx.globalAlpha = 1

  // A marked wall comes after the things: a tree must not hide its blue or red
  const marked = (wall: Wall) => wall.id === state.selection?.item || errors.has(wall.id)
  drawWalls(ctx, cam, width, height, state.map.walls.filter((wall) => !marked(wall)), undefined, errors)
  drawItems(ctx, cam, width, height, state.map, state.selection?.item, sheet)
  drawWalls(ctx, cam, width, height, state.map.walls.filter(marked), state.selection?.item, errors)
  if (state.chosen.length) drawChosen(ctx, cam, width, height, state.map.objects, state.chosen)
  if (errors.size) drawErrors(ctx, cam, width, height, state.map, errors)

  if (isPaintTool(state.tool) && mouse) {
    ctx.beginPath()
    ctx.arc(...worldToScreen(cam, mouse), (state.tool === 'grass' ? state.grassPainting : state.painting).radius * cam.zoom, 0, 2 * Math.PI)
    ctx.strokeStyle = '#1565c0'
    ctx.lineWidth = 1.5
    ctx.stroke()
  }

  // Under the points of the road: a press takes a point first
  for (const { at, kind } of handles) drawHandle(ctx, worldToScreen(cam, at), kind)

  // Points last, so the garage never hides them
  const points: readonly RoadPoint[] = state.draft.length ? state.draft : (selected?.points ?? [])
  // For the heights beside the handles
  ctx.save()
  ctx.font = 'bold 12px system-ui, sans-serif'
  ctx.textAlign = 'left'
  ctx.textBaseline = 'middle'
  ctx.lineJoin = 'round'
  points.forEach(([wx, wz, height], i) => {
    const [x, y] = worldToScreen(cam, [wx, wz])
    ctx.beginPath()
    ctx.arc(x, y, 5, 0, 2 * Math.PI)
    ctx.fillStyle = !state.draft.length && i === state.selection?.point ? '#1565c0' : '#fff'
    ctx.fill()
    ctx.strokeStyle = '#1565c0'
    ctx.lineWidth = 2
    ctx.stroke()
    if (!height) return
    const label = `${Math.round(height * 100) / 100} m`
    // White around the letters: readable on the picture and on the road
    ctx.strokeStyle = '#fff'
    ctx.lineWidth = 3
    ctx.strokeText(label, x + 9, y)
    ctx.fillStyle = '#0d47a1'
    ctx.fillText(label, x + 9, y)
  })
  ctx.restore()

  if (state.tool === 'scale' && loaded?.shown && picture) {
    const marks = picture.points.map((point) => worldToScreen(cam, toWorld(loaded.place, loaded.image, point)))
    const path = new Path2D()
    for (const [x, y] of marks) path.lineTo(x, y)
    for (const [x, y] of marks) {
      path.moveTo(x - 7, y)
      path.lineTo(x + 7, y)
      path.moveTo(x, y - 7)
      path.lineTo(x, y + 7)
    }
    ctx.strokeStyle = '#d500f9'
    ctx.lineWidth = 2
    ctx.stroke(path)
  }
}
