// Development only, for pictures.html: draws the sheet of public/pictures and its table in pictures.ts from the models
import { Box3, BoxGeometry, DirectionalLight, DoubleSide, Group, HemisphereLight, Mesh, MeshLambertMaterial, OrthographicCamera, Scene, Vector3, WebGLRenderer } from 'three'
import type { BufferGeometry, Object3D } from 'three'
import { ASSETS, GRASS_KINDS, GRASS_SIZE, HOLES, WALL_KINDS, WALL_STEPS, grassNames } from './assets.ts'
import type { GrassKind } from './assets.ts'
import { loadModels, loadPlates } from './models.ts'
import type { ModelFile } from './models.ts'
import { CARDS, cellAt } from './pictures.ts'
import { plant } from './plant.ts'

type Thing = { name: string; object: Object3D; metres: number; camera: (object: Object3D) => OrthographicCamera }

const read = async (file: ModelFile) => (await fetch(`models/${file}`)).arrayBuffer()
const [models, plates] = await Promise.all([loadModels(read), loadPlates(read)])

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

/** A pothole has no road around it here: a piece of asphalt with the dark lid of the map. */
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
  return new Group().add(ground, mesh(plates.get(name), name))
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

function show(file: string, sheet: CanvasRenderingContext2D, things: readonly Thing[]) {
  const url = sheet.canvas.toDataURL('image/webp', 0.9)
  const link = Object.assign(document.createElement('a'), { href: url, download: file.slice(file.lastIndexOf('/') + 1), textContent: `Save public/${file}` })
  const image = Object.assign(document.createElement('img'), { src: url, alt: file })
  const table = `{\n${things.map(({ name, metres }) => `  ${name}: ${metres},`).join('\n')}\n}`
  const text = Object.assign(document.createElement('pre'), { textContent: table })
  document.body.append(link, image, text)
  return { url, table }
}

const made = { cards: show(CARDS.file, sheetOf(cards, CARDS), cards) }
// For a script that writes the file
Object.assign(window, { made })
const state = document.getElementById('state')
if (state) state.textContent = 'Ready. Save the file into public/pictures and copy the table into src/pictures.ts.'
