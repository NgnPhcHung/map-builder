// The screenshot and its place: not part of the map, so no undo, no autosave of the map and no map check.
import type { Box, Point } from './curve.ts'
import { FIRST_RATIO, MAX_PICTURE_BYTES, MAX_PIXELS, MAX_RATIO, MAX_SCALE, MAX_SIDE, MIN_PIXELS, MIN_SCALE, TYPES, clampScale, fitPlace, isRatio, moveTo, onPicture, ratioOf, scaleTo, toPicture, turnTo } from './picture.ts'
import type { Kept, Place, Size } from './picture.ts'

type Image = Size & { close: () => void }
/** No record: remove. A blob only when the picture is new. */
export type SavePicture = (kept?: Kept, blob?: Blob) => Promise<void>
/** Moves the found roads with the picture. A text is why it cannot, and then the picture must stay. */
export type Follow = (found: readonly string[], size: Size, from: Place, to: Place) => string | undefined
export type Loaded<T = ImageBitmap> = Kept & { readonly image: T }
export type PictureState<T> = {
  readonly loaded?: Loaded<T>
  readonly points: readonly Point[] // of the scale, in picture pixels
  readonly message: string
}
export type Picture = ReturnType<typeof createPicture<ImageBitmap>>

const reasonOf = (reason: unknown) => (reason instanceof Error ? reason.message : String(reason))

export function createPicture<T extends Image>(decode: (blob: Blob) => Promise<T>, save?: SavePicture, follow?: Follow) {
  let state: PictureState<T> = { points: [], message: '' }
  let latest = 0 // a slow decode must not replace a newer picture
  let dragged: Place | undefined // where the drag that runs has started
  let ratio = FIRST_RATIO // of the next new picture
  const listeners = new Set<() => void>()
  const set = (patch: Partial<PictureState<T>>) => {
    state = { ...state, ...patch }
    for (const listener of listeners) listener()
  }
  const keep = (blob?: Blob) => {
    const { loaded } = state
    const kept = loaded && { place: loaded.place, first: loaded.first, opacity: loaded.opacity, shown: loaded.shown, found: loaded.found, ratio: loaded.ratio }
    save?.(kept, blob).catch((reason: unknown) => set({ message: `The screenshot is not stored in the browser: ${reasonOf(reason)}` }))
  }
  /** True: the found roads are where `to` puts them, so the picture may be there. */
  const follows = (from: Place, to: Place) => {
    const { loaded } = state
    // For the same place nothing is asked: the roads would get an undo step that does nothing
    if (!loaded || (from.x === to.x && from.z === to.z && from.scale === to.scale && from.turn === to.turn)) return true
    const why = follow?.(loaded.found ?? [], loaded.image, from, to)
    if (why !== undefined) set({ message: why })
    return why === undefined
  }
  /** False: nothing changed. */
  const change = (patch: Partial<Kept>) => {
    if (!state.loaded) return false
    // In a drag the roads follow once, at its end
    if (patch.place && !dragged && !follows(state.loaded.place, patch.place)) return false
    set({ loaded: { ...state.loaded, ...patch } })
    if (!dragged) keep()
    return true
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

    /** A wrong file changes nothing but the message. True: this file is now the picture. */
    load: async (file: Blob, view: Box): Promise<boolean> => {
      const refuse = (why: string) => {
        set({ message: `Not loaded: ${why}.` })
        return false
      }
      if (!TYPES.includes(file.type)) return refuse('only PNG, JPEG or WebP pictures')
      if (file.size > MAX_PICTURE_BYTES) return refuse(`the file is larger than ${MAX_PICTURE_BYTES / 1_000_000} MB`)
      const mine = ++latest
      let image: T
      try {
        image = await decode(file)
      } catch {
        return refuse('the picture could not be read')
      }
      if (mine !== latest) {
        image.close()
        return false
      }
      const { width, height } = image
      if (width > MAX_SIDE || height > MAX_SIDE || width * height > MAX_PIXELS) {
        image.close()
        return refuse(`the picture is larger than ${MAX_SIDE} px on a side or ${MAX_PIXELS / 1_000_000} million pixels`)
      }
      const place = fitPlace(image, view, ratio)
      show(image, { place, first: place, opacity: 0.6, shown: true, ratio })
      keep(file)
      return true
    },
    /** The picture from the last visit. */
    restore: async (blob: Blob, kept: Kept) => {
      const mine = ++latest
      try {
        const image = await decode(blob)
        if (mine !== latest) return image.close()
        ratio = kept.ratio ?? ratio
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
    setShown: (shown: boolean) => void change({ shown }),
    move: (x: number, z: number) => {
      if (state.loaded) change({ place: moveTo(state.loaded.place, x, z) })
    },
    turn: (turn: number) => {
      if (state.loaded) change({ place: turnTo(state.loaded.place, turn) })
    },
    reset: () => {
      if (state.loaded) change({ place: state.loaded.first })
    },
    /** The moves of one drag are stored once, at its end, and the roads follow then. True: this call started the drag. */
    startDrag: () => {
      // A second start must not move where the drag has started
      if (dragged || !state.loaded) return false
      dragged = state.loaded.place
      return true
    },
    endDrag: () => {
      if (!dragged) return
      const from = dragged
      dragged = undefined
      const { loaded } = state
      if (loaded && !follows(from, loaded.place)) set({ loaded: { ...loaded, place: from } })
      keep()
    },

    /** The ids of the roads found in this picture. They lie on it where it is now. */
    setFound: (found: readonly string[]) => {
      // So in a drag they follow from here, not from its start
      if (dragged) dragged = state.loaded?.place
      change({ found })
    },
    say: (message: string) => set({ message }),
    /** The picture and its roads change size together, round the middle of the picture. */
    setRatio: (next: number) => {
      const { loaded } = state
      if (!loaded) return
      if (!isRatio(next)) return set({ message: `Map size must be from 1 to ${MAX_RATIO}` })
      const by = ratioOf(loaded) / next
      const scale = loaded.place.scale * by
      if (!(scale >= MIN_SCALE && scale <= MAX_SCALE)) return set({ message: 'This map size makes the picture too small or too large' })
      const first = { ...loaded.first, scale: clampScale(loaded.first.scale * by) }
      if (!change({ place: { ...loaded.place, scale }, first, ratio: next })) return
      ratio = next
      set({ message: '' })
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
      const by = ratioOf(loaded)
      const onMap = metres / by
      const next: Place | string = scaleTo(loaded.place, loaded.image, points[0], points[1], onMap)
      if (typeof next === 'string') return set({ message: next })
      if (!change({ place: next })) return
      set({ points: [], message: by === 1 ? `Scale set: the two points are ${metres} m apart.` : `Scale set: ${metres} m in real life are ${Math.round(onMap * 100) / 100} m on the map.` })
    },
  }
}

/** One hold of the arrow keys is one drag, so that the roads get one undo step and not one for each repeat. */
export function createKeyDrag(picture: Pick<Picture, 'getSnapshot' | 'startDrag' | 'move' | 'endDrag'>) {
  const held = new Set<string>()
  let mine = false // the keys have started the drag: a drag of the mouse is not theirs to end
  const end = () => {
    held.clear()
    if (mine) picture.endDrag()
    mine = false
  }
  return {
    press: (key: string, dx: number, dz: number) => {
      const { loaded } = picture.getSnapshot()
      if (!loaded?.shown) return
      if (picture.startDrag()) mine = true
      held.add(key)
      picture.move(loaded.place.x + dx, loaded.place.z + dz)
    },
    release: (key: string) => {
      if (held.delete(key) && !held.size) end()
    },
    end,
  }
}
