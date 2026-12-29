import { useEffect, useEffectEvent, useRef, useState, useSyncExternalStore } from 'react'
import { createAutosave } from './autosave.ts'
import { createBridgeFinder } from './bridge-finder.ts'
import type { Point } from './curve.ts'
import { createEditor } from './editor.ts'
import { Files } from './Files.tsx'
import { askRoads, createSearch, followRoad } from './find-roads.ts'
import { createKeyDrag, createPicture } from './picture-store.ts'
import { PictureFields } from './PictureFields.tsx'
import { viewOf } from './picture.ts'
import { Panel, keepFocus } from './Panel.tsx'
import { createChecker } from './problems.ts'
import { Problems } from './Problems.tsx'
import { SelectionBar } from './SelectionBar.tsx'
import type { Storage } from './store.ts'
import { Tray } from './Tray.tsx'
import type { TrayState } from './Tray.tsx'
import { startOf } from './view.ts'
import type { Middle, ViewControls } from './view.ts'

export function MapView({ storage }: { storage: Storage }) {
  const rootRef = useRef<HTMLElement>(null)
  const stageRef = useRef<HTMLDivElement>(null)
  const positionRef = useRef<HTMLDivElement>(null)
  const view = useRef<ViewControls>(null) // set while the map is open
  const [editor] = useState(() => createEditor(storage.start))
  const [find] = useState(() => createBridgeFinder())
  const [checker] = useState(() => createChecker(editor, find))
  const { problems } = useSyncExternalStore(checker.subscribe, checker.getSnapshot)
  // Not premultiplied: WebGL takes a bitmap as it is, and the map would mix half clear pixels twice
  const [picture] = useState(() => createPicture(
    (blob) => createImageBitmap(blob, { premultiplyAlpha: 'none' }),
    storage.savePicture,
    (found, size, from, to) => editor.placeRoads(found, (road) => followRoad(road, size, from, to)),
  ))
  // Only the dev server can search, and the built app must not send the picture anywhere
  const [search] = useState(() => createSearch(picture, editor, import.meta.env.DEV ? askRoads : undefined))
  const [saved, setSaved] = useState(storage.start ? 'Saved' : 'Autosave is on')

  // -- The map --

  const [chunk, setChunk] = useState<typeof import('./View3d.tsx')>() // its own file, so that Three.js is not in the first page
  const [opened, setOpened] = useState<{ start: Middle; failed?: string }>(() => ({ start: startOf(storage.start?.garage) })) // failed: why there is no map
  const [tray, setTray] = useState<TrayState>({ folded: false, screenshot: false })
  const hasGarage = useSyncExternalStore(editor.subscribe, () => editor.getSnapshot().map.garage !== undefined)

  /** The position text. */
  const showPlace = (at: Point | undefined) => {
    if (positionRef.current) positionRef.current.textContent = at ? `x ${at[0].toFixed(2)} m, z ${at[1].toFixed(2)} m` : 'x -, z -'
  }
  /** The view goes, and frees all that it holds. "Try again" opens a new one at the same place. */
  const fail = (failed: string) => {
    const start = view.current?.middle() ?? opened.start
    showPlace(undefined)
    setOpened({ start, failed })
  }
  const load = (file: Blob) => {
    const stage = stageRef.current
    if (!stage) return
    // The fields and messages of the screenshot are in its tab, also for a picture that came by paste or drop
    setTray({ folded: false, screenshot: true })
    const { tool } = editor.getSnapshot()
    if (tool !== 'scale' && tool !== 'picture') editor.setTool('select')
    const { at: [x, z] } = view.current?.middle() ?? opened.start
    void picture.load(file, { minX: x, maxX: x, minZ: z, maxZ: z }).then((taken) => {
      const { loaded } = picture.getSnapshot()
      if (!taken || !loaded) return
      // A new picture is often larger than the view
      view.current?.show(viewOf(loaded.place, loaded.image, stage.clientWidth, stage.clientHeight))
      return search(file)
    })
  }
  const loadGiven = useEffectEvent(load) // by paste or drop
  const chunkFailed = useEffectEvent(() => fail('The map could not be loaded'))

  useEffect(() => {
    if (opened.failed !== undefined) return
    import('./View3d.tsx').then(setChunk, (reason: unknown) => {
      console.warn(reason)
      chunkFailed()
    })
  }, [opened.failed])
  useEffect(() => checker.start(), [checker])
  useEffect(() => {
    if (storage.picture) void picture.restore(storage.picture.blob, storage.picture.kept)
  }, [picture, storage])
  useEffect(() => {
    if (!storage.save) return
    const autosave = createAutosave(editor, storage.save, setSaved)
    const onHidden = () => {
      if (document.visibilityState === 'hidden') autosave.flush()
    }
    document.addEventListener('visibilitychange', onHidden)
    window.addEventListener('pagehide', autosave.flush)
    return () => {
      document.removeEventListener('visibilitychange', onHidden)
      window.removeEventListener('pagehide', autosave.flush)
      autosave.stop()
    }
  }, [editor, storage])

  useEffect(() => editor.subscribe(() => {
    if (editor.getSnapshot().tool !== 'scale') picture.clearPoints()
  }), [editor, picture])

  // -- Keys, paste, drop and the gestures of the page --

  useEffect(() => {
    const root = rootRef.current, stage = stageRef.current
    if (!root || !stage) return
    let space = false
    const arrows = createKeyDrag(picture)
    const holdSpace = (down: boolean) => {
      space = down
      view.current?.space(down)
    }
    const onPaste = (event: ClipboardEvent) => {
      const file = event.clipboardData?.files[0]
      if (!file) return
      event.preventDefault()
      loadGiven(file)
    }
    // Only on the map, or on the message in its place: a file field of the panel keeps its own drop
    const onMap = (target: EventTarget | null) => target instanceof Element && target.closest('canvas, .loading, .failed') !== null
    const onDragOver = (event: DragEvent) => {
      if (onMap(event.target) && event.dataTransfer?.types.includes('Files')) event.preventDefault()
    }
    const onDrop = (event: DragEvent) => {
      const file = event.dataTransfer?.files[0]
      if (!onMap(event.target) || !file) return
      event.preventDefault() // the browser would open the file and leave the editor
      loadGiven(file)
    }
    const onKeyDown = (event: KeyboardEvent) => {
      const key = event.key.toLowerCase()
      // So Undo finds a finished step, and a key up that macOS loses while Cmd is held does not leave the hold open
      if (!key.startsWith('arrow') && key !== 'shift') arrows.end()
      if (event.target instanceof HTMLInputElement || event.target instanceof HTMLSelectElement) return
      if (event.metaKey || event.ctrlKey) {
        if (key !== 'z' && !(key === 'y' && event.ctrlKey)) return
        // Undo during a drag would start a second drag at the next move and drop redo
        if (!view.current?.isPressed()) key === 'z' && !event.shiftKey ? editor.undo() : editor.redo()
      // Space on a focused button presses that button
      } else if (key === ' ' && !(event.target instanceof HTMLButtonElement)) {
        holdSpace(true)
      } else if (key.startsWith('arrow') && editor.getSnapshot().tool === 'picture') {
        const step = event.shiftKey ? 1 : 0.1
        arrows.press(key, key === 'arrowright' ? step : key === 'arrowleft' ? -step : 0, key === 'arrowdown' ? step : key === 'arrowup' ? -step : 0)
      } else if (key === 'delete' || key === 'backspace') editor.remove()
      else if (key === 'escape') {
        view.current?.dropBox()
        picture.clearPoints()
        editor.escape()
      }
      // Enter on a focused button presses that button
      else if (key === 'enter' && !(event.target instanceof HTMLButtonElement)) editor.finish()
      else return
      event.preventDefault()
    }
    const onKeyUp = (event: KeyboardEvent) => {
      // Before the checks below: the focus and the tool can be other ones by now
      arrows.release(event.key.toLowerCase())
      if (event.key !== ' ' || event.target instanceof HTMLInputElement || event.target instanceof HTMLSelectElement) return
      // Firefox presses a button on key up: stopped only if this Space was for the map
      if (space || !(event.target instanceof HTMLButtonElement)) event.preventDefault()
      holdSpace(false)
    }
    // Over the tray the wheel scrolls its cards. A pinch must not zoom the page, over the map or not; Safari sends its own events for it
    const keepPage = (event: Event) => {
      if (!(event instanceof WheelEvent) || event.ctrlKey) event.preventDefault()
    }

    const listeners = new AbortController()
    const { signal } = listeners
    window.addEventListener('paste', onPaste, { signal })
    window.addEventListener('keydown', onKeyDown, { signal })
    window.addEventListener('keyup', onKeyUp, { signal })
    window.addEventListener('blur', () => {
      holdSpace(false)
      arrows.end()
    }, { signal })
    // Capture: before the map takes the press. The mouse starts its own drag, and a button finds a finished step
    window.addEventListener('pointerdown', arrows.end, { capture: true, signal })
    stage.addEventListener('dragover', onDragOver, { signal })
    stage.addEventListener('drop', onDrop, { signal })
    for (const type of ['wheel', 'gesturestart', 'gesturechange']) root.addEventListener(type, keepPage, { passive: false, signal })
    return () => {
      listeners.abort()
      arrows.end()
    }
  }, [editor, picture])

  const noMap = opened.failed !== undefined
  let map = <p role='status' className='loading'>Loading the map…</p>
  if (opened.failed !== undefined) {
    map = (
      <div className='failed' role='alert'>
        <p>{opened.failed}</p>
        <button type='button' onClick={() => setOpened({ start: opened.start })}>Try again</button>
      </div>
    )
  } else if (chunk) {
    map = <chunk.View3d editor={editor} checker={checker} picture={picture} start={opened.start} controls={view} showPlace={showPlace} fail={fail} />
  }

  return (
    <main ref={rootRef}>
      <div ref={stageRef} className='stage'>
        {map}
        <Panel editor={editor}>
          <Files editor={editor} find={find} show={checker.show} saved={saved} off={storage.off} notice={storage.notice} />
        </Panel>
        <nav aria-label='Zoom' onMouseDown={keepFocus}>
          <button type='button' aria-label='Zoom in' disabled={noMap} onClick={() => view.current?.zoom(1.5)}>+</button>
          <button type='button' aria-label='Zoom out' disabled={noMap} onClick={() => view.current?.zoom(1 / 1.5)}>−</button>
          <button type='button' disabled={noMap || !hasGarage} onClick={() => view.current?.fit()}>Fit to garage</button>
        </nav>
        <Problems
          problems={problems}
          pick={(id) => {
            // The click gives Select, also over the Screenshot tab
            setTray((open) => ({ ...open, screenshot: false }))
            // Without a map it is still selected, for the bar below it
            if (view.current) view.current.goTo(id)
            else editor.select(id)
          }}
        />
        <div className='position' ref={positionRef} />
      </div>
      <SelectionBar editor={editor} copy={() => editor.copy(checker.getSnapshot().bridges)} />
      <Tray editor={editor} tray={tray} setTray={setTray}>
        <PictureFields editor={editor} picture={picture} load={load} />
      </Tray>
    </main>
  )
}
