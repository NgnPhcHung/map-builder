import assert from 'node:assert/strict'
import { test } from 'node:test'
import { SAVE_DELAY, createAutosave } from '../src/autosave.ts'
import { createEditor } from '../src/editor.ts'

const settle = () => new Promise((resolve) => setImmediate(resolve))

test('saves after the last change, never in a drag, at once on flush', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const editor = createEditor()
  const saved: string[] = []
  const states: string[] = []
  const autosave = createAutosave(editor, async (text) => void saved.push(text), (state) => states.push(state))

  autosave.flush()
  editor.setTool('object')
  editor.press([50, -50], 1, 1000)
  t.mock.timers.tick(SAVE_DELAY - 1)
  editor.press([60, -50], 1, 2000)
  t.mock.timers.tick(SAVE_DELAY - 1)
  assert.equal(saved.length, 0)
  t.mock.timers.tick(1)
  await settle()
  assert.equal(saved.length, 1)
  assert.equal(states.at(-1), 'Saved')

  editor.setTool('select')
  editor.press([60, -50], 1, 3000)
  editor.dragTo([70, -50])
  autosave.flush()
  t.mock.timers.tick(SAVE_DELAY * 3)
  assert.equal(saved.length, 1)
  editor.endDrag()
  autosave.flush()
  assert.equal(saved.length, 2)
  assert.deepEqual(JSON.parse(saved[1]), editor.getSnapshot().map)
})

test('a failed save gives the reason and is tried again on flush', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const editor = createEditor()
  const states: string[] = []
  let calls = 0
  const autosave = createAutosave(editor, async () => {
    calls++
    throw new Error('disk full')
  }, (state) => states.push(state))
  editor.newMap()
  t.mock.timers.tick(SAVE_DELAY)
  await settle()
  assert.equal(states.at(-1), 'Not saved: disk full')
  autosave.flush()
  assert.equal(calls, 2)
})
