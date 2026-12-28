// Development only, for pictures.html: draws the sheets of public/pictures and the tables of pictures.ts from the models
import { Box3, BoxGeometry, DirectionalLight, DoubleSide, Group, HemisphereLight, Mesh, MeshLambertMaterial, OrthographicCamera, Scene, Vector3, WebGLRenderer } from 'three'
import type { BufferGeometry, Object3D } from 'three'
import { ASSETS, GRASS_KINDS, GRASS_SIZE, HOLES, WALL_KINDS, WALL_STEPS, grassNames } from './assets.ts'
import type { GrassKind } from './assets.ts'
import { loadModels } from './models.ts'
import { CARDS, TOP, cellAt } from './pictures.ts'
import { plant } from './plant.ts'

type Thing = { name: string; object: Object3D; metres: number; camera: (object: Object3D) => OrthographicCamera }

const models = await loadModels(async (file) => (await fetch(`models/${file}`)).arrayBuffer())

// The look of scene.ts: the same material and the same two lights
const look = new MeshLambertMaterial({ vertexColors: true, flatShading: true, side: DoubleSide })
const sun = new DirectionalLight('#ffe4c4', 2.6)
sun.position.set(-41, 37.5, 50)
const scene = new Scene().add(sun, new HemisphereLight('#dfe9f5', '#8a7d66', 1.6))

const mesh = (geometry: BufferGeometry | undefined, name: string) => {
  if (!geometry) throw new Error(`no model for ${name}`)
  return new Mesh(geometry, look)
}
const assetMesh = (name: string) => mesh(models.plants.has(name) ? plant(models.kit, name, { seed: 0 }) : models.shapes.get(name), name)

/** A pothole has no road around it here: a piece of asphalt with the dark lid of the 3D view. */
function hole(name: string): Object3D {
  const size = HOLES.get(name)
  if (!size) throw new Error(`no hole ${name}`)
  const road = new Mesh(new BoxGeometry(size.length * 1.6, 0.02, size.width * 1.6).translate(0, -0.02, 0), new MeshLambertMaterial({ color: '#8b8e95' }))
  const lid = new Mesh(mesh(models.shapes.get(`${name}_Lid`), name).geometry, new MeshLambertMaterial({ color: '#26221f', flatShading: true, side: DoubleSide }))
  return new Group().add(road, lid)
}

/** A row of one piece with both ends, turned so that the face of the wall looks to the front. */
function wall(name: string): Object3D {
  const piece = (end: string) => mesh(models.shapes.get(`${name}_${end}`), `${name}_${end}`)
  const finish = piece('End_Finish')
  finish.position.x = WALL_STEPS.length
  const row = new Group().add(piece('End_Start'), piece(WALL_KINDS.get(name)?.straights[0] ?? 'Straight'), finish)
  row.rotation.y = Math.PI
  return row
}

function grass(kind: GrassKind): Object3D {
  const ground = new Mesh(new BoxGeometry(GRASS_SIZE, 0.02, GRASS_SIZE).translate(0, -0.02, 0), new MeshLambertMaterial({ color: '#668c3f' }))
  // The last plate: of a mixed field the first one is the border
  const name = grassNames(kind).at(-1) ?? ''
  return new Group().add(ground, mesh(models.plates.get(name), name))
}

/** The corners of all triangles, where they are in the world. */
function pointsOf(object: Object3D): Vector3[] {
  object.updateMatrixWorld(true)
  const points: Vector3[] = []
  object.traverse((part) => {
    if (!(part instanceof Mesh)) return
    const geometry: BufferGeometry = part.geometry
    const position = geometry.getAttribute('position')
    for (let i = 0; i < position.count; i++) points.push(new Vector3().fromBufferAttribute(position, i).applyMatrix4(part.matrixWorld))
  })
  return points
}

/** Straight down, +X to the right and +Z down, `side` metres wide with the foot in the middle. */
function fromAbove(side: number) {
  const camera = new OrthographicCamera(-side / 2, side / 2, side / 2, -side / 2, 0.1, 200)
  camera.position.set(0, 100, 0)
  camera.up.set(0, 0, -1)
  camera.lookAt(0, 0, 0)
  return camera
}

/** From +Z and 30 degrees above, the thing filling the square. */
function fromFront(object: Object3D) {
  const camera = new OrthographicCamera(-1, 1, 1, -1, 0.1, 200)
  camera.position.set(0, 50, 50 * Math.sqrt(3))
  camera.lookAt(0, 0, 0)
  camera.updateMatrixWorld(true)
  const seen = new Box3().setFromPoints(pointsOf(object).map((point) => point.applyMatrix4(camera.matrixWorldInverse)))
  const middle = seen.getCenter(new Vector3()), size = seen.getSize(new Vector3())
  const half = 0.53 * Math.max(size.x, size.y)
  camera.left = middle.x - half
  camera.right = middle.x + half
  camera.top = middle.y + half
  camera.bottom = middle.y - half
  camera.updateProjectionMatrix()
  return camera
}

const tops: Thing[] = [...ASSETS].map(([name, { crown, radius }]) => {
  const object = assetMesh(name)
  const reach = Math.max(...pointsOf(object).map(({ x, z }) => Math.max(Math.abs(x), Math.abs(z))))
  // A margin, so that a picture never touches the next one. Some crowns are wider than their model: the square holds those too
  const metres = Math.ceil(100 * Math.max(2.12 * reach, 2 * (crown ?? radius) * 0.8)) / 100
  return { name, object, metres, camera: () => fromAbove(metres) }
})

const card = (name: string, object: Object3D, metres: number): Thing => ({ name, object, metres: Math.round(metres * 100) / 100, camera: fromFront })
const cards: Thing[] = [
  ...[...ASSETS.keys()].map((name) => {
    const object = assetMesh(name)
    const size = new Box3().setFromPoints(pointsOf(object)).getSize(new Vector3())
    return card(name, object, Math.max(size.x, size.z))
  }),
  ...[...HOLES].map(([name, { length }]) => card(name, hole(name), length)),
  ...[...WALL_KINDS.keys()].map((name) => card(name, wall(name), WALL_STEPS.length)),
  ...GRASS_KINDS.map((kind) => card(kind, grass(kind), GRASS_SIZE)),
]

// Drawn at twice the size and made smaller, for smooth edges
const renderer = new WebGLRenderer({ antialias: true, alpha: true })
function sheetOf(things: readonly Thing[], { cell, columns }: { cell: number; columns: number }): CanvasRenderingContext2D {
  const sheet = document.createElement('canvas')
  sheet.width = columns * cell
  sheet.height = Math.ceil(things.length / columns) * cell
  const ctx = sheet.getContext('2d')
  if (!ctx) throw new Error('no 2D canvas')
  ctx.imageSmoothingQuality = 'high'
  renderer.setSize(2 * cell, 2 * cell)
  things.forEach(({ object, camera }, i) => {
    scene.add(object)
    renderer.render(scene, camera(object))
    object.removeFromParent()
    ctx.drawImage(renderer.domElement, ...cellAt(i, cell, columns), cell, cell)
  })
  return ctx
}

/** One circle for the leaves of each tree, from the alpha of its picture: in their middle, a little wider than a disc of their area. */
function leavesOf(sheet: CanvasRenderingContext2D): string {
  const { cell, columns } = TOP
  const rows = tops.flatMap(({ name, metres }, i) => {
    if (!ASSETS.get(name)?.crown) return []
    const { data } = sheet.getImageData(...cellAt(i, cell, columns), cell, cell)
    let count = 0, x = 0, z = 0
    for (let at = 0; at < cell * cell; at++) {
      if (data[4 * at + 3] <= 127) continue
      count++
      x += (at % cell) + 0.5
      z += Math.floor(at / cell) + 0.5
    }
    const cm = (pixels: number) => Math.round((100 * pixels * metres) / cell) / 100
    return [`  ${name}: { x: ${cm(x / count - cell / 2)}, z: ${cm(z / count - cell / 2)}, radius: ${cm(1.1 * Math.sqrt(count / Math.PI))} },`]
  })
  return `{\n${rows.join('\n')}\n}`
}

function show(file: string, sheet: CanvasRenderingContext2D, things: readonly Thing[]) {
  const url = sheet.canvas.toDataURL('image/webp', 0.9)
  const link = Object.assign(document.createElement('a'), { href: url, download: file.slice(file.lastIndexOf('/') + 1), textContent: `Save public/${file}` })
  const image = Object.assign(document.createElement('img'), { src: url, alt: file })
  const table = `{\n${things.map(({ name, metres }) => `  ${name}: ${metres},`).join('\n')}\n}`
  const text = Object.assign(document.createElement('pre'), { textContent: table })
  document.body.append(link, image, text)
  return { url, table }
}

const topSheet = sheetOf(tops, TOP)
const made = { top: show(TOP.file, topSheet, tops), cards: show(CARDS.file, sheetOf(cards, CARDS), cards), leaves: leavesOf(topSheet) }
document.body.append(Object.assign(document.createElement('pre'), { textContent: made.leaves }))
// For a script that writes the files
Object.assign(window, { made })
const state = document.getElementById('state')
if (state) state.textContent = 'Ready. Save both files into public/pictures and copy the three tables into src/pictures.ts.'
