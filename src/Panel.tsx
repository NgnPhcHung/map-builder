import { useSyncExternalStore } from 'react'
import type { MouseEvent, ReactNode } from 'react'
import { ASSETS, GRASS_KINDS, HOLES, WALL_KINDS } from './assets.ts'
import type { Asset, GrassKind } from './assets.ts'
import { BRUSH_RADIUS } from './brush.ts'
import type { Brush, Density } from './brush.ts'
import type { Editor, Tool } from './editor.ts'
import type { GrassBrush } from './grass.ts'
import { hasHeights, heightOf, percentOf } from './heights.ts'
import { GROUPS, familyOf, findItem, labelOf, shapesOf } from './items.ts'
import type { Found } from './items.ts'
import { LIMITS } from './map-file.ts'
import type { Road } from './map-file.ts'

const TOOLS: [Tool, string][] = [['select', 'Select'], ['asphalt', 'Road'], ['dirt', 'Dirt road'], ['sand', 'Sand road'], ['wet', 'Wet road'], ['object', 'Object'], ['brush', 'Brush'], ['grass', 'Grass'], ['hole', 'Hole'], ['gate', 'Gate'], ['wall', 'Wall']]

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

function RandomSwitch({ editor, on }: { editor: Editor; on: boolean }) {
  return (
    <label>
      <input type='checkbox' checked={on} onChange={(event) => editor.setRandom(event.currentTarget.checked)} />{' '}
      Random
    </label>
  )
}

function ScatterFields({ editor, group }: { editor: Editor; group: Asset['group'] }) {
  return (
    <fieldset>
      <legend>Objects to place</legend>
      <RandomSwitch editor={editor} on />
      {GROUPS.map((item) => <button key={item.group} type='button' aria-pressed={group === item.group} onClick={() => editor.setScatterGroup(item.group)}>{item.label}</button>)}
    </fieldset>
  )
}

function KindFields({ editor, kind }: { editor: Editor; kind: string }) {
  const family = familyOf(kind)
  const shapes = shapesOf(family)
  return (
    <fieldset>
      <legend>Object to place</legend>
      <RandomSwitch editor={editor} on={false} />
      <label>
        Kind{' '}
        <select value={family} onChange={(event) => editor.setKind(event.currentTarget.value)}>
          {GROUPS.map(({ label, kinds }) => (
            <optgroup key={label} label={label}>
              {kinds.map((name) => <option key={name} value={name}>{labelOf(name)}</option>)}
            </optgroup>
          ))}
        </select>
      </label>
      {shapes.length > 0 && (
        <label>
          Shape{' '}
          <select value={kind} onChange={(event) => editor.setKind(event.currentTarget.value)}>
            <option value={family}>Random shape</option>
            {shapes.map((name) => <option key={name} value={name}>{name.slice(-1)}</option>)}
          </select>
        </label>
      )}
    </fieldset>
  )
}

const DENSITIES: Density[] = ['thin', 'normal', 'dense']

function BrushFields({ editor, brush, rolled }: { editor: Editor; brush: Brush; rolled?: Brush }) {
  return (
    <fieldset>
      <legend>Brush</legend>
      <RandomSwitch editor={editor} on={rolled !== undefined} />
      {GROUPS.map(({ group, label }) => <button key={group} type='button' aria-pressed={brush.group === group} onClick={() => editor.setBrush({ group })}>{label}</button>)}
      {GROUPS.find(({ group }) => group === brush.group)?.kinds.map((name) => (
        <label key={name}>
          <input type='checkbox' checked={brush.kinds.includes(name)} disabled={brush.kinds.length === 1 && brush.kinds[0] === name} onChange={() => editor.toggleKind(name)} />{' '}
          {labelOf(name)}
        </label>
      ))}
      <NumberField label='Radius (m)' shown={(rolled ?? brush).radius} min={BRUSH_RADIUS.min} max={BRUSH_RADIUS.max} disabled={rolled !== undefined} commit={(radius) => editor.setBrush({ radius })} />
      {DENSITIES.map((density) => <button key={density} type='button' aria-pressed={(rolled ?? brush).density === density} disabled={rolled !== undefined} onClick={() => editor.setBrush({ density })}>{density[0].toUpperCase() + density.slice(1)}</button>)}
      {rolled && <p>Next stroke: {rolled.kinds.map(labelOf).join(', ')}</p>}
    </fieldset>
  )
}

// Normal is the Low plates
const GRASS_LABELS: Record<GrassKind, string> = { Field_High: 'High field', Plate_High: 'High plate', Field_Low: 'Normal field', Plate_Low: 'Normal plate', Field_Mix: 'Mixed field', Plate_Mix: 'Mixed plate' }

function GrassFields({ editor, brush, rolled }: { editor: Editor; brush: GrassBrush; rolled?: GrassBrush }) {
  const { kind, radius } = rolled ?? brush
  return (
    <fieldset>
      <legend>Grass</legend>
      <RandomSwitch editor={editor} on={rolled !== undefined} />
      {GRASS_KINDS.map((name) => <button key={name} type='button' aria-pressed={kind === name} disabled={rolled !== undefined} onClick={() => editor.setGrass({ kind: name })}>{GRASS_LABELS[name]}</button>)}
      <NumberField label='Radius (m)' shown={radius} min={BRUSH_RADIUS.min} max={BRUSH_RADIUS.max} disabled={rolled !== undefined} commit={(next) => editor.setGrass({ radius: next })} />
      {rolled && <p>Next stroke: {GRASS_LABELS[kind].toLowerCase()}, radius {radius} m</p>}
    </fieldset>
  )
}

function HoleKind({ value, onChange }: { value: string; onChange: (next: string) => void }) {
  return (
    <label>
      Hole{' '}
      <select value={value} onChange={(event) => onChange(event.currentTarget.value)}>
        {[...HOLES.keys()].map((name) => <option key={name} value={name}>{name === 'Road_Pothole' ? 'Pothole' : 'Giant pothole'}</option>)}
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

const ROAD_HINT = 'Click to add points. Enter or double click ends, Escape cancels, Backspace removes the last point.'

const HINTS: Record<Tool, string> = {
  select: '',
  asphalt: ROAD_HINT,
  dirt: ROAD_HINT,
  sand: ROAD_HINT,
  wet: ROAD_HINT,
  object: 'Click to place one object.',
  brush: 'Hold and paint. Alt + paint removes this group. Escape cancels the stroke. Space + drag moves the map.',
  grass: 'Hold and paint. Alt + paint removes all grass. Escape cancels the stroke. Space + drag moves the map.',
  hole: 'Click on a road to place a hole.',
  gate: 'Click to place a gate, 0 or 2 in a map. Near a road end it snaps to the end.',
  wall: 'Click to place a wall with one straight piece. It runs to +x, the hill is on the +z side.',
  scale: 'Click two points on the picture, type the real distance, press Enter. Escape starts again.',
  picture: 'Drag moves the picture, Shift + drag turns it. Arrow keys move 0.1 m, with Shift 1 m. Space + drag moves the map.',
}

const RANDOM_HINTS: Partial<Record<Tool, string>> = {
  object: 'Click to place a random number of objects in a random circle.',
  brush: 'Hold and paint: each stroke has a random radius, density and mix of the ticked kinds. Alt + paint removes this group. Escape cancels the stroke.',
  grass: 'Hold and paint: each stroke has a random kind of grass and radius. Alt + paint removes all grass. Escape cancels the stroke.',
  hole: 'Click on a road to place 1 to 4 random holes.',
  wall: 'Click near a road to place a random wall that faces the road.',
}

export function Panel({ editor, children }: { editor: Editor; children?: ReactNode }) {
  const { map, selection, tool, kind, holeKind, wallKind, brush, randomOn, scatterGroup, painting, grassBrush, grassPainting, notice, canUndo, canRedo } = useSyncExternalStore(editor.subscribe, editor.getSnapshot)
  const road = map.roads.find((item) => item.id === selection?.road)
  const found = selection?.item === undefined ? undefined : findItem(map, selection.item)
  return (
    <section className='panel' aria-label='Editor' onMouseDown={keepFocus}>
      {children}
      <div role='toolbar' aria-label='Tools'>
        {TOOLS.map(([name, label]) => (
          <button key={name} type='button' aria-pressed={tool === name} onClick={() => editor.setTool(name)}>{label}</button>
        ))}
      </div>
      <div role='group' aria-label='History'>
        <button type='button' disabled={!canUndo} aria-keyshortcuts='Control+Z Meta+Z' onClick={() => editor.undo()}>Undo</button>
        <button type='button' disabled={!canRedo} aria-keyshortcuts='Control+Shift+Z Meta+Shift+Z Control+Y' onClick={() => editor.redo()}>Redo</button>
      </div>
      {road && <RoadFields editor={editor} road={road} roads={map.roads} point={selection?.point} />}
      {tool === 'object' && (randomOn ? <ScatterFields editor={editor} group={scatterGroup} /> : <KindFields editor={editor} kind={kind} />)}
      {tool === 'brush' && <BrushFields editor={editor} brush={brush} rolled={randomOn ? painting : undefined} />}
      {tool === 'grass' && <GrassFields editor={editor} brush={grassBrush} rolled={randomOn ? grassPainting : undefined} />}
      {tool === 'hole' && (
        <fieldset>
          <RandomSwitch editor={editor} on={randomOn} />
          {!randomOn && <HoleKind value={holeKind} onChange={editor.setHoleKind} />}
        </fieldset>
      )}
      {tool === 'wall' && (
        <fieldset>
          <RandomSwitch editor={editor} on={randomOn} />
          {!randomOn && <WallKindField value={wallKind} onChange={editor.setWallKind} />}
        </fieldset>
      )}
      {found && <ItemFields editor={editor} found={found} pair={map.gates.length === 2} />}
      <p>
        {tool !== 'select' ? (randomOn && RANDOM_HINTS[tool]) || HINTS[tool] : road ? 'Drag a point to move it. Double click the road to add a point. Delete removes the point or road.' : found ? 'Drag to move. Delete removes it.' : ''}
      </p>
      <p role='status'>{notice}</p>
    </section>
  )
}
