import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { createAutosave } from './autosave.ts'
import { createBridgeFinder } from './bridge-finder.ts'
import { fitCamera, gridStep, panBy, screenToWorld, worldToScreen, zoomAt } from './camera.ts'
import type { Camera } from './camera.ts'
import type { Point } from './curve.ts'
import { draw, drawGhost } from './draw.ts'
import { createEditor, inside, isPaintTool } from './editor.ts'
import { Files } from './Files.tsx'
import { handleAt, handlesOf, turnTo } from './handles.ts'
import { findItem } from './items.ts'
import { createPicture } from './picture-store.ts'
import { PictureFields } from './PictureFields.tsx'
import type { Place } from './picture.ts'
import { TOP } from './pictures.ts'
import { Panel, keepFocus } from './Panel.tsx'
import { boxOf, createChecker } from './problems.ts'
import { Problems } from './Problems.tsx'
import { SelectionBar } from './SelectionBar.tsx'
import type { Storage } from './store.ts'
import { Tray } from './Tray.tsx'
import type { TrayState } from './Tray.tsx'
import { GARAGE, HIT, SLOP, idsInBox, inPicture, middleOfBox, showBox } from './view.ts'
import type { Middle, Pixel, ViewControls } from './view.ts'
import type { View3d } from './View3d.tsx'

type FlatControls = ViewControls & { load: (file: Blob) => void; release: () => void } // release: of what a mouse button holds

export function MapView({ storage }: { storage: Storage }) {
  const rootRef = useRef<HTMLElement>(null)
  const stageRef = useRef<HTMLDivElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const ghostRef = useRef<HTMLCanvasElement>(null)
  const boxRef = useRef<HTMLDivElement>(null)
  const positionRef = useRef<HTMLDivElement>(null)
  const barRef = useRef<HTMLDivElement>(null)
  const lengthRef = useRef<HTMLSpanElement>(null)
  const flat = useRef<FlatControls>(null)
  const view3d = useRef<ViewControls>(null)
  const [editor] = useState(() => createEditor(storage.start))
  const [find] = useState(() => createBridgeFinder())
  const [checker] = useState(() => createChecker(editor, find))
  const { problems } = useSyncExternalStore(checker.subscribe, checker.getSnapshot)
  const [picture] = useState(() => createPicture((blob) => createImageBitmap(blob), storage.savePicture))
  const [saved, setSaved] = useState(storage.start ? 'Saved' : 'Autosave is on')

  // -- 3D view --

  const [view, setView] = useState<{ Shown: typeof View3d; start: Middle }>()
  const [note, setNote] = useState('')
  const loading3d = useRef(false)
  const [riding, setRiding] = useState(false)
  const [tray, setTray] = useState<TrayState>({ folded: false, screenshot: false })
  // For the key listener: no key works on the map during a ride
  const ridingRef = useRef(false)

  const ride = (on: boolean) => {
    ridingRef.current = on
    setRiding(on)
  }
  const open3d = async () => {
    if (loading3d.current) return
    loading3d.current = true
    setNote('')
    const loaded = await import('./View3d.tsx').catch((reason: unknown) => void console.warn(reason))
    loading3d.current = false
    if (!loaded) return setNote('The 3D view could not be loaded')
    const start = flat.current?.middle()
    if (!start) return
    // A box, a row or a drag of several does not go on under the 3D view. Another drag does, and holds back undo until the button is up
    flat.current?.dropBox()
    const { tool: held, chosen } = editor.getSnapshot()
    if (held === 'row' || chosen.length) flat.current?.release()
    // The screenshot is flat: its two tools have nothing to do in 3D
    const { tool } = editor.getSnapshot()
    if (tool === 'scale' || tool === 'picture') editor.setTool('select')
    // 3D has no Screenshot tab: if it was open, Select is
    setTray((open) => ({ ...open, screenshot: false }))
    setView({ Shown: loaded.View3d, start })
  }
  const close3d = (text = '') => {
    const middle = view3d.current?.middle()
    // A ride hides the tray and `show` needs the real height of the stage. Not flushSync: 3D also calls this from an effect
    rootRef.current?.classList.remove('riding')
    if (middle) flat.current?.show(middle)
    ride(false)
    setView(undefined)
    setNote(text)
  }
  /** The position text, of the flat map and of the 3D view. */
  const showPlace = (at: Point | undefined) => {
    if (positionRef.current) positionRef.current.textContent = at ? `x ${at[0].toFixed(2)} m, z ${at[1].toFixed(2)} m` : 'x -, z -'
  }
  // The view that is open
  const shown = () => view3d.current ?? flat.current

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

  // The camera lives here, not in React state: moving the map renders nothing again.
  useEffect(() => {
    const root = rootRef.current, stage = stageRef.current, canvas = canvasRef.current, over = ghostRef.current
    const ctx = canvas?.getContext('2d'), ghost = over?.getContext('2d')
    if (!root || !stage || !canvas || !ctx || !over || !ghost) return
    let camera: Camera = { zoom: 1, panX: 0, panY: 0 }
    let width = 0, height = 0
    let frame = 0
    let mouse: { x: number; y: number } | undefined
    // x and y: where the pointer was; a point drag has not moved until it passes SLOP
    let drag: { id: number; x: number; y: number; point?: { from: Point; moved: boolean }; stroke?: boolean; turn?: { center: Point; moved: boolean }; picture?: { from: Place; angle?: number }; mark?: { moved: boolean }; box?: { from: Pixel; time: number; moved: boolean } } | undefined
    let space = false
    let sheet: ImageBitmap | undefined
    let pointed = false // by a mouse: a finger or a pen has no picture that follows it
    let ghostFrame = 0

    const paint = () => {
      cancelAnimationFrame(frame)
      frame = 0
      // Under the 3D view
      if (canvas.hidden) return
      const dpr = window.devicePixelRatio
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      const { errors, bridges } = checker.getSnapshot()
      const state = editor.getSnapshot()
      // No handle while another thing is dragged
      const handles = editor.isDragging() && !drag?.turn ? [] : handlesOf(state, bridges, () => 1 / camera.zoom)
      draw(ctx, camera, width, height, state, mouse && inside(screenToWorld(camera, mouse.x, mouse.y)), errors, picture.getSnapshot(), bridges, sheet, handles)
      const metres = gridStep(camera.zoom, 80)
      if (barRef.current) barRef.current.style.width = `${metres * camera.zoom}px`
      if (lengthRef.current) lengthRef.current.textContent = `${metres} m`
      showPosition()
      paintGhost()
    }
    // The thing at the mouse has its own canvas: to draw all of a full map again takes 30 ms
    const paintGhost = () => {
      cancelAnimationFrame(ghostFrame)
      ghostFrame = 0
      const dpr = window.devicePixelRatio
      ghost.setTransform(dpr, 0, 0, dpr, 0, 0)
      ghost.clearRect(0, 0, width, height)
      if (!pointed || !mouse || drag || space) return
      const thing = editor.preview(screenToWorld(camera, mouse.x, mouse.y), HIT / camera.zoom)
      if (thing) drawGhost(ghost, camera, width, height, thing, editor.getSnapshot().map, sheet)
    }
    const hover = () => {
      ghostFrame ||= requestAnimationFrame(paintGhost)
    }
    // Only a mouse with no button down has a picture that follows it
    const watch = (event: PointerEvent) => {
      pointed = event.pointerType === 'mouse' && !event.buttons
      hover()
    }
    const showPosition = () => showPlace(mouse && screenToWorld(camera, mouse.x, mouse.y))
    const repaint = () => {
      // Nothing is asked for under the 3D view: `resize` draws when the map comes back
      if (!canvas.hidden) frame ||= requestAnimationFrame(paint)
    }
    const show = (next: Camera) => {
      camera = next
      repaint()
    }
    const showCursor = () => {
      canvas.style.cursor = drag && !drag.stroke && !drag.box ? (drag.point || drag.picture ? 'move' : 'grabbing') : space ? 'grab' : editor.getSnapshot().tool === 'picture' ? 'move' : editor.getSnapshot().tool === 'select' ? 'default' : 'crosshair'
    }
    // Until it has come, and if it is missing, the map shows shapes
    void fetch(TOP.file)
      .then((response) => response.blob())
      .then(createImageBitmap)
      .then((made) => {
        sheet = made
        repaint()
      })
      .catch((reason: unknown) => void console.warn(reason))
    const unsubscribePicture = picture.subscribe(repaint)
    const unsubscribe = editor.subscribe(() => {
      if (editor.getSnapshot().tool !== 'scale') picture.clearPoints()
      showCursor()
      repaint()
    })
    const unsubscribeChecker = checker.subscribe(repaint)
    showCursor()
    const fit = () => show(fitCamera(GARAGE, width, height))
    // A box without a width: only the metres from top to bottom set the zoom
    const cameraAt = ({ at: [x, z], metres }: Middle) => fitCamera({ minX: x, maxX: x, minZ: z - metres / 2, maxZ: z + metres / 2 }, width, height, 0)
    const goTo = (id: string) => {
      const box = boxOf(editor.getSnapshot().map, id)
      // Before the box: a road without points has none, and must still be selected to delete it
      editor.select(id)
      // Closer for a small thing, further out for a long road
      if (box) show(cameraAt(middleOfBox(box, width, height, 100, Math.max(camera.zoom, 8))))
    }
    const load = (file: Blob) => {
      // The fields and messages of the screenshot are in its tab, also for a picture that came by paste or drop
      setTray({ folded: false, screenshot: true })
      const { tool } = editor.getSnapshot()
      if (tool !== 'scale' && tool !== 'picture') editor.setTool('select')
      const [minX, minZ] = screenToWorld(camera, 0, 0)
      const [maxX, maxZ] = screenToWorld(camera, width, height)
      void picture.load(file, { minX, maxX, minZ, maxZ })
    }
    const middle = () => ({ at: screenToWorld(camera, width / 2, height / 2), metres: height / camera.zoom })
    // Space is for the view that is open. Kept here too: the view can change while the key is down
    const holdSpace = (down: boolean) => {
      space = down
      view3d.current?.space(down)
      showCursor()
      hover()
    }
    const controls: FlatControls = {
      zoom: (factor) => show(zoomAt(camera, width / 2, height / 2, factor)),
      fit,
      goTo,
      load,
      middle,
      show: (next) => {
        // The canvas is still hidden: it comes back with the size of the stage
        width = stage.clientWidth
        height = stage.clientHeight
        show(cameraAt(next))
      },
      isPressed: () => drag !== undefined,
      space: holdSpace,
      dropBox: () => {
        if (!drag?.box) return
        drag = undefined
        showBox(boxRef.current)
        showCursor()
      },
      release: () => {
        if (!drag) return
        controls.dropBox()
        drag = undefined
        picture.endDrag()
        editor.endDrag()
        showCursor()
      },
    }
    flat.current = controls
    // The angle of the mouse around the middle of the picture, on screen
    const angleTo = ({ x, z }: Place, at: { x: number; y: number }) => Math.atan2(at.y - camera.panY - z * camera.zoom, at.x - camera.panX - x * camera.zoom)
    const onPaste = (event: ClipboardEvent) => {
      if (canvas.hidden) return
      const file = event.clipboardData?.files[0]
      if (!file) return
      event.preventDefault()
      load(file)
    }
    const onDragOver = (event: DragEvent) => {
      if (event.dataTransfer?.types.includes('Files')) event.preventDefault()
    }
    const onDrop = (event: DragEvent) => {
      const file = event.dataTransfer?.files[0]
      if (!file) return
      event.preventDefault() // the browser would open the file and leave the editor
      load(file)
    }
    window.addEventListener('paste', onPaste)
    canvas.addEventListener('dragover', onDragOver)
    canvas.addEventListener('drop', onDrop)

    const resize = () => {
      const { clientWidth, clientHeight } = canvas
      if (!clientWidth || !clientHeight) {
        // Hidden under the 3D view: the mouse is not over it
        mouse = undefined
        return showPosition()
      }
      // The middle of the view stays in the middle
      camera = width ? panBy(camera, (clientWidth - width) / 2, (clientHeight - height) / 2) : fitCamera(GARAGE, clientWidth, clientHeight)
      width = clientWidth
      height = clientHeight
      over.width = canvas.width = Math.round(width * window.devicePixelRatio)
      over.height = canvas.height = Math.round(height * window.devicePixelRatio)
      // Now, not in the next frame: a new canvas size is empty
      paint()
    }
    const observer = new ResizeObserver(resize)
    observer.observe(canvas)

    // Moving the window to another screen changes the density but not the size
    let density: MediaQueryList | undefined
    const watchDensity = () => {
      density = window.matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`)
      density.addEventListener('change', onDensity, { once: true })
    }
    const onDensity = () => {
      resize()
      watchDensity()
    }
    watchDensity()

    const local = (clientX: number, clientY: number) => {
      const rect = canvas.getBoundingClientRect()
      return { x: clientX - rect.left, y: clientY - rect.top }
    }

    // Every wheel event zooms: a browser cannot tell a mouse wheel from a two-finger scroll
    const onWheel = (event: WheelEvent) => {
      // The list of problems scrolls by itself; a pinch there must not zoom the page
      if (!event.ctrlKey && event.target instanceof Element && event.target.closest('.problems')) return
      event.preventDefault()
      // The 3D camera has its own wheel
      if (canvas.hidden) return
      const pixels = event.deltaY * (event.deltaMode === WheelEvent.DOM_DELTA_LINE ? 16 : event.deltaMode === WheelEvent.DOM_DELTA_PAGE ? height : 1)
      // A pinch arrives as ctrl + wheel with small steps; the limit keeps ctrl + mouse wheel calm
      const exponent = event.ctrlKey ? Math.max(-30, Math.min(30, pixels)) * 0.01 : pixels * 0.0015
      mouse = local(event.clientX, event.clientY)
      // Over a button that lies on the map there is no picture
      if (event.target !== canvas) pointed = false
      show(zoomAt(camera, mouse.x, mouse.y, Math.exp(-exponent)))
    }

    // Safari sends its own events for a pinch and would zoom the page
    let pinch = 1
    const onGesture = (event: Event) => {
      event.preventDefault()
      if (canvas.hidden || !('scale' in event && typeof event.scale === 'number' && 'clientX' in event && typeof event.clientX === 'number' && 'clientY' in event && typeof event.clientY === 'number')) return
      const at = local(event.clientX, event.clientY)
      if (event.type === 'gesturechange') show(zoomAt(camera, at.x, at.y, event.scale / pinch))
      pinch = event.scale
    }

    const onDown = (event: PointerEvent) => {
      // Before the return: the right button takes the picture away too
      watch(event)
      if (drag || (event.button !== 0 && event.button !== 1)) return
      event.preventDefault() // no middle button auto scroll, no text selection
      // A typed width is saved before the selection changes
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
      mouse = local(event.clientX, event.clientY)
      let point: { from: Point; moved: boolean } | undefined
      const { tool } = editor.getSnapshot()
      if (event.button === 0 && !space && (tool === 'scale' || tool === 'picture')) {
        // Without a visible picture a drag moves the map
        const { loaded } = picture.getSnapshot()
        canvas.setPointerCapture(event.pointerId)
        drag = { id: event.pointerId, x: event.clientX, y: event.clientY }
        if (loaded?.shown && tool === 'scale') drag.mark = { moved: false }
        else if (loaded?.shown) {
          drag.picture = { from: loaded.place, angle: event.shiftKey ? angleTo(loaded.place, mouse) : undefined }
          picture.startDrag()
        }
        return showCursor()
      }
      if (event.button === 0 && !space) {
        const at = screenToWorld(camera, mouse.x, mouse.y)
        const handle = handleAt(editor.getSnapshot(), checker.getSnapshot().bridges, at, 1 / camera.zoom)
        if (handle?.kind === 'turn') {
          canvas.setPointerCapture(event.pointerId)
          drag = { id: event.pointerId, x: event.clientX, y: event.clientY, turn: { center: [handle.found.value.x, handle.found.value.z], moved: false } }
          return showCursor()
        }
        if (handle) return editor.extend(handle.kind, { at, time: event.timeStamp })
        // With Shift, Select draws a box, also from a thing
        if (tool === 'select' && event.shiftKey) {
          canvas.setPointerCapture(event.pointerId)
          drag = { id: event.pointerId, x: event.clientX, y: event.clientY, box: { from: [mouse.x, mouse.y], time: event.timeStamp, moved: false } }
          return showCursor()
        }
        const hit = editor.press(at, HIT / camera.zoom, event.timeStamp, event.altKey)
        const { map, selection } = editor.getSnapshot()
        if (hit === 'done') return
        if (hit === 'stroke') {
          canvas.setPointerCapture(event.pointerId)
          drag = { id: event.pointerId, x: event.clientX, y: event.clientY, stroke: true }
          return
        }
        const found = hit === 'item' && selection?.item !== undefined ? findItem(map, selection.item) : undefined
        if (found) point = { from: [found.value.x, found.value.z], moved: false }
        // Chosen objects go from the place of the press
        if (hit === 'item' && editor.getSnapshot().chosen.length) point = { from: at, moved: false }
        const from = hit === 'point' ? map.roads.find((road) => road.id === selection?.road)?.points[selection?.point ?? -1] : undefined
        if (from) point = { from: [from[0], from[1]], moved: false }
      }
      canvas.setPointerCapture(event.pointerId)
      drag = { id: event.pointerId, x: event.clientX, y: event.clientY, point }
      showCursor()
    }
    const onMove = (event: PointerEvent) => {
      mouse = local(event.clientX, event.clientY)
      watch(event)
      const { draft, tool } = editor.getSnapshot()
      if (isPaintTool(tool)) repaint() // the circle follows the mouse
      if (drag?.id !== event.pointerId) {
        if (draft.length) repaint()
        return showPosition()
      }
      if (drag.stroke) {
        editor.paintTo(screenToWorld(camera, mouse.x, mouse.y))
        return showPosition()
      }
      const dx = event.clientX - drag.x, dy = event.clientY - drag.y
      if (drag.box) {
        drag.box.moved ||= Math.hypot(dx, dy) > SLOP
        if (drag.box.moved) showBox(boxRef.current, drag.box.from, inPicture([mouse.x, mouse.y], canvas))
        return showPosition()
      }
      if (drag.picture) {
        const { from, angle } = drag.picture
        if (angle === undefined) picture.move(from.x + dx / camera.zoom, from.z + dy / camera.zoom)
        else picture.turn(from.turn - (angleTo(from, mouse) - angle))
        return showPosition()
      }
      if (drag.mark) {
        drag.mark.moved ||= Math.hypot(dx, dy) > SLOP
        if (!drag.mark.moved) return showPosition()
      }
      if (drag.turn) {
        drag.turn.moved ||= Math.hypot(dx, dy) > SLOP
        if (drag.turn.moved) editor.dragTurn(turnTo(drag.turn.center, screenToWorld(camera, mouse.x, mouse.y), event.shiftKey))
        return showPosition()
      }
      if (drag.point) {
        drag.point.moved ||= Math.hypot(dx, dy) > SLOP
        // The point moves as far as the mouse, so it does not jump to the mouse
        if (drag.point.moved) editor.dragTo([drag.point.from[0] + dx / camera.zoom, drag.point.from[1] + dy / camera.zoom], HIT / camera.zoom)
        return showPosition()
      }
      show(panBy(camera, dx, dy))
      drag = { id: drag.id, x: event.clientX, y: event.clientY, mark: drag.mark }
    }
    const onUp = (event: PointerEvent) => {
      // Before the return: a click of a placing tool and the right button start no drag
      watch(event)
      if (drag?.id !== event.pointerId) return
      // lostpointercapture comes after pointerup, when drag is already gone
      if (drag.mark && !drag.mark.moved && event.type === 'pointerup') picture.addPoint(screenToWorld(camera, drag.x - canvas.getBoundingClientRect().left, drag.y - canvas.getBoundingClientRect().top))
      // Without pointerup the browser has taken the pointer: nothing is chosen
      if (drag.box && event.type === 'pointerup') endBox(drag.box, event)
      controls.release()
    }
    const endBox = ({ from, time, moved }: { from: Pixel; time: number; moved: boolean }, event: PointerEvent) => {
      // A click is a click, also with Shift
      if (!moved) return void editor.press(screenToWorld(camera, from[0], from[1]), HIT / camera.zoom, time, event.altKey)
      const to = local(event.clientX, event.clientY)
      editor.choose(idsInBox(editor.getSnapshot().map.objects, ({ x, z }) => worldToScreen(camera, [x, z]), from, inPicture([to.x, to.y], canvas)))
    }
    const onLeave = () => {
      mouse = undefined
      showPosition()
      hover()
      const { draft, tool } = editor.getSnapshot()
      if (draft.length || isPaintTool(tool)) repaint()
    }

    const onKeyDown = (event: KeyboardEvent) => {
      if (ridingRef.current) return
      if (event.target instanceof HTMLInputElement || event.target instanceof HTMLSelectElement) return
      const key = event.key.toLowerCase()
      if (event.metaKey || event.ctrlKey) {
        if (key !== 'z' && !(key === 'y' && event.ctrlKey)) return
        // Undo during a drag would start a second drag at the next move and drop redo
        // Both are asked: a drag of the flat map can go on under a 3D view that has just come
        if (!controls.isPressed() && !view3d.current?.isPressed()) key === 'z' && !event.shiftKey ? editor.undo() : editor.redo()
      // Space on a focused button presses that button
      } else if (key === ' ' && !(event.target instanceof HTMLButtonElement)) {
        holdSpace(true)
      } else if (key.startsWith('arrow') && editor.getSnapshot().tool === 'picture') {
        const { loaded } = picture.getSnapshot()
        const step = event.shiftKey ? 1 : 0.1
        if (loaded?.shown) picture.move(loaded.place.x + (key === 'arrowright' ? step : key === 'arrowleft' ? -step : 0), loaded.place.z + (key === 'arrowdown' ? step : key === 'arrowup' ? -step : 0))
      } else if (key === 'delete' || key === 'backspace') editor.remove()
      else if (key === 'escape') {
        controls.dropBox()
        view3d.current?.dropBox()
        picture.clearPoints()
        editor.escape()
      }
      // Enter on a focused button presses that button
      else if (key === 'enter' && !(event.target instanceof HTMLButtonElement)) editor.finish()
      else return
      event.preventDefault()
    }
    const onKeyUp = (event: KeyboardEvent) => {
      if (event.key !== ' ' || event.target instanceof HTMLInputElement || event.target instanceof HTMLSelectElement) return
      // Firefox presses a button on key up: stopped only if this Space was for the map
      if (space || !(event.target instanceof HTMLButtonElement)) event.preventDefault()
      holdSpace(false)
    }
    const onBlur = () => holdSpace(false)
    window.addEventListener('keydown', onKeyDown)
    window.addEventListener('keyup', onKeyUp)
    window.addEventListener('blur', onBlur)

    // Over the tray the wheel scrolls its cards. A pinch there must still not zoom the page
    const keepPage = (event: Event) => {
      if (!(event instanceof WheelEvent) || event.ctrlKey) event.preventDefault()
    }
    for (const type of ['wheel', 'gesturestart', 'gesturechange']) root.addEventListener(type, keepPage, { passive: false })
    stage.addEventListener('wheel', onWheel, { passive: false })
    for (const type of ['gesturestart', 'gesturechange', 'gestureend']) stage.addEventListener(type, onGesture)
    canvas.addEventListener('pointerdown', onDown)
    canvas.addEventListener('pointermove', onMove)
    canvas.addEventListener('pointerup', onUp)
    canvas.addEventListener('lostpointercapture', onUp)
    canvas.addEventListener('pointerleave', onLeave)
    return () => {
      cancelAnimationFrame(frame)
      cancelAnimationFrame(ghostFrame)
      unsubscribe()
      unsubscribeChecker()
      unsubscribePicture()
      window.removeEventListener('paste', onPaste)
      canvas.removeEventListener('dragover', onDragOver)
      canvas.removeEventListener('drop', onDrop)
      window.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('keyup', onKeyUp)
      window.removeEventListener('blur', onBlur)
      observer.disconnect()
      density?.removeEventListener('change', onDensity)
      for (const type of ['wheel', 'gesturestart', 'gesturechange']) root.removeEventListener(type, keepPage)
      stage.removeEventListener('wheel', onWheel)
      for (const type of ['gesturestart', 'gesturechange', 'gestureend']) stage.removeEventListener(type, onGesture)
      canvas.removeEventListener('pointerdown', onDown)
      canvas.removeEventListener('pointermove', onMove)
      canvas.removeEventListener('pointerup', onUp)
      canvas.removeEventListener('lostpointercapture', onUp)
      canvas.removeEventListener('pointerleave', onLeave)
    }
  }, [editor, checker, picture])

  return (
    <main ref={rootRef} className={riding ? 'riding' : undefined}>
      <div ref={stageRef} className='stage'>
        <canvas ref={canvasRef} hidden={view !== undefined} aria-label='Map, top view. The garage is locked.' />
        <canvas ref={ghostRef} className='ghost' hidden={view !== undefined} aria-hidden='true' />
        <div ref={boxRef} className='box' hidden />
        {view && <view.Shown editor={editor} checker={checker} start={view.start} controls={view3d} ride={ride} showPlace={showPlace} fail={close3d} />}
        <Panel editor={editor}>
          <Files editor={editor} find={find} show={checker.show} saved={saved} off={storage.off} notice={storage.notice} />
        </Panel>
        <nav aria-label='Zoom' onMouseDown={keepFocus}>
          <button type='button' aria-label='Zoom in' onClick={() => shown()?.zoom(1.5)}>+</button>
          <button type='button' aria-label='Zoom out' onClick={() => shown()?.zoom(1 / 1.5)}>−</button>
          <button type='button' onClick={() => shown()?.fit()}>Fit to garage</button>
          {/* One button for both, so it keeps the focus. A double click switches only once */}
          <button type='button' className='switch' onClick={(event) => { if (event.detail <= 1) view ? close3d() : void open3d() }}>{view ? '2D' : '3D'}</button>
        </nav>
        <p role='status' className='note'>{note}</p>
        <Problems
          problems={problems}
          pick={(id) => {
            // The click gives Select, also over the Screenshot tab
            setTray((open) => ({ ...open, screenshot: false }))
            shown()?.goTo(id)
          }}
        />
        <div className='scale' hidden={view !== undefined}>
          <span ref={lengthRef} />
          <div ref={barRef} />
        </div>
        <div className='position' ref={positionRef} />
      </div>
      <SelectionBar editor={editor} copy={() => editor.copy(checker.getSnapshot().bridges)} />
      <Tray editor={editor} tray={tray} setTray={setTray}>
        {!view && <PictureFields editor={editor} picture={picture} load={(file) => flat.current?.load(file)} />}
      </Tray>
    </main>
  )
}
