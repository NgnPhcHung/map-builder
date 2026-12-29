// Which tab of the tray belongs to a tool, and the text of a size on a card
import type { Tool } from './editor.ts'

export type Tab = 'select' | 'roads' | 'nature' | 'walls' | 'grass' | 'land' | 'holes' | 'screenshot'

export const TABS: [Tab, string][] = [['select', 'Select'], ['roads', 'Roads'], ['nature', 'Nature'], ['walls', 'Walls'], ['grass', 'Grass'], ['land', 'Land'], ['holes', 'Holes and gates'], ['screenshot', 'Screenshot']]

const TAB_OF: Record<Tool, Tab> = { select: 'select', asphalt: 'roads', dirt: 'roads', sand: 'roads', wet: 'roads', object: 'nature', brush: 'nature', row: 'nature', wall: 'walls', grass: 'grass', land: 'land', hole: 'holes', gate: 'holes', garage: 'holes', scale: 'screenshot', picture: 'screenshot' }
export const tabOf = (tool: Tool) => TAB_OF[tool]

/** The screenshot has no tool of its own: its fields are used with Select. */
export const openTab = (tool: Tool, screenshot: boolean): Tab => (screenshot && tool === 'select' ? 'screenshot' : tabOf(tool))

const FIRST_TOOL: Record<Tab, Tool> = { select: 'select', roads: 'asphalt', nature: 'object', walls: 'wall', grass: 'grass', land: 'land', holes: 'hole', screenshot: 'select' }
/** The tool that a click on a tab gives: the last one used in it, so one click is enough to go on. */
export const toolOfTab = (tab: Tab, last: Partial<Record<Tab, Tool>>): Tool => (tab !== 'screenshot' && last[tab]) || FIRST_TOOL[tab]

export const sizeText = (metres: number) => `${metres.toFixed(metres < 10 ? 1 : 0)} m`
