import { useSyncExternalStore } from 'react'
import type { MouseEvent, ReactNode } from 'react'
import type { Editor } from './editor.ts'

/** A mouse click must not leave focus on a button; a typed width is saved first. */
export function keepFocus(event: MouseEvent) {
  // A checkbox still toggles without focus, so the keys keep working
  if ((event.target instanceof HTMLInputElement && event.target.type !== 'checkbox') || event.target instanceof HTMLSelectElement || event.target instanceof HTMLOptionElement) return
  event.preventDefault()
  // A button that got focus by keyboard too, else Space would press it and not move the map
  if (document.activeElement instanceof HTMLInputElement || document.activeElement instanceof HTMLButtonElement) document.activeElement.blur()
}

export const holeLabel = (name: string) => (name === 'Road_Pothole' ? 'Pothole' : 'Giant pothole')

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

export function Panel({ editor, children }: { editor: Editor; children?: ReactNode }) {
  const { notice } = useSyncExternalStore(editor.subscribe, editor.getSnapshot)
  return (
    <section className='panel' aria-label='Editor' onMouseDown={keepFocus}>
      {children}
      <p role='status'>{notice}</p>
    </section>
  )
}
