// The list of problems: checked a short time after the last change.
import { afterChange } from './autosave.ts'
import { sameBridges } from './bridge-finder.ts'
import type { FindBridges, Found } from './bridge-finder.ts'
import type { Box, RoadPoint } from './curve.ts'
import type { Editor } from './editor.ts'
import { findItem } from './items.ts'
import { readMap } from './map-file.ts'
import type { MapFile, Problem } from './map-file.ts'
import { areaOf } from './walls.ts'

export const CHECK_DELAY = 500

export function createChecker(editor: Editor, find: FindBridges) {
  let checked: MapFile | undefined
  let shown: Problem[] = []
  let asked: MapFile | undefined
  let found: Found = { bridges: [], warnings: [] }
  let state: { problems: Problem[]; errors: ReadonlySet<string>; bridges: Found['bridges'] } = { problems: [], errors: new Set(), bridges: [] }
  const listeners = new Set<() => void>()

  const publish = () => {
    const all = [...shown, ...found.warnings.map((warning): Problem => ({ level: 'warning', ...warning }))]
    const problems = all.toSorted((a, b) => Number(a.level === 'warning') - Number(b.level === 'warning'))
    state = { problems, errors: new Set(problems.flatMap(({ level, id }) => (level === 'error' && id ? [id] : []))), bridges: found.bridges }
    for (const listener of listeners) listener()
  }
  /** The bridges and their warnings come later; until then the last ones stay. */
  const ask = () => {
    const { map } = editor.getSnapshot()
    if (asked && sameBridges(asked, map)) return
    asked = map
    void find(map).then((answer) => {
      // A late answer must never replace a newer one
      if (!sameBridges(map, editor.getSnapshot().map)) {
        // Ask again if an undo brings this map back
        if (asked === map) asked = undefined
        return
      }
      found = answer
      publish()
    })
  }
  /** Shows the result of a check of the map as it is now. */
  const show = (problems: Problem[]) => {
    checked = editor.getSnapshot().map
    shown = problems
    publish()
    ask()
  }
  const check = () => {
    const { map } = editor.getSnapshot()
    if (map !== checked) show(readMap(map).problems)
    // An undo can bring back a checked map whose answer was dropped
    else ask()
  }

  return {
    show,
    subscribe: (listener: () => void) => {
      listeners.add(listener)
      return () => void listeners.delete(listener)
    },
    getSnapshot: () => state,
    start: () => {
      check()
      return afterChange(editor, CHECK_DELAY, () => editor.isDragging() || editor.getSnapshot().draft.length > 0, check).stop
    },
  }
}

/** The room a thing takes, to move the view there. Nothing for an id of no thing. */
export function boxOf(map: MapFile, id: string): Box | undefined {
  const item = findItem(map, id)
  if (item?.kind === 'wall') {
    const { minX, maxX, minZ, maxZ } = areaOf(item.value)
    return { minX, maxX, minZ, maxZ }
  }
  const points: RoadPoint[] = item ? [[item.value.x, item.value.z]] : (map.roads.find((road) => road.id === id)?.points ?? [])
  if (!points.length) return
  const xs = points.map(([x]) => x), zs = points.map(([, z]) => z)
  return { minX: Math.min(...xs), maxX: Math.max(...xs), minZ: Math.min(...zs), maxZ: Math.max(...zs) }
}
