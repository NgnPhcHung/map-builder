// Reads the model files into one simple form, for the 3D view and for the tests in Node
import { BufferAttribute, BufferGeometry, Group, Mesh, MeshStandardMaterial } from 'three'
import type { Object3D } from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js'
import { recipeNames } from './plant.ts'

export const MODEL_FILES = ['nature.glb', 'grass.glb', 'wall.glb', 'road.glb', 'kit.glb', 'house.glb', 'garage.glb'] as const
export type ModelFile = (typeof MODEL_FILES)[number]

/** shapes: nature, wall and road by mesh name, only position, color (both Float32, 3 numbers) and index.
 *  plates: grass.glb by mesh name, the same and `_sway`. home: garage and house, already at their place in the world. */
export type Models = { shapes: Map<string, BufferGeometry>; plates: Map<string, BufferGeometry>; kit: Object3D; plants: ReadonlySet<string>; home: Group }

export async function loadModels(read: (file: ModelFile) => Promise<ArrayBuffer>): Promise<Models> {
  const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder)
  const load = async <T>(file: ModelFile, use: (scene: Group) => T): Promise<T> => {
    try {
      return use((await loader.parseAsync(await read(file), '')).scene)
    } catch (cause) {
      throw new Error(`The model file ${file} is missing or broken`, { cause })
    }
  }
  const scene = (file: ModelFile) => load(file, (scene) => scene)
  // Inside load, so that a missing attribute names the file too
  const shapes = (file: ModelFile, names: string[]) => load(file, (scene) => shapesOf(scene, names))
  const [nature, plates, wall, road, { kit, plants }, house, garage] = await Promise.all([
    shapes('nature.glb', ['position', 'color']),
    shapes('grass.glb', ['position', 'color', '_sway']),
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

  return { shapes: new Map([...nature, ...wall, ...road]), plates, kit, plants, home }
}

/** The meshes by name, without the collision shapes, each attribute as 3 floats. */
function shapesOf(scene: Object3D, names: string[]): Map<string, BufferGeometry> {
  const shapes = new Map<string, BufferGeometry>()
  scene.traverse((object) => {
    if (!(object instanceof Mesh) || object.name.includes('_Hull_')) return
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
