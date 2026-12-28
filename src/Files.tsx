import { useState } from 'react'
import type { FindBridges } from './bridge-finder.ts'
import type { Editor } from './editor.ts'
import { exportMap, fileName, openFile } from './files.ts'
import type { Problem } from './map-file.ts'

function download(text: string, name: string) {
  const link = document.createElement('a')
  link.href = URL.createObjectURL(new Blob([text], { type: 'application/json' }))
  link.download = name
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 1000)
}

export function Files({ editor, find, show, saved, off, notice }: { editor: Editor; find: FindBridges; show: (problems: Problem[]) => void; saved: string; off?: string; notice?: string }) {
  const [message, setMessage] = useState('')
  const [saving, setSaving] = useState(false)

  const save = async () => {
    if (saving) return
    // A road still being drawn goes into the file
    editor.finish()
    // The file is the map of the click, whatever happens while the bridges are calculated
    const { map } = editor.getSnapshot()
    setMessage('')
    setSaving(true)
    try {
      const { bridges } = await find(map.roads)
      const { text, problems } = exportMap(map, bridges)
      // The list is about the map on the screen
      if (editor.getSnapshot().map === map) show(problems)
      if (text) return download(text, fileName(new Date()))
      const errors = problems.filter(({ level }) => level === 'error').length
      setMessage(`Not saved: ${errors} ${errors === 1 ? 'error' : 'errors'} in the map. See the list of problems.`)
    } catch (reason) {
      setMessage(`Not saved: ${reason instanceof Error ? reason.message : String(reason)}`)
    } finally {
      setSaving(false)
    }
  }
  const open = async (input: HTMLInputElement) => {
    const file = input.files?.[0]
    // So the same file can be picked again, and the keys work again
    input.value = ''
    input.blur()
    if (!file) return
    try {
      const { message = '', problems } = await openFile(editor, file)
      if (problems) show(problems)
      setMessage(message)
    } catch {
      setMessage('Not opened: the file could not be read.')
    }
  }

  // Only trouble is read out, not every autosave
  const trouble = [off, notice, saved.startsWith('Not saved') ? saved : ''].filter(Boolean).join(' ')
  return (
    <>
      <div role='group' aria-label='Map file'>
        <button type='button' onClick={() => { editor.newMap(); setMessage('') }}>New map</button>
        <button type='button' onClick={() => void save()}>Save map</button>
        <label>
          Open map <input type='file' accept='.json,application/json' onChange={(event) => void open(event.currentTarget)} />
        </label>
      </div>
      {!off && <p>{saved}</p>}
      <p role='status'>{trouble}</p>
      <p role='status'>{saving ? 'Saving the map file…' : message}</p>
    </>
  )
}
