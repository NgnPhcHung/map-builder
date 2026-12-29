import type { Road } from './map-file.ts'

// The colours of the map. The cards of the tray show the same ones
export const ROAD_COLOURS: Record<Road['surface'], string> = { asphalt: '#55585e', dirt: '#7d5140', sand: '#89765a', wet: '#5a4636' }
export const GATE_COLOUR = '#d9822b'

export type Asset = { group: 'rock' | 'small' | 'tree' | 'bush'; solid: boolean; minScale: number; maxScale: number; radius: number; crown?: number } // radius: on the ground; crown: trees only; both metres at scale 1

export const ASSETS: ReadonlyMap<string, Asset> = new Map<string, Asset>([
  ['Branch_A', { group: 'small', solid: false, minScale: 0.8, maxScale: 1.25, radius: 0.755 }],
  ['Branch_B', { group: 'small', solid: false, minScale: 0.8, maxScale: 1.25, radius: 0.53 }],
  ['Branch_C', { group: 'small', solid: false, minScale: 0.8, maxScale: 1.25, radius: 0.88 }],
  ['Grass_Plume_A', { group: 'small', solid: false, minScale: 0.8, maxScale: 1.25, radius: 0.265 }],
  ['Grass_Plume_B', { group: 'small', solid: false, minScale: 0.8, maxScale: 1.25, radius: 0.385 }],
  ['Grass_Plume_C', { group: 'small', solid: false, minScale: 0.8, maxScale: 1.25, radius: 0.2 }],
  ['Grass_Short_A', { group: 'small', solid: false, minScale: 0.8, maxScale: 1.25, radius: 0.26 }],
  ['Grass_Short_B', { group: 'small', solid: false, minScale: 0.8, maxScale: 1.25, radius: 0.42 }],
  ['Grass_Short_C', { group: 'small', solid: false, minScale: 0.8, maxScale: 1.25, radius: 0.15 }],
  ['Grass_Tall_A', { group: 'small', solid: false, minScale: 0.8, maxScale: 1.25, radius: 0.505 }],
  ['Grass_Tall_B', { group: 'small', solid: false, minScale: 0.8, maxScale: 1.25, radius: 0.635 }],
  ['Grass_Tall_C', { group: 'small', solid: false, minScale: 0.8, maxScale: 1.25, radius: 0.305 }],
  ['Plant_Low_A', { group: 'small', solid: false, minScale: 0.8, maxScale: 1.25, radius: 0.39 }],
  ['Plant_Low_B', { group: 'small', solid: false, minScale: 0.8, maxScale: 1.25, radius: 0.42 }],
  ['Plant_Low_C', { group: 'small', solid: false, minScale: 0.8, maxScale: 1.25, radius: 0.38 }],
  ['Rock_Basalt_A', { group: 'rock', solid: true, minScale: 0.6, maxScale: 1.5, radius: 0.985 }],
  ['Rock_Basalt_B', { group: 'rock', solid: true, minScale: 0.6, maxScale: 1.5, radius: 1.06 }],
  ['Rock_Basalt_C', { group: 'rock', solid: true, minScale: 0.6, maxScale: 1.5, radius: 1.41 }],
  ['Rock_Moss_A', { group: 'rock', solid: true, minScale: 0.6, maxScale: 1.5, radius: 1.19 }],
  ['Rock_Moss_B', { group: 'rock', solid: true, minScale: 0.6, maxScale: 1.5, radius: 1.355 }],
  ['Rock_Moss_C', { group: 'rock', solid: true, minScale: 0.6, maxScale: 1.5, radius: 0.81 }],
  ['Rock_Red_A', { group: 'rock', solid: true, minScale: 0.6, maxScale: 1.5, radius: 1.155 }],
  ['Rock_Red_B', { group: 'rock', solid: true, minScale: 0.6, maxScale: 1.5, radius: 1.64 }],
  ['Rock_Red_C', { group: 'rock', solid: true, minScale: 0.6, maxScale: 1.5, radius: 0.975 }],
  ['Rock_Single_A', { group: 'rock', solid: true, minScale: 0.6, maxScale: 1.5, radius: 0.925 }],
  ['Rock_Single_B', { group: 'rock', solid: true, minScale: 0.6, maxScale: 1.5, radius: 1.245 }],
  ['Rock_Single_C', { group: 'rock', solid: true, minScale: 0.6, maxScale: 1.5, radius: 0.625 }],
  ['Rock_Stack_A', { group: 'rock', solid: true, minScale: 0.6, maxScale: 1.5, radius: 1.575 }],
  ['Rock_Stack_B', { group: 'rock', solid: true, minScale: 0.6, maxScale: 1.5, radius: 1.57 }],
  ['Rock_Stack_C', { group: 'rock', solid: true, minScale: 0.6, maxScale: 1.5, radius: 1.075 }],
  ['Stones_A', { group: 'small', solid: false, minScale: 0.8, maxScale: 1.25, radius: 0.285 }],
  ['Stones_B', { group: 'small', solid: false, minScale: 0.8, maxScale: 1.25, radius: 0.4 }],
  ['Stones_C', { group: 'small', solid: false, minScale: 0.8, maxScale: 1.25, radius: 0.3 }],
  ['Tree_Flame', { group: 'tree', solid: true, minScale: 0.95, maxScale: 1.3, radius: 0.54, crown: 5.5 }],
  ['Tree_Pine', { group: 'tree', solid: true, minScale: 0.6, maxScale: 1.3, radius: 0.33, crown: 2.9 }],
  ['Tree_Coconut', { group: 'tree', solid: true, minScale: 0.6, maxScale: 1.3, radius: 0.27, crown: 6.7 }],
  ['Tree_Banyan', { group: 'tree', solid: true, minScale: 0.7, maxScale: 1.3, radius: 1.21, crown: 5.8 }],
  ['Tree_Dalat', { group: 'tree', solid: true, minScale: 0.6, maxScale: 1.3, radius: 0.36, crown: 3.8 }],
  ['Tree_Bamboo', { group: 'tree', solid: true, minScale: 0.85, maxScale: 1.3, radius: 0.96, crown: 5.5 }],
  ['Tree_Almond', { group: 'tree', solid: true, minScale: 0.6, maxScale: 1.3, radius: 0.37, crown: 4.7 }],
  ['Tree_Banana', { group: 'tree', solid: true, minScale: 0.6, maxScale: 1.3, radius: 1.04, crown: 3.8 }],
  ['Bush_Green', { group: 'bush', solid: false, minScale: 0.8, maxScale: 1.1, radius: 1.07 }],
  ['Bush_Reed', { group: 'bush', solid: false, minScale: 0.8, maxScale: 1.1, radius: 1.72 }],
  ['Bush_Bougainvillea', { group: 'bush', solid: false, minScale: 0.8, maxScale: 1.1, radius: 1.39 }],
  ['Rock_Boulder', { group: 'rock', solid: true, minScale: 0.6, maxScale: 1.1, radius: 1.1 }],
  ['Rock_Slabs', { group: 'rock', solid: true, minScale: 0.6, maxScale: 1.1, radius: 2.01 }],
  ['Rock_Karst', { group: 'rock', solid: true, minScale: 0.6, maxScale: 1.1, radius: 1.7 }],
  ['Rock_Pile', { group: 'rock', solid: true, minScale: 0.6, maxScale: 1.1, radius: 1.98 }],
])

// length is along the own x of the hole, width along its z
export const HOLES: ReadonlyMap<string, { length: number; width: number }> = new Map([
  ['Road_Pothole', { length: 0.8, width: 0.65 }],
  ['Road_Pothole_Giant', { length: 2.2, width: 1.7 }],
])

// Walls, from ../3d-research/wall: wall-spec.md and the bounds of wall.glb, collision pieces included.
// No vertex is in front of the wall line, so the area starts there. depth: behind the line; end: length of each end piece. Metres.
export const WALL_STEPS = { length: 4, radius: 15.28, angle: Math.PI / 12 }

export type WallKind = { label: string; straights: string[]; depth: number; end: number }

const AB = ['Straight_A', 'Straight_B']
export const WALL_KINDS: ReadonlyMap<string, WallKind> = new Map<string, WallKind>([
  ['Wall_Upright', { label: 'Upright wall', straights: ['Straight'], depth: 8.56, end: 5.9 }],
  ['Wall_Stone', { label: 'Stone wall', straights: ['Straight'], depth: 8.56, end: 5.9 }],
  ['Wall_Slope', { label: 'Slope wall', straights: ['Straight'], depth: 13.52, end: 6.8 }],
  ['Wall_Soil', { label: 'Soil bank', straights: AB, depth: 8.5, end: 6 }],
  ['Wall_Dirt', { label: 'Dirt bank', straights: AB, depth: 8.5, end: 6 }],
  ['Wall_Rock', { label: 'Rock bank', straights: AB, depth: 8.8, end: 6 }],
])

// Grass plates on a grid; the `_Far` ones are for the game only and never in a file
export const GRASS_SIZE = 4 // metres, one side of a square
export const GRASS_KINDS = ['Field_High', 'Plate_High', 'Field_Low', 'Plate_Low', 'Field_Mix', 'Plate_Mix'] as const
export type GrassKind = (typeof GRASS_KINDS)[number]

/** The plate names of one kind. Of a mixed field the first one is the border between high and normal grass. */
export const grassNames = (kind: GrassKind): string[] => (kind === 'Field_High' || kind === 'Field_Low' ? ['A', 'B'] : ['A', 'B', 'C']).map((shape) => `Grass_${kind}_${shape}`)

export const GRASS: ReadonlyMap<string, GrassKind> = new Map(GRASS_KINDS.flatMap((kind) => grassNames(kind).map((name): [string, GrassKind] => [name, kind])))
