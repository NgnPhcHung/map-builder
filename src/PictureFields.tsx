import { useSyncExternalStore } from 'react'
import type { Editor, Tool } from './editor.ts'
import { DEGREES, NumberField } from './Panel.tsx'
import type { Picture } from './picture-store.ts'
import { MAX_RATIO, ratioOf } from './picture.ts'

const PICTURE_TOOLS: [Tool, string][] = [['scale', 'Set scale'], ['picture', 'Move picture']]

export function PictureFields({ editor, picture, load }: { editor: Editor; picture: Picture; load: (file: Blob) => void }) {
  const { loaded, points, message } = useSyncExternalStore(picture.subscribe, picture.getSnapshot)
  const { tool } = useSyncExternalStore(editor.subscribe, editor.getSnapshot)
  return (
    <>
      <fieldset>
        <legend>Screenshot</legend>
        <label>
          Load screenshot{' '}
          <input
            type='file'
            accept='image/png,image/jpeg,image/webp'
            onChange={(event) => {
              const input = event.currentTarget
              const file = input.files?.[0]
              input.value = ''
              input.blur()
              if (file) load(file)
            }}
          />
        </label>
        {loaded && (
          <>
            <button type='button' aria-pressed={loaded.shown} onClick={() => picture.setShown(!loaded.shown)}>Show picture</button>
            <label>
              Opacity{' '}
              <input type='range' min='0' max='1' step='0.05' value={loaded.opacity} onChange={(event) => picture.setOpacity(event.currentTarget.valueAsNumber)} onPointerUp={(event) => event.currentTarget.blur()} />
            </label>
            {PICTURE_TOOLS.map(([name, label]) => (
              <button
                key={name}
                type='button'
                aria-pressed={tool === name}
                onClick={() => {
                  picture.setShown(true)
                  editor.setTool(tool === name ? 'select' : name)
                }}
              >
                {label}
              </button>
            ))}
            <NumberField label='Map size 1 :' shown={ratioOf(loaded)} min={1} max={MAX_RATIO} commit={(ratio) => picture.setRatio(ratio)} />
            <NumberField label='Picture turn (degrees)' shown={loaded.place.turn * DEGREES} commit={(turn) => picture.turn(turn / DEGREES)} />
            <button type='button' onClick={picture.reset}>Reset place</button>
            <button
              type='button'
              onClick={() => {
                picture.remove()
                if (tool === 'scale' || tool === 'picture') editor.setTool('select')
              }}
            >
              Remove screenshot
            </button>
          </>
        )}
        {tool === 'scale' && points.length === 2 && (
          <form
            noValidate
            onSubmit={(event) => {
              event.preventDefault()
              const input = event.currentTarget.elements.namedItem('metres')
              if (input instanceof HTMLInputElement) picture.setDistance(input.valueAsNumber)
            }}
          >
            <label>
              Real distance (m){' '}
              <input name='metres' type='number' min='0' step='any' autoFocus onKeyDown={(event) => { if (event.key === 'Escape') picture.clearPoints() }} />
            </label>
            <button type='submit'>Set</button>
          </form>
        )}
      </fieldset>
      <p role='status'>{message}</p>
    </>
  )
}
