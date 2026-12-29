// The screenshot and its place: not part of the map, so no undo, no autosave of the map and no map check.
import type { Box, Point } from './curve.ts'
import { MAX_PICTURE_BYTES, MAX_PIXELS, MAX_SIDE, MIN_PIXELS, TYPES, fitPlace, moveTo, onPicture, scaleTo, toPicture, turnTo } from './picture.ts'
import type { Kept, Place, Size } from './picture.ts'

type Image = Size & { close: () => void }
/** No record: remove. A blob only when the picture is new. */
export type SavePicture = (kept?: Kept, blob?: Blob) => Promise<void>
export type Loaded<T = ImageBitmap> = Kept & { readonly image: T }
export type PictureState<T> = {
  readonly loaded?: Loaded<T>
  readonly points: readonly Point[] // of the scale, in picture pixels
  readonly message: string
}
export type Picture = ReturnType<typeof createPicture<ImageBitmap>>

const reasonOf = (reason: unknown) => (reason instanceof Error ? reason.message : String(reason))

export function createPicture<T extends Image>(decode: (blob: Blob) => Promise<T>, save?: SavePicture) {
  let state: PictureState<T> = { points: [], message: '' }
  let latest = 0 // a slow decode must not replace a newer picture
  let dragging = false
  const listeners = new Set<() => void>()
  const set = (patch: Partial<PictureState<T>>) => {
    state = { ...state, ...patch }
    for (const listener of listeners) listener()
  }
  const keep = (blob?: Blob) => {
    const { loaded } = state
    const kept = loaded && { place: loaded.place, first: loaded.first, opacity: loaded.opacity, shown: loaded.shown }
    save?.(kept, blob).catch((reason: unknown) => set({ message: `The screenshot is not stored in the browser: ${reasonOf(reason)}` }))
  }
  const change = (patch: Partial<Kept>) => {
    if (!state.loaded) return
    set({ loaded: { ...state.loaded, ...patch } })
    if (!dragging) keep()
  }
  const show = (image: T, kept: Kept) => {
    state.loaded?.image.close()
    set({ loaded: { ...kept, image }, points: [], message: '' })
  }

  return {
    subscribe: (listener: () => void) => {
      listeners.add(listener)
      return () => void listeners.delete(listener)
    },
    getSnapshot: () => state,

    /** A wrong file changes nothing but the message. */
    load: async (file: Blob, view: Box) => {
      const refuse = (why: string) => set({ message: `Not loaded: ${why}.` })
      if (!TYPES.includes(file.type)) return refuse('only PNG, JPEG or WebP pictures')
      if (file.size > MAX_PICTURE_BYTES) return refuse(`the file is larger than ${MAX_PICTURE_BYTES / 1_000_000} MB`)
      const mine = ++latest
      let image: T
      try {
        image = await decode(file)
      } catch {
        return refuse('the picture could not be read')
      }
      if (mine !== latest) return image.close()
      const { width, height } = image
      if (width > MAX_SIDE || height > MAX_SIDE || width * height > MAX_PIXELS) {
        image.close()
        return refuse(`the picture is larger than ${MAX_SIDE} px on a side or ${MAX_PIXELS / 1_000_000} million pixels`)
      }
      const place = fitPlace(image, view)
      show(image, { place, first: place, opacity: 0.6, shown: true })
      keep(file)
    },
    /** The picture from the last visit. */
    restore: async (blob: Blob, kept: Kept) => {
      const mine = ++latest
      try {
        const image = await decode(blob)
        if (mine !== latest) return image.close()
        show(image, kept)
      } catch {
        set({ message: 'The stored screenshot could not be read.' })
      }
    },
    remove: () => {
      latest++
      state.loaded?.image.close()
      set({ loaded: undefined, points: [], message: '' })
      keep()
    },

    setOpacity: (opacity: number) => {
      if (opacity >= 0 && opacity <= 1) change({ opacity })
    },
    setShown: (shown: boolean) => change({ shown }),
    move: (x: number, z: number) => {
      if (state.loaded) change({ place: moveTo(state.loaded.place, x, z) })
    },
    turn: (turn: number) => {
      if (state.loaded) change({ place: turnTo(state.loaded.place, turn) })
    },
    reset: () => {
      if (state.loaded) change({ place: state.loaded.first })
    },
    /** The moves of one drag are stored once, at its end. */
    startDrag: () => {
      dragging = true
    },
    endDrag: () => {
      if (!dragging) return
      dragging = false
      keep()
    },

    /** One click of the scale tool, at a place in the world. A third click starts again. */
    addPoint: (at: Point) => {
      const { loaded, points } = state
      if (!loaded) return
      const point = toPicture(loaded.place, loaded.image, at)
      if (!onPicture(loaded.image, point)) return set({ message: 'Click on the picture' })
      if (points.length !== 1) return set({ points: [point], message: '' })
      if (Math.hypot(point[0] - points[0][0], point[1] - points[0][1]) < MIN_PIXELS) return set({ message: 'The two points are too close' })
      set({ points: [points[0], point], message: '' })
    },
    clearPoints: () => {
      if (state.points.length) set({ points: [], message: '' })
    },
    setDistance: (metres: number) => {
      const { loaded, points } = state
      if (!loaded || points.length !== 2) return
      const next: Place | string = scaleTo(loaded.place, loaded.image, points[0], points[1], metres)
      if (typeof next === 'string') return set({ message: next })
      set({ points: [], message: `Scale set: the two points are ${metres} m apart.` })
      change({ place: next })
    },
  }
}
