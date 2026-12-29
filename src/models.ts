// Reads the model files into one simple form, for the map, the pictures of the tray and the tests in Node
import { BufferAttribute, BufferGeometry, Group, Mesh, MeshStandardMaterial, Texture } from 'three'
import type { Object3D } from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js'
import { recipeNames } from './plant.ts'

export const MODEL_FILES = ['nature.glb', 'grass.glb', 'wall.glb', 'road.glb', 'kit.glb', 'house.glb', 'garage.glb'] as const
export type ModelFile = (typeof MODEL_FILES)[number]

/** shapes: nature, wall and road by mesh name, only position, color (both Float32, 3 numbers) and index.
 *  home: garage and house, already at their place in the world. */
export type Models = { shapes: Map<string, BufferGeometry>; kit: Object3D; plants: ReadonlySet<string>; home: Group }

type Read = (file: ModelFile) => Promise<ArrayBuffer>

/** Each use of a file is inside the try, so that a missing attribute names the file too. */
function loaderOf(read: Read) {
  const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder)
  const load = async <T>(file: ModelFile, use: (scene: Group) => T): Promise<T> => {
    try {
      return use((await loader.parseAsync(await read(file), '')).scene)
    } catch (cause) {
      throw new Error(`The model file ${file} is missing or broken`, { cause })
    }
  }
  const shapes = (file: ModelFile, names: string[]) => load(file, (scene) => shapesOf(scene, names))
  return { loader, load, shapes }
}

/** The grass blades: grass.glb by mesh name, as `shapes`. Only for the pictures of the tray: the map shows flat colours. */
export function loadPlates(read: Read) {
  const { loader, shapes } = loaderOf(read)
  // No shape in use has a picture, and Node cannot read the one of the far light grass
  loader.register(() => ({ name: 'NO_PICTURES', loadTexture: () => Promise.resolve(new Texture()) }))
  return shapes('grass.glb', ['position', 'color'])
}

export async function loadModels(read: Read): Promise<Models> {
  const { load, shapes } = loaderOf(read)
  const scene = (file: ModelFile) => load(file, (scene) => scene)
  const [nature, wall, road, { kit, plants }, house, garage] = await Promise.all([
    shapes('nature.glb', ['position', 'color']),
    shapes('wall.glb', ['position', 'color']),
    shapes('road.glb', ['position', 'color']),
    load('kit.glb', (kit) => ({ kit, plants: new Set(recipeNames(kit)) })),
    scene('house.glb'),
    scene('garage.glb'),
  ])

  const home = new Group().add(garage, house)
  home.position.set(8, 0, 21.5)
  home.rotation.y = Math.PI / 2
  home.traverse((object) => {
    if (!(object instanceof Mesh)) return
    const indexed: BufferGeometry = object.geometry
    const geometry = indexed.toNonIndexed()
    geometry.computeVertexNormals()
    object.geometry = geometry
    if (object.material instanceof MeshStandardMaterial) object.material.flatShading = false
  })

  return { shapes: new Map([...nature, ...wall, ...road]), kit, plants, home }
}

/** The meshes by name, without the collision shapes and the light grass, which is for the game only. Each attribute as 3 floats. */
function shapesOf(scene: Object3D, names: string[]): Map<string, BufferGeometry> {
  const shapes = new Map<string, BufferGeometry>()
  scene.traverse((object) => {
    if (!(object instanceof Mesh) || object.name.includes('_Hull_') || object.name.startsWith('Grass_Little_')) return
    const source: BufferGeometry = object.geometry
    const geometry = new BufferGeometry()
    for (const name of names) {
      const from = source.getAttribute(name)
      const to = new Float32Array(from.count * 3)
      // getX and the others give the real value of a normalized number
      for (let i = 0; i < from.count; i++) to.set([from.getX(i), from.getY(i), from.getZ(i)], i * 3)
      geometry.setAttribute(name, new BufferAttribute(to, 3))
    }
    geometry.setIndex(source.index)
    shapes.set(object.name, geometry)
  })
  return shapes
}
