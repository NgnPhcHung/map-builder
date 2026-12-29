// Open and save a map file, without the browser.
import type { Bridge } from './bridges.ts'
import type { Editor } from './editor.ts'
import { readMap } from './map-file.ts'
import type { MapFile, Problem } from './map-file.ts'

// The largest map within LIMITS is about 4.1 MB as the editor writes it. With line breaks it can be more than 5 MB, then it is refused
export const MAX_FILE_BYTES = 5_000_000

/** A full check now. No text while there is an error; the text has only the fields of the format. */
export function exportMap(map: MapFile, bridges: readonly Bridge[]): { text?: string; problems: Problem[] } {
  const { map: clean, problems } = readMap(map)
  // No field means no bridge
  return { text: clean && !problems.some(({ level }) => level === 'error') ? JSON.stringify(bridges.length ? { ...clean, bridges } : clean) : undefined, problems }
}

export function fileName(date: Date): string {
  const two = (value: number) => String(value).padStart(2, '0')
  return `map-${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}.json`
}

/** Every repeat of an id gets a new one, else one delete takes all of them. The first keeps it. */
export function freshIds(map: MapFile): MapFile {
  const seen = new Set<string>()
  const fresh = <T extends { id: string }>(items: T[]) =>
    items.map((item) => {
      const next = seen.has(item.id) ? { ...item, id: crypto.randomUUID() } : item
      seen.add(next.id)
      return next
    })
  return { ...map, gates: fresh(map.gates), roads: fresh(map.roads), objects: fresh(map.objects), walls: fresh(map.walls), holes: fresh(map.holes), ...(map.garage && { garage: fresh([map.garage])[0] }) }
}

/** Replaces the map as one undo step. `problems` only when it did; `message` only when it did not. */
export async function openFile(editor: Editor, file: { size: number; text: () => Promise<string> }): Promise<{ message?: string; problems?: Problem[] }> {
  if (file.size > MAX_FILE_BYTES) return { message: `Not opened: the file is larger than ${MAX_FILE_BYTES / 1_000_000} MB.` }
  let value: unknown
  try {
    value = JSON.parse(await file.text())
  } catch {
    return { message: 'Not opened: the file is not JSON.' }
  }
  const { map, problems } = readMap(value)
  if (!map) return { message: `Not opened: ${problems.slice(0, 3).map(({ message }) => message.slice(0, 120)).join('; ')}` }
  const fixed = freshIds(map)
  editor.replaceMap(fixed)
  return { problems: problems.some(({ message }) => message === 'id is used twice') ? readMap(fixed).problems : problems }
}
