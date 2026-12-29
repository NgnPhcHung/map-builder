// The bar of the selected thing, between the map and the tray: Undo, Redo, what can be done with it (or with the chosen objects) and its fields.
import { useLayoutEffect, useMemo, useRef, useSyncExternalStore } from 'react'
import { ASSETS, HOLES, WALL_KINDS } from './assets.ts'
import { lineOf } from './curve.ts'
import { lowestOf } from './editor.ts'
import type { Editor } from './editor.ts'
import { groundOf } from './ground.ts'
import { hasHeights, heightOf, percentOf } from './heights.ts'
import { familyOf, findItem, labelOf, shapesOf } from './items.ts'
import type { Found } from './items.ts'
import { LIMITS, climbOnLand } from './map-file.ts'
import type { MapFile, Road } from './map-file.ts'
import { DEGREES, NumberField, holeLabel, keepFocus } from './Panel.tsx'

function RoadFields({ editor, road, map, point }: { editor: Editor; road: Road; map: MapFile; point?: number }) {
  const { roads, land, garage } = map
  // From the whole height, with the land. The land is asked only for a new map: while a road is drawn the picture has the land of another
  const steepest = useMemo(() => climbOnLand(road, lineOf(road.points), groundOf({ roads, land, garage }))?.percent ?? percentOf(road.points), [road, roads, land, garage])
  const chosen = point === undefined ? undefined : road.points[point]
  const steep = steepest > 0 || hasHeights(road.points)
  // The width goes to the map on Enter or when the field is left: one undo step
  const commit = (input: HTMLInputElement) => {
    editor.setRoad({ width: input.valueAsNumber })
    const now = editor.getSnapshot().map.roads.find((item) => item.id === road.id)
    if (now) input.value = String(now.width)
  }
  return (
    <>
      {/* Not in the fieldset: on a screen of 1000 px they stand beside the hint, else the bar needs a third row */}
      {(chosen || steep) && (
        <div role='group' aria-label='Chosen point and steepness'>
          {chosen && <NumberField key={`${road.id} ${point}`} label='Height (m)' shown={heightOf(chosen)} min={lowestOf(road)} max={LIMITS.height} commit={(height) => editor.setHeight(height)} />}
          {steep && <p>Steepest: {steepest} %</p>}
        </div>
      )}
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
        <div role='group' aria-label='Height of the road'>
          <button type='button' aria-pressed={!road.ownHeight} onClick={() => editor.setRoad({ ownHeight: false })}>Follow the land</button>
          <button type='button' aria-pressed={road.ownHeight === true} onClick={() => editor.setRoad({ ownHeight: true })}>Own height</button>
        </div>
      </fieldset>
    </>
  )
}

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
      Kind{' '}
      <select aria-label='Wall kind' value={value} onChange={(event) => onChange(event.currentTarget.value)}>
        {[...WALL_KINDS].map(([name, { label }]) => <option key={name} value={name}>{label}</option>)}
      </select>
    </label>
  )
}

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
          <button type='button' aria-label='Remove last piece' disabled={found.value.pieces.length <= 1} onClick={() => editor.removePiece()}>Remove last</button>
          <button type='button' onClick={() => editor.otherSide()}>Other side</button>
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

export function SelectionBar({ editor, copy }: { editor: Editor; copy: () => void }) {
  const { map, selection, chosen, tool, canUndo, canRedo } = useSyncExternalStore(editor.subscribe, editor.getSnapshot)
  const road = map.roads.find((item) => item.id === selection?.road)
  const found = selection?.item === undefined ? undefined : findItem(map, selection.item)
  const bar = useRef<HTMLElement>(null)
  // Read before this render reaches the page: it can take away the button that has the focus, or disable it
  const held = bar.current?.contains(document.activeElement)
  useLayoutEffect(() => {
    const active = document.activeElement
    if (held && (active === document.body || (active instanceof HTMLButtonElement && active.disabled))) bar.current?.focus()
  })
  return (
    <section ref={bar} className='actions' aria-label='Selection' tabIndex={-1} onMouseDown={keepFocus}>
      <div role='group' aria-label='History'>
        <button type='button' disabled={!canUndo} aria-keyshortcuts='Control+Z Meta+Z' onClick={() => editor.undo()}>Undo</button>
        <button type='button' disabled={!canRedo} aria-keyshortcuts='Control+Shift+Z Meta+Shift+Z Control+Y' onClick={() => editor.redo()}>Redo</button>
      </div>
      {(road || found || chosen.length > 0) && (
        <div role='group' aria-label='Actions'>
          {(chosen.length > 0 || (found && found.kind !== 'gate' && found.kind !== 'garage')) && <button type='button' onClick={copy}>Copy</button>}
          {road && road.points.length >= 2 && (
            <>
              <button type='button' onClick={() => editor.extend('start')}>Extend start</button>
              <button type='button' onClick={() => editor.extend('end')}>Extend end</button>
            </>
          )}
          <button type='button' aria-keyshortcuts='Delete Backspace' onClick={() => editor.remove()}>Delete</button>
          {/* With another tool the tray has its own Done, for the tool */}
          {tool === 'select' && <button type='button' aria-keyshortcuts='Escape' onClick={() => editor.escape()}>Done</button>}
        </div>
      )}
      {/* Always in the page, so that a screen reader hears each new number */}
      <p role='status'>{chosen.length > 0 && `${chosen.length} objects`}</p>
      {(road || found) && <p>{road ? 'Drag a point to move it. Double click the road to add a point. Delete removes the point or road.' : 'Drag to move. Delete removes it.'}</p>}
      {road && <RoadFields editor={editor} road={road} map={map} point={selection?.point} />}
      {found && <ItemFields editor={editor} found={found} pair={map.gates.length === 2} />}
    </section>
  )
}
