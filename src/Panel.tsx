import { useSyncExternalStore } from 'react'
import type { MouseEvent, ReactNode } from 'react'
import { ASSETS, HOLES, WALL_KINDS } from './assets.ts'
import type { Editor } from './editor.ts'
import { hasHeights, heightOf, percentOf } from './heights.ts'
import { familyOf, findItem, labelOf, shapesOf } from './items.ts'
import type { Found } from './items.ts'
import { LIMITS } from './map-file.ts'
import type { Road } from './map-file.ts'

/** A mouse click must not leave focus on a button; a typed width is saved first. */
export function keepFocus(event: MouseEvent) {
  // A checkbox still toggles without focus, so the keys keep working
  if ((event.target instanceof HTMLInputElement && event.target.type !== 'checkbox') || event.target instanceof HTMLSelectElement || event.target instanceof HTMLOptionElement) return
  event.preventDefault()
  // A button that got focus by keyboard too, else Space would press it and not move the map
  if (document.activeElement instanceof HTMLInputElement || document.activeElement instanceof HTMLButtonElement) document.activeElement.blur()
}

function RoadFields({ editor, road, roads, point }: { editor: Editor; road: Road; roads: readonly Road[]; point?: number }) {
  // The width goes to the map on Enter or when the field is left: one undo step
  const commit = (input: HTMLInputElement) => {
    editor.setRoad({ width: input.valueAsNumber })
    const now = editor.getSnapshot().map.roads.find((item) => item.id === road.id)
    if (now) input.value = String(now.width)
  }
  return (
    <fieldset>
      <legend>Selected road</legend>
      <button type='button' aria-pressed={road.surface === 'asphalt'} onClick={() => editor.setRoad({ surface: 'asphalt' })}>Asphalt</button>
      <button type='button' aria-pressed={road.surface === 'dirt'} onClick={() => editor.setRoad({ surface: 'dirt' })}>Dirt</button>
      <button type='button' aria-pressed={road.surface === 'sand'} onClick={() => editor.setRoad({ surface: 'sand' })}>Sand</button>
      <button type='button' aria-pressed={road.surface === 'wet'} onClick={() => editor.setRoad({ surface: 'wet' })}>Wet</button>
      <label>
        Width (m){' '}
        <input
          key={`${road.id} ${road.width}`}
          type='number'
          min='0.1'
          max={LIMITS.width}
          step='any'
          defaultValue={road.width}
          onBlur={(event) => commit(event.currentTarget)}
          onKeyDown={(event) => {
            if (event.key === 'Escape') event.currentTarget.value = String(road.width)
            if (event.key === 'Enter' || event.key === 'Escape') event.currentTarget.blur()
          }}
        />
      </label>
      {road.surface === 'asphalt' && (
        <>
          <button type='button' disabled={road === roads.at(-1)} onClick={() => editor.moveRoad('over')}>Over other roads</button>
          <button type='button' disabled={road === roads[0]} onClick={() => editor.moveRoad('under')}>Under other roads</button>
        </>
      )}
      {point !== undefined && road.points[point] && (
        <NumberField key={`${road.id} ${point}`} label='Height (m)' shown={heightOf(road.points[point])} min={0} max={LIMITS.height} commit={(height) => editor.setHeight(height)} />
      )}
      {hasHeights(road.points) && <p>Steepest: {percentOf(road.points)} %</p>}
    </fieldset>
  )
}

export const holeLabel = (name: string) => (name === 'Road_Pothole' ? 'Pothole' : 'Giant pothole')

function HoleKind({ value, onChange }: { value: string; onChange: (next: string) => void }) {
  return (
    <label>
      Hole{' '}
      <select value={value} onChange={(event) => onChange(event.currentTarget.value)}>
        {[...HOLES.keys()].map((name) => <option key={name} value={name}>{holeLabel(name)}</option>)}
      </select>
    </label>
  )
}

function WallKindField({ value, onChange }: { value: string; onChange: (next: string) => void }) {
  return (
    <label>
      Wall kind{' '}
      <select value={value} onChange={(event) => onChange(event.currentTarget.value)}>
        {[...WALL_KINDS].map(([name, { label }]) => <option key={name} value={name}>{label}</option>)}
      </select>
    </label>
  )
}

/** A number that goes to the map on Enter or when the field is left: one undo step. */
export function NumberField({ label, shown, min, max, disabled, commit }: { label: string; shown: number; min?: number; max?: number; disabled?: boolean; commit: (value: number) => void }) {
  const text = String(Math.round(shown * 100) / 100)
  return (
    <label>
      {label}{' '}
      <input
        key={text}
        type='number'
        min={min}
        max={max}
        step='any'
        disabled={disabled}
        defaultValue={text}
        onBlur={(event) => {
          const input = event.currentTarget
          // An untouched field must not save its rounded text
          if (input.value !== text && Number.isFinite(input.valueAsNumber)) commit(input.valueAsNumber)
          input.value = text
        }}
        onKeyDown={(event) => {
          if (event.key === 'Escape') event.currentTarget.value = text
          if (event.key === 'Enter' || event.key === 'Escape') event.currentTarget.blur()
        }}
      />
    </label>
  )
}

export const DEGREES = 180 / Math.PI

function ItemFields({ editor, found, pair }: { editor: Editor; found: Found; pair: boolean }) {
  const { kind, value } = found
  const limits = found.kind === 'object' ? ASSETS.get(found.value.asset) : undefined
  const shapes = found.kind === 'object' ? shapesOf(familyOf(found.value.asset)) : []
  return (
    // The key: a field must not keep the text of another thing
    <fieldset key={value.id}>
      <legend>Selected {found.kind === 'object' ? labelOf(familyOf(found.value.asset)).toLowerCase() : kind}</legend>
      <NumberField label='Turn (degrees)' shown={value.turn * DEGREES} commit={(turn) => editor.setItem({ turn: turn / DEGREES })} />
      {found.kind === 'object' && limits && <NumberField label='Scale' shown={found.value.scale} min={limits.minScale} max={limits.maxScale} commit={(scale) => editor.setItem({ scale })} />}
      {found.kind === 'object' && shapes.length > 0 && (
        <label>
          Shape{' '}
          <select value={found.value.asset} onChange={(event) => editor.setItem({ asset: event.currentTarget.value })}>
            {shapes.map((name) => <option key={name} value={name}>{name.slice(-1)}</option>)}
          </select>
        </label>
      )}
      {found.kind === 'object' && <button type='button' onClick={() => editor.newLook()}>New random look</button>}
      {found.kind === 'hole' && <HoleKind value={found.value.asset} onChange={(asset) => editor.setItem({ asset })} />}
      {found.kind === 'wall' && (
        <>
          <WallKindField value={found.value.asset} onChange={(asset) => editor.setItem({ asset })} />
          <p>Pieces: {found.value.pieces.length}</p>
          <button type='button' onClick={() => editor.addPiece('Straight')}>Add straight</button>
          <button type='button' onClick={() => editor.addPiece('Curve_Left')}>Add curve left</button>
          <button type='button' onClick={() => editor.addPiece('Curve_Right')}>Add curve right</button>
          <button type='button' disabled={found.value.pieces.length <= 1} onClick={() => editor.removePiece()}>Remove last piece</button>
          <button type='button' onClick={() => editor.otherSide()}>Other side</button>
          <button type='button' onClick={() => editor.remove()}>Delete</button>
        </>
      )}
      {found.kind === 'gate' && (
        <>
          <p>{found.index === 0 ? 'Way in' : 'Way out'}</p>
          <NumberField label='Width (m)' shown={found.value.width} min={0.1} max={LIMITS.width} commit={(width) => editor.setItem({ width })} />
          {pair && <button type='button' onClick={() => editor.swapGates()}>Swap way in and way out</button>}
        </>
      )}
    </fieldset>
  )
}

export function Panel({ editor, children }: { editor: Editor; children?: ReactNode }) {
  const { map, selection, notice, canUndo, canRedo } = useSyncExternalStore(editor.subscribe, editor.getSnapshot)
  const road = map.roads.find((item) => item.id === selection?.road)
  const found = selection?.item === undefined ? undefined : findItem(map, selection.item)
  return (
    <section className='panel' aria-label='Editor' onMouseDown={keepFocus}>
      {children}
      <div role='group' aria-label='History'>
        <button type='button' disabled={!canUndo} aria-keyshortcuts='Control+Z Meta+Z' onClick={() => editor.undo()}>Undo</button>
        <button type='button' disabled={!canRedo} aria-keyshortcuts='Control+Shift+Z Meta+Shift+Z Control+Y' onClick={() => editor.redo()}>Redo</button>
      </div>
      {road && <RoadFields editor={editor} road={road} roads={map.roads} point={selection?.point} />}
      {found && <ItemFields editor={editor} found={found} pair={map.gates.length === 2} />}
      <p>{road ? 'Drag a point to move it. Double click the road to add a point. Delete removes the point or road.' : found ? 'Drag to move. Delete removes it.' : ''}</p>
      <p role='status'>{notice}</p>
    </section>
  )
}
