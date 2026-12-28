// Timing only, no browser: when to run something after the map changed.
import type { Editor } from './editor.ts'

/** Runs `run` `delay` ms after the last change of the map, and never while `busy`. */
export function afterChange(editor: Editor, delay: number, busy: () => boolean, run: () => void, changed: () => void = () => {}) {
  let seen = editor.getSnapshot().map
  let timer: ReturnType<typeof setTimeout> | undefined
  let pending = false
  const now = () => {
    clearTimeout(timer)
    pending = false
    run()
  }
  const wait = () => {
    pending = true
    clearTimeout(timer)
    timer = setTimeout(() => (busy() ? wait() : now()), delay)
  }
  const unsubscribe = editor.subscribe(() => {
    const { map } = editor.getSnapshot()
    if (map === seen) return
    seen = map
    changed()
    wait()
  })
  return {
    /** Runs a waiting call at once. */
    flush: () => {
      if (pending && !busy()) now()
    },
    retry: () => void (pending = true),
    stop: () => {
      clearTimeout(timer)
      unsubscribe()
    },
  }
}

export const SAVE_DELAY = 1000

export function createAutosave(editor: Editor, save: (text: string) => Promise<void>, report: (state: string) => void) {
  let latest = 0
  const timing = afterChange(
    editor,
    SAVE_DELAY,
    editor.isDragging,
    () => {
      const mine = latest
      save(JSON.stringify(editor.getSnapshot().map)).then(
        () => {
          if (mine === latest) report('Saved')
        },
        (reason: unknown) => {
          if (mine !== latest) return
          timing.retry() // hiding the page tries again
          report(`Not saved: ${reason instanceof Error ? reason.message : String(reason)}`)
        },
      )
    },
    () => {
      latest++
      report('Saving…')
    },
  )
  return timing
}
