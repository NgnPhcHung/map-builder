// The map, seen from straight above. Only an import() loads it, so Three.js is not in the first page.
import { useEffect, useEffectEvent, useRef, useState } from 'react'
import type { RefObject } from 'react'
import { WebGLRenderer } from 'three'
import type { Bridge } from './bridges.ts'
import { gridStep } from './camera.ts'
import type { Point, RoadPoint } from './curve.ts'
import { isPaintTool, isPlaceTool, mapWithDraft } from './editor.ts'
import type { Editor } from './editor.ts'
import { groundOf } from './ground.ts'
import type { Ground } from './ground.ts'
import type { MapFile } from './map-file.ts'
import { createMarks } from './marks.ts'
import type { Marks } from './marks.ts'
import { loadModels } from './models.ts'
import type { ModelFile } from './models.ts'
import { seenAt } from './pick.ts'
import type { Picture } from './picture-store.ts'
import { boxOf } from './problems.ts'
import type { createChecker } from './problems.ts'
import { buildScene } from './scene.ts'
import type { MapScene } from './scene.ts'
import { createTools } from './tools3d.ts'
import { createTopView } from './top-view.ts'
import { middleOfBox, startOf } from './view.ts'
import type { Middle, ViewControls } from './view.ts'

const NO_WEBGL = 'The map cannot be shown: WebGL is not available here'
const LOST = 'The map stopped: the browser took WebGL away'
const SHARPEST = 1.5 // canvas pixels for a CSS pixel
const BAR = 80 // pixels that the scale bar is at least long

const read = async (file: ModelFile): Promise<ArrayBuffer> => {
  const response = await fetch(`models/${file}`)
  if (!response.ok) throw new Error(`HTTP ${response.status} for ${file}`)
  return response.arrayBuffer()
}

// -- View --

type Props = {
  editor: Editor
  checker: ReturnType<typeof createChecker>
  picture: Picture
  start: Middle
  controls: RefObject<ViewControls | null> // set while the view is open
  showPlace: (place: Point | undefined) => void // the position text
  fail: (reason: string) => void // the map cannot be shown
}

export function View3d({ editor, checker, picture, start, controls, showPlace, fail }: Props) {
  const rootRef = useRef<HTMLDivElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const boxRef = useRef<HTMLDivElement>(null)
  const scaleRef = useRef<HTMLDivElement>(null)
  const lengthRef = useRef<HTMLSpanElement>(null)
  const heightRef = useRef<HTMLSpanElement>(null)
  const [ready, setReady] = useState(false)
  // Not dependencies of the effects: a new function must not build the view again
  const leave = useEffectEvent(fail)
  const tellPlace = useEffectEvent(showPlace)

  // The scene and the camera live here, not in React state: a move renders nothing again.
  useEffect(() => {
    const root = rootRef.current, canvas = canvasRef.current, box = boxRef.current
    const scale = scaleRef.current, length = lengthRef.current, height = heightRef.current
    if (!root || !canvas || !box || !scale || !length || !height) return
    let renderer: WebGLRenderer
    try {
      renderer = new WebGLRenderer({ canvas, antialias: true })
    } catch (reason) {
      console.warn(reason)
      leave(NO_WEBGL)
      return
    }
    const top = createTopView(canvas, start)
    let mapScene: MapScene | undefined
    // What the scene shows; `hand`: a road drawn by hand now. The marks need the same ground, and another one would be calculated anew each time
    let drawn: { map: MapFile; hand?: readonly RoadPoint[]; bridges: readonly Bridge[]; ground: Ground } | undefined
    let marks: Marks | undefined
    let tools: ReturnType<typeof createTools> | undefined
    let mouse: Point | undefined // the place of the mouse on the ground
    let frame = 0
    let closed = false

    const render = () => {
      // No height: there is no picture, and the dots and the scale bar would search for their length for ever
      if (!mapScene || !canvas.clientHeight) return
      const pixels = canvas.clientHeight / top.middle().metres // for a metre
      marks?.fit(top.camera, canvas.clientHeight)
      mapScene.fit(pixels)
      // In each picture: the camera and the map can change under a mouse that stands still
      mapScene.ghost(tools?.atMouse())
      renderer.render(mapScene.scene, top.camera)
      showScale(pixels)
    }
    const showScale = (pixels: number) => {
      const metres = gridStep(pixels, BAR)
      scale.style.width = `${metres * pixels}px`
      length.textContent = `${metres} m`
    }
    /** The height of the land at the mouse, from the ground that is shown. */
    const showHeight = () => {
      const text = mouse && drawn ? `${Math.round(drawn.ground.landAt(mouse[0], mouse[1]) * 10) / 10} m` : ''
      if (height.textContent !== text) height.textContent = text
    }
    const repaint = () => {
      frame ||= requestAnimationFrame(paint)
    }
    /** The scene gets the newest map: for a picture, and before a look at what is under the mouse. */
    const newest = () => {
      const state = editor.getSnapshot()
      const { bridges } = checker.getSnapshot()
      const hand = state.drawing ? state.draft : undefined
      if (mapScene && (state.map !== drawn?.map || hand !== drawn.hand || bridges !== drawn.bridges)) {
        // Only the scene has the road before the release: the saved map, undo and the check do not
        const map = hand ? mapWithDraft(state) : state.map
        mapScene.update(map, bridges)
        drawn = { map: state.map, hand, bridges, ground: groundOf(map) }
      }
    }
    const paint = () => {
      frame = 0
      newest()
      showHeight()
      if (marks) {
        const { errors, bridges } = checker.getSnapshot()
        marks.update(editor.getSnapshot(), errors, bridges, mouse, editor.isDragging(), tools?.isTurning(), picture.getSnapshot(), drawn?.ground)
      }
      render()
    }
    const resize = () => {
      const { clientWidth, clientHeight } = canvas
      if (!clientWidth || !clientHeight) return
      renderer.setPixelRatio(Math.min(window.devicePixelRatio, SHARPEST))
      renderer.setSize(clientWidth, clientHeight, false)
      top.resize(clientWidth / clientHeight)
      // Now, not in the next frame: a new canvas size is empty
      render()
    }

    // -- What the page asks of this view --

    controls.current = {
      zoom: (factor) => void top.orbit.dollyOut(factor),
      fit: () => top.show(startOf(editor.getSnapshot().map.garage)),
      goTo(id) {
        const box = boxOf(editor.getSnapshot().map, id)
        // Before the box: a road without points has none, and must still be selected to delete it
        editor.select(id)
        // Closer for a small thing, further out for a long road
        if (box) top.show(middleOfBox(box, canvas.clientWidth, canvas.clientHeight, 100, Math.max(canvas.clientHeight / top.middle().metres, 8)))
      },
      show: top.show,
      middle: top.middle,
      isPressed: () => tools?.isPressed() ?? false,
      space: (down) => tools?.space(down),
      dropBox: () => tools?.dropBox(),
    }
    const listeners = new AbortController()
    const { signal } = listeners
    canvas.addEventListener('webglcontextlost', () => leave(LOST), { signal })
    // The browser would open a dropped file and leave the editor
    for (const type of ['dragover', 'drop'] as const) {
      root.addEventListener(type, (event) => {
        if (event.dataTransfer?.types.includes('Files')) event.preventDefault()
      }, { signal })
    }

    const observer = new ResizeObserver(resize)
    observer.observe(canvas)
    top.orbit.addEventListener('change', repaint)
    const unsubscribe = editor.subscribe(repaint)
    const unsubscribeChecker = checker.subscribe(repaint)
    const showPicture = () => mapScene?.picture(picture.getSnapshot().loaded)
    // At once, not with the next frame: the store has closed the image that was shown, and `resize` draws too
    const unsubscribePicture = picture.subscribe(() => {
      showPicture()
      repaint()
    })

    const load = async () => {
      const models = await loadModels(read)
      // Closed while it loaded: nothing is on the graphics card yet, so there is nothing to free
      if (closed) return
      const { map } = editor.getSnapshot()
      const { bridges } = checker.getSnapshot()
      mapScene = buildScene(map, bridges, models)
      drawn = { map, bridges, ground: groundOf(map) }
      showPicture() // one that was loaded before
      marks = createMarks()
      mapScene.scene.add(marks.root)
      tools = createTools({
        canvas,
        box,
        camera: top.camera,
        orbit: top.orbit,
        editor,
        picture,
        marks,
        seen: (ray) => {
          newest()
          return mapScene && seenAt(mapScene, ray)
        },
        bridges: () => checker.getSnapshot().bridges,
        moved: (place) => {
          mouse = place
          tellPlace(place)
          showHeight()
          const { tool, draft } = editor.getSnapshot()
          // Only these go with the mouse
          if (isPaintTool(tool) || isPlaceTool(tool) || draft.length) repaint()
        },
      })
      tellPlace(undefined)
      setReady(true)
      repaint()
    }
    load().catch((reason: unknown) => {
      if (closed) return
      console.warn(reason)
      leave(`The map could not be loaded: ${reason instanceof Error ? reason.message : String(reason)}`)
    })

    return () => {
      closed = true
      controls.current = null
      cancelAnimationFrame(frame)
      unsubscribe()
      unsubscribeChecker()
      unsubscribePicture()
      observer.disconnect()
      listeners.abort()
      tools?.dispose()
      top.dispose()
      // Before the scene, which would free all that is in it
      marks?.dispose()
      mapScene?.dispose()
      renderer.dispose()
      // Frees the card now, not only when the canvas is collected. A lost context holds nothing, and asking it warns
      if (!renderer.getContext().isContextLost()) renderer.forceContextLoss()
    }
  }, [editor, checker, picture, start, controls])

  return (
    <div ref={rootRef} className='view3d'>
      <canvas ref={canvasRef} aria-label='The map' />
      <div ref={boxRef} className='box' hidden />
      {!ready && <p role='status' className='loading'>Loading the map…</p>}
      <div className='scale' hidden={!ready}>
        <span ref={lengthRef} />
        <div ref={scaleRef} />
        {/* No live region: a screen reader must not speak at each move */}
        <span ref={heightRef} className='height' />
      </div>
    </div>
  )
}
