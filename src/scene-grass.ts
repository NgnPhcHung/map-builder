// The grass of the 3D view: the squares of one plate name in one piece of ground are one shape, drawn many times.
import { BufferAttribute, BufferGeometry, DoubleSide, InstancedBufferAttribute, InstancedMesh, LOD, Matrix4, MeshLambertMaterial, Object3D } from 'three'
import type { Material, WebGLProgramParametersWithUniforms } from 'three'
import { GRASS_SIZE } from './assets.ts'
import { distanceToRoad, lineOf } from './curve.ts'
import type { Point, RoadLine } from './curve.ts'
import type { Grass, GrassSquare, Road } from './map-file.ts'
import type { Models } from './models.ts'
import { lengthOf, nearestOn } from './road-shape.ts'

const PIECE = 8 // squares along one side of a piece, so a piece is 32 m
const FAR = 45 // metres from the camera
const GONE = 200
const CLEAR = 0.4 // metres from the road edge without blades
const CORNER = 2.83 // metres from the middle of a square to its corner
const STEM = 0.3 // metres, a blade that starts higher is a loose seed head
const BLADES = ['position', 'color', 'foot'] // the attributes of a plate that all its pieces share

// -- Feet of the blades --

const cut = new WeakMap<BufferGeometry, BufferGeometry>()

/** For each corner the foot of its blade [x, z], without the ground part of the plate. */
export function bladesOf(plate: BufferGeometry): BufferGeometry {
  let blades = cut.get(plate)
  if (!blades) cut.set(plate, (blades = withFeet(plate)))
  return blades
}

// The method of rootsOf in 3d-research/grass/move/grass.ts
function withFeet(plate: BufferGeometry): BufferGeometry {
  const { position, color, _sway: sway } = plate.attributes
  const index = plate.index?.array ?? []
  const lead = Int32Array.from({ length: position.count }, (_, i) => i)
  const find = (i: number): number => {
    while (lead[i] !== i) i = lead[i] = lead[lead[i]]
    return i
  }
  for (let i = 0; i < index.length; i += 3) {
    lead[find(index[i + 1])] = find(index[i])
    lead[find(index[i + 2])] = find(index[i])
  }
  const pieces = new Map<number, number[]>()
  for (let i = 0; i < position.count; i++) {
    const corners = pieces.get(find(i))
    if (corners) corners.push(i)
    else pieces.set(find(i), [i])
  }

  // The wind does not move the ground
  const blades = [...pieces]
    .filter(([, corners]) => corners.some((i) => sway.getX(i) > 0))
    .map(([piece, corners]) => {
      const low = Math.min(...corners.map((i) => position.getY(i)))
      const feet = corners.filter((i) => position.getY(i) < low + 0.01)
      const mean = (of: (i: number) => number) => feet.reduce((sum, i) => sum + of(i), 0) / feet.length
      return { piece, corners, low, x: mean((i) => position.getX(i)), z: mean((i) => position.getZ(i)) }
    })
  const stems = blades.filter(({ low }) => low < STEM)
  const foot = new Float32Array(position.count * 2)
  for (const { corners, low, x, z } of blades) {
    let at = { x, z, away: Infinity }
    if (low >= STEM) {
      for (const stem of stems) {
        for (const i of stem.corners) {
          const away = Math.hypot(position.getX(i) - x, position.getY(i) - low, position.getZ(i) - z)
          if (away < at.away) at = { x: stem.x, z: stem.z, away }
        }
      }
    }
    for (const i of corners) foot.set([at.x, at.z], i * 2)
  }

  const kept = new Set(blades.map(({ piece }) => piece))
  return new BufferGeometry()
    .setAttribute('position', position)
    .setAttribute('color', color)
    .setAttribute('foot', new BufferAttribute(foot, 2))
    .setIndex(Array.from(index).filter((_, i) => kept.has(find(index[i - (i % 3)]))))
}

// -- Cuts at the roads --

/** The two nearest roads of a square as lines: [normal x, normal z, offset, reach]. Reach 0 means none. */
export function cutsOf(middle: Point, roads: readonly { half: number; line: RoadLine }[]): [number[], number[]] {
  const near: { edge: number; line: number[] }[] = []
  for (const { half, line } of roads) {
    const reach = half + CLEAR
    const on = nearestOn(middle, line, reach + CORNER)
    if (!on) continue
    const [x, z] = on.at, [dx, dz] = on.along
    near.push({ edge: Math.hypot(middle[0] - x, middle[1] - z) - half, line: [-dz, dx, dx * z - dz * x, reach] })
  }
  near.sort((a, b) => a.edge - b.edge)
  return [near[0]?.line ?? [0, 0, 0, 0], near[1]?.line ?? [0, 0, 0, 0]]
}

// -- Shader --

// A blade whose foot is on a road: all its corners go to one point, so it has no area
const CUT = `#include <begin_vertex>
vec2 ground = (modelMatrix * instanceMatrix * vec4(foot.x, 0.0, foot.y, 1.0)).xz;
if (abs(dot(ground, cutA.xy) - cutA.z) < cutA.w || abs(dot(ground, cutB.xy) - cutB.z) < cutB.w) transformed = vec3(foot.x, 0.0, foot.y);`

// Blades are lit almost as the ground is, as in the game
const LIGHT = `#include <normal_fragment_begin>
normal = normalize(mix(normal, normalize((viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz), 0.85));`

function changeShader(shader: WebGLProgramParametersWithUniforms) {
  shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>\nattribute vec4 cutA;\nattribute vec4 cutB;\nattribute vec2 foot;').replace('#include <begin_vertex>', CUT)
  shader.fragmentShader = shader.fragmentShader.replace('#include <normal_fragment_begin>', LIGHT)
}

// -- Pieces --

const farOf = (name: string): string => (name.startsWith('Grass_Field_High_') ? 'Grass_Field_High_Far' : name.startsWith('Grass_Field_') ? 'Grass_Field_Low_Far' : name)

type Line = { half: number; line: RoadLine }
type Piece = { asset: string; x: number; z: number; squares: GrassSquare[] } // x, z: the middle of the piece in metres

/** The squares of each plate name in each piece of ground. */
function byPiece(grass: readonly Grass[]): Map<string, Piece> {
  const pieces = new Map<string, Piece>()
  for (const { asset, plates } of grass) {
    for (const square of plates) {
      const column = Math.floor(square[0] / PIECE), row = Math.floor(square[1] / PIECE)
      const key = `${asset} ${column} ${row}`
      let piece = pieces.get(key)
      if (!piece) pieces.set(key, (piece = { asset, x: (column + 0.5) * PIECE * GRASS_SIZE, z: (row + 0.5) * PIECE * GRASS_SIZE, squares: [] }))
      piece.squares.push(square)
    }
  }
  return pieces
}

/** The lines of the roads that cut blades, each by all that its cut depends on. */
function linesOf(roads: readonly Road[]): Map<string, Line> {
  const lines = new Map<string, Line>()
  for (const road of roads) {
    if (!(road.width > 0 && lengthOf(road) > 0)) continue
    // Without the heights: a road that only goes up or down cuts the same blades
    let key = `${road.width} ${road.points.map(([x, z]) => `${x} ${z}`)}`
    // Two equal roads take both cuts of a square
    while (lines.has(key)) key += ' again'
    lines.set(key, { half: road.width / 2, line: lineOf(road.points) })
  }
  // Where two roads are as near, the order of the cuts must not depend on the order of the list
  return new Map([...lines].sort(([a], [b]) => (a < b ? -1 : 1)))
}

/** Whether a road can cut a square of the piece. */
function reaches({ half, line }: Line, { x, z }: Piece): boolean {
  const limit = half + CLEAR + CORNER + PIECE * GRASS_SIZE * Math.SQRT1_2
  return distanceToRoad([x, z], line, limit) < limit
}

function lodOf(plate: BufferGeometry, far: BufferGeometry | undefined, piece: Piece, lines: readonly Line[], material: Material): LOD {
  const matrix = new Matrix4()
  const places = piece.squares.map(([column, row, turn]) => ({ x: (column + 0.5) * GRASS_SIZE, z: (row + 0.5) * GRASS_SIZE, turn: (turn * Math.PI) / 2 }))
  // Only the roads that can reach a square of this piece: a full map has 100 roads and 20,000 squares
  const reaching = lines.filter((line) => reaches(line, piece))
  const cuts = places.map(({ x, z }) => cutsOf([x, z], reaching))
  // The near and the far shape stand at the same squares, so they share the cuts
  const cutOf = (side: 0 | 1) => new InstancedBufferAttribute(new Float32Array(cuts.flatMap((pair) => pair[side])), 4)
  const cutA = cutOf(0), cutB = cutOf(1)
  const planted = (of: BufferGeometry) => {
    const blades = bladesOf(of)
    const geometry = new BufferGeometry()
    for (const name of BLADES) geometry.setAttribute(name, blades.getAttribute(name))
    geometry.setAttribute('cutA', cutA).setAttribute('cutB', cutB).setIndex(blades.index)
    const mesh = new InstancedMesh(geometry, material, places.length)
    places.forEach(({ x, z, turn }, i) => mesh.setMatrixAt(i, matrix.makeRotationY(turn).setPosition(x - piece.x, 0, z - piece.z)))
    return mesh
  }
  const lod = new LOD()
  lod.position.set(piece.x, 0, piece.z)
  lod.addLevel(planted(plate), 0)
  if (far && far !== plate) lod.addLevel(planted(far), FAR)
  lod.addLevel(new Object3D(), GONE)
  return lod
}

function freePiece(lod: LOD, keepBlades: boolean) {
  for (const { object } of lod.levels) {
    if (!(object instanceof InstancedMesh)) continue
    const geometry: BufferGeometry = object.geometry
    // Other pieces draw the same blades: freed here, they would be sent to the graphics card again
    if (keepBlades) {
      for (const name of BLADES) geometry.deleteAttribute(name)
      geometry.setIndex(null)
    }
    geometry.dispose()
    object.dispose()
  }
}

export function createGrass(plates: Models['plates']): { root: Object3D; update: (grass: readonly Grass[], roads: readonly Road[]) => void; dispose: () => void } {
  const material = new MeshLambertMaterial({ vertexColors: true, flatShading: true, side: DoubleSide })
  material.onBeforeCompile = changeShader
  const root = new Object3D()
  root.name = 'grass'
  let made = new Map<string, { squares: readonly GrassSquare[]; lod: LOD }>()
  let drawn = new Map<string, Line>()
  let shown: readonly Grass[] | undefined

  const update = (grass: readonly Grass[], roads: readonly Road[]) => {
    const lines = linesOf(roads)
    // The roads that came, went or have another line now: old and new places
    const changed = [...[...lines].filter(([key]) => !drawn.has(key)), ...[...drawn].filter(([key]) => !lines.has(key))].map(([, line]) => line)
    if (grass === shown && !changed.length) return
    drawn = lines
    shown = grass

    const next: typeof made = new Map()
    for (const [key, piece] of byPiece(grass)) {
      const plate = plates.get(piece.asset)
      if (!plate) continue
      const old = made.get(key)
      // A stroke makes new lists for each step, but keeps the plates of the other squares
      const same = old && old.squares.length === piece.squares.length && old.squares.every((square, i) => square === piece.squares[i])
      if (same && !changed.some((line) => reaches(line, piece))) next.set(key, old)
      else {
        const lod = lodOf(plate, plates.get(farOf(piece.asset)), piece, [...lines.values()], material)
        root.add(lod)
        next.set(key, { squares: piece.squares, lod })
      }
    }
    for (const [key, { lod }] of made) {
      if (next.get(key)?.lod === lod) continue
      root.remove(lod)
      freePiece(lod, true)
    }
    made = next
  }

  const dispose = () => {
    for (const { lod } of made.values()) freePiece(lod, false)
    material.dispose()
  }
  return { root, update, dispose }
}
