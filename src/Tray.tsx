import { useEffect, useLayoutEffect, useRef, useSyncExternalStore } from 'react'
import type { ReactNode } from 'react'
import { ASSETS, GRASS_KINDS, HOLES, WALL_KINDS } from './assets.ts'
import type { GrassKind } from './assets.ts'
import { BRUSH_RADIUS, ROW_GAP } from './brush.ts'
import type { Density } from './brush.ts'
import { Card } from './Card.tsx'
import { WIDTHS, isCardTool } from './editor.ts'
import type { Editor, EditorState, Surface, Tool } from './editor.ts'
import { GROUPS, familyOf, labelOf, shapesOf } from './items.ts'
import { LAND_STEPS } from './land.ts'
import type { LandBrush } from './land.ts'
import { NumberField, holeLabel, keepFocus } from './Panel.tsx'
import { CARDS } from './pictures.ts'
import { TABS, openTab, sizeText, tabOf, toolOfTab } from './tabs.ts'
import type { Tab } from './tabs.ts'

export type TrayState = { folded: boolean; screenshot: boolean }

const ROADS: [Surface, string][] = [['asphalt', 'Road'], ['dirt', 'Dirt road'], ['sand', 'Sand road'], ['wet', 'Wet road']]
const DENSITIES: Density[] = ['thin', 'normal', 'dense']
const LAND_MODES: [LandBrush['mode'], string][] = [['raise', 'Raise'], ['lower', 'Lower'], ['clear', 'Clear']]
// Normal is the Low plates
const GRASS_LABELS: Record<GrassKind, string> = { Field_High: 'High field', Plate_High: 'High plate', Field_Low: 'Normal field', Plate_Low: 'Normal plate', Field_Mix: 'Mixed field', Plate_Mix: 'Mixed plate' }

const ROAD_HINT = 'Click to add points, or hold and drag to draw. Enter, double click or release after a drag ends, Escape cancels, Backspace removes the last point.'

const HINTS: Record<Tool, string> = {
  select: '',
  asphalt: ROAD_HINT,
  dirt: ROAD_HINT,
  sand: ROAD_HINT,
  wet: ROAD_HINT,
  object: 'Click to place one object.',
  brush: 'Hold and paint. Alt + paint removes this group. Escape cancels the stroke. Space + drag moves the map.',
  row: 'Hold and drag a line: the ticked kinds stand along it at an equal distance. Escape cancels the row. Space + drag moves the map.',
  grass: 'Hold and paint. Alt + paint removes all grass. Escape cancels the stroke. Space + drag moves the map.',
  land: 'Hold and paint. One press is one step. Escape cancels the stroke. Space + drag moves the map.',
  hole: 'Click on a road to place a hole.',
  gate: 'Click to place a gate, 0 or 2 in a map. Near a road end it snaps to the end.',
  garage: 'Click to put the one garage there, or to move it. A map with gates has none.',
  wall: 'Click to place a wall with one straight piece. It runs to +x, the hill is on the +z side.',
  scale: 'Click two points on the picture, type the real distance, press Enter. Escape starts again.',
  picture: 'Drag moves the picture, Shift + drag turns it. Arrow keys move 0.1 m, with Shift 1 m. Space + drag moves the map.',
}

const RANDOM_HINTS: Partial<Record<Tool, string>> = {
  object: 'Click to place a random number of objects in a random circle.',
  brush: 'Hold and paint: each stroke has a random radius, density and mix of the ticked kinds. Alt + paint removes this group. Escape cancels the stroke.',
  row: 'Hold and drag a line: each row has a random mix of the ticked kinds. Escape cancels the row. Space + drag moves the map.',
  grass: 'Hold and paint: each stroke has a random kind of grass and radius. Alt + paint removes all grass. Escape cancels the stroke.',
  hole: 'Click on a road to place 1 to 4 random holes.',
  wall: 'Click near a road to place a random wall that faces the road.',
}

type Content = { modes?: ReactNode; cards?: ReactNode; fields?: ReactNode }

const BOX_HINT = 'Shift + drag draws a box around objects, to move, copy or delete them together.'

const sizeOf = (name: string) => sizeText(CARDS.metres[name])

function RandomSwitch({ editor, on }: { editor: Editor; on: boolean }) {
  return (
    <label>
      <input type='checkbox' checked={on} onChange={(event) => editor.setRandom(event.currentTarget.checked)} />{' '}
      Random
    </label>
  )
}

function roads(editor: Editor, { tool }: EditorState): Content {
  return { cards: ROADS.map(([surface, label]) => <Card key={surface} name={surface} label={label} size={`${WIDTHS[surface]} m`} pressed={tool === surface} onClick={() => editor.setTool(surface)} />) }
}

/** One places the kind of one card, Brush paints the ticked kinds of one group and Row stands them along a line. */
function nature(editor: Editor, { tool, kind, brush, randomOn, scatterGroup, painting, rowGap }: EditorState): Content {
  const mixing = tool === 'brush' || tool === 'row' // the ticked kinds, not one card
  const shownGroup = mixing ? brush.group : scatterGroup
  const kinds = GROUPS.find(({ group }) => group === shownGroup)?.kinds ?? []
  const chosen = familyOf(kind)
  const shapes = shapesOf(chosen)
  const rolled = randomOn ? painting : undefined
  return {
    modes: (
      <>
        <button type='button' aria-pressed={!mixing} onClick={() => editor.setTool('object')}>One</button>
        <button type='button' aria-pressed={tool === 'brush'} onClick={() => editor.setTool('brush')}>Brush</button>
        <button type='button' aria-pressed={tool === 'row'} onClick={() => editor.setTool('row')}>Row</button>
        <span />
        {GROUPS.map(({ group, label }) => <button key={group} type='button' aria-pressed={shownGroup === group} onClick={() => (mixing ? editor.setBrush({ group }) : editor.setScatterGroup(group))}>{label}</button>)}
      </>
    ),
    cards: kinds.map((family) => {
      // The chosen shape, or A for a random one
      const picture = !mixing && family === chosen && ASSETS.has(kind) ? kind : (shapesOf(family)[0] ?? family)
      return (
        <Card
          key={family}
          name={picture}
          label={labelOf(family)}
          size={sizeOf(picture)}
          pressed={mixing ? brush.kinds.includes(family) : !randomOn && family === chosen}
          // The mix keeps one kind: the last ticked card cannot be taken away
          disabled={mixing && brush.kinds.length === 1 && brush.kinds[0] === family}
          onClick={() => {
            if (mixing) return editor.toggleKind(family)
            // The card of the chosen kind keeps the chosen shape
            if (family !== chosen) editor.setKind(family)
            editor.setRandom(false)
          }}
        />
      )
    }),
    fields: (
      <>
        <RandomSwitch editor={editor} on={randomOn} />
        {tool === 'row' ? (
          <>
            <NumberField label='Distance (m)' shown={rowGap} min={ROW_GAP.min} max={ROW_GAP.max} commit={(metres) => editor.setRowGap(metres)} />
            {rolled && <p>Next row: {rolled.kinds.map(labelOf).join(', ')}</p>}
          </>
        ) : tool === 'brush' ? (
          <>
            <NumberField label='Radius (m)' shown={(rolled ?? brush).radius} min={BRUSH_RADIUS.min} max={BRUSH_RADIUS.max} disabled={randomOn} commit={(radius) => editor.setBrush({ radius })} />
            <div>
              {DENSITIES.map((density) => <button key={density} type='button' aria-pressed={(rolled ?? brush).density === density} disabled={randomOn} onClick={() => editor.setBrush({ density })}>{density[0].toUpperCase() + density.slice(1)}</button>)}
            </div>
            {rolled && <p>Next stroke: {rolled.kinds.map(labelOf).join(', ')}</p>}
          </>
        ) : (
          !randomOn && shapes.length > 0 && kinds.includes(chosen) && (
            <label>
              Shape{' '}
              <select value={kind} onChange={(event) => editor.setKind(event.currentTarget.value)}>
                <option value={chosen}>Random shape</option>
                {shapes.map((name) => <option key={name} value={name}>{name.slice(-1)}</option>)}
              </select>
            </label>
          )
        )}
      </>
    ),
  }
}

function walls(editor: Editor, { wallKind, randomOn }: EditorState): Content {
  return {
    cards: [...WALL_KINDS].map(([name, { label }]) => (
      <Card key={name} name={name} label={label} size={sizeOf(name)} pressed={!randomOn && wallKind === name} onClick={() => { editor.setWallKind(name); editor.setRandom(false) }} />
    )),
    fields: <RandomSwitch editor={editor} on={randomOn} />,
  }
}

function grass(editor: Editor, { grassBrush, grassPainting, randomOn }: EditorState): Content {
  const { kind, radius } = randomOn ? grassPainting : grassBrush
  return {
    cards: GRASS_KINDS.map((name) => (
      <Card key={name} name={name} label={GRASS_LABELS[name]} size={sizeOf(name)} pressed={kind === name} onClick={() => { editor.setGrass({ kind: name }); editor.setRandom(false) }} />
    )),
    fields: (
      <>
        <RandomSwitch editor={editor} on={randomOn} />
        <NumberField label='Radius (m)' shown={radius} min={BRUSH_RADIUS.min} max={BRUSH_RADIUS.max} disabled={randomOn} commit={(next) => editor.setGrass({ radius: next })} />
        {randomOn && <p>Next stroke: {GRASS_LABELS[kind].toLowerCase()}, radius {radius} m</p>}
      </>
    ),
  }
}

function land(editor: Editor, { landBrush: { mode, radius, step } }: EditorState): Content {
  return {
    cards: LAND_MODES.map(([name, label]) => <Card key={name} name={name} label={label} pressed={mode === name} onClick={() => editor.setLand({ mode: name })} />),
    fields: (
      <>
        <NumberField label='Radius (m)' shown={radius} min={BRUSH_RADIUS.min} max={BRUSH_RADIUS.max} commit={(next) => editor.setLand({ radius: next })} />
        <NumberField label='Step (m)' shown={step} min={LAND_STEPS.min} max={LAND_STEPS.max} disabled={mode === 'clear'} commit={(next) => editor.setLand({ step: next })} />
      </>
    ),
  }
}

function holes(editor: Editor, { tool, holeKind, randomOn }: EditorState): Content {
  return {
    cards: (
      <>
        {[...HOLES.keys()].map((name) => (
          <Card key={name} name={name} label={holeLabel(name)} size={sizeOf(name)} pressed={tool === 'hole' && !randomOn && holeKind === name} onClick={() => { editor.setTool('hole'); editor.setHoleKind(name); editor.setRandom(false) }} />
        ))}
        <Card name='gate' label='Gate' pressed={tool === 'gate'} onClick={() => editor.setTool('gate')} />
        <Card name='garage' label='Garage' pressed={tool === 'garage'} onClick={() => editor.setTool('garage')} />
      </>
    ),
    fields: tool === 'hole' && <RandomSwitch editor={editor} on={randomOn} />,
  }
}

const CONTENT: Partial<Record<Tab, (editor: Editor, state: EditorState) => Content>> = { roads, nature, walls, grass, land, holes }

/** The tools at the bottom: tabs, and under them the cards and fields of the open one. `children`: the fields of the screenshot. */
export function Tray({ editor, tray, setTray, children }: { editor: Editor; tray: TrayState; setTray: (next: TrayState) => void; children: ReactNode }) {
  const state = useSyncExternalStore(editor.subscribe, editor.getSnapshot)
  const { tool, randomOn } = state
  const last = useRef<Partial<Record<Tab, Tool>>>({})
  useEffect(() => {
    last.current[tabOf(tool)] = tool
  }, [tool])
  const section = useRef<HTMLElement>(null)
  const selectTab = useRef<HTMLButtonElement>(null)
  // Read before this render reaches the page: it can take away Done or the card that has the focus
  const held = section.current?.contains(document.activeElement)
  useLayoutEffect(() => {
    if (held && document.activeElement === document.body) selectTab.current?.focus()
  })

  // The real distance of the scale is typed in the drawer, so it cannot be hidden with that tool
  const folded = tray.folded && tool !== 'scale'
  const open = openTab(tool, tray.screenshot)
  const choose = (tab: Tab) => {
    // The open tab only opens a folded tray: a drawing or a scale that is going on stays
    if (tab !== open) editor.setTool(toolOfTab(tab, last.current))
    setTray({ folded: false, screenshot: tab === 'screenshot' })
  }

  // The hint of a selected road or thing stays with its fields, in the bar above the tray
  const hint = open === 'select' && !state.selection && !state.chosen.length ? BOX_HINT : (randomOn && RANDOM_HINTS[tool]) || HINTS[tool]
  const { modes, cards, fields } = CONTENT[open]?.(editor, state) ?? {}

  return (
    <section ref={section} className='tray' aria-label='Tools' onMouseDown={keepFocus}>
      <div className='tabs'>
        {TABS.map(([tab, label]) => (
          <button key={tab} ref={tab === 'select' ? selectTab : undefined} type='button' aria-pressed={open === tab} onClick={() => choose(tab)}>{label}</button>
        ))}
        {isCardTool(tool) && <button type='button' className='done' onClick={() => editor.setTool('select')}>Done</button>}
        <button type='button' className='fold' aria-expanded={!folded} disabled={tool === 'scale'} onClick={() => setTray({ ...tray, folded: !folded })}>{folded ? 'Show' : 'Hide'}</button>
      </div>
      {!folded && (
        <div className='drawer'>
          <p className='hint'>{hint}</p>
          <div className='content'>
            <div className='choices'>
              {modes && <div className='modes' role='group' aria-label='How and what to place'>{modes}</div>}
              {cards && <div className='cards'>{cards}</div>}
              {open === 'screenshot' && children}
            </div>
            {fields && <div className='fields'>{fields}</div>}
          </div>
        </div>
      )}
    </section>
  )
}
