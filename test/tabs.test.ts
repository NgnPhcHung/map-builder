import assert from 'node:assert/strict'
import test from 'node:test'
import type { Tool } from '../src/editor.ts'
import { TABS, openTab, sizeText, tabOf, toolOfTab } from '../src/tabs.ts'

test('each tool has its tab', () => {
  const tools: Tool[] = ['select', 'asphalt', 'dirt', 'sand', 'wet', 'object', 'brush', 'wall', 'grass', 'land', 'hole', 'gate', 'garage', 'scale', 'picture']
  assert.deepEqual(tools.map(tabOf), ['select', 'roads', 'roads', 'roads', 'roads', 'nature', 'nature', 'walls', 'grass', 'land', 'holes', 'holes', 'holes', 'screenshot', 'screenshot'])
})

test('the screenshot tab stays open with Select, and another tool takes its tab', () => {
  assert.equal(openTab('select', true), 'screenshot')
  assert.equal(openTab('select', false), 'select')
  assert.equal(openTab('scale', false), 'screenshot')
  assert.equal(openTab('asphalt', true), 'roads')
})

test('a tab gives its last tool, at first its first one, and the screenshot always Select', () => {
  assert.deepEqual(TABS.map(([tab]) => toolOfTab(tab, {})), ['select', 'asphalt', 'object', 'wall', 'grass', 'land', 'hole', 'select'])
  assert.equal(toolOfTab('roads', { roads: 'wet' }), 'wet')
  assert.equal(toolOfTab('nature', { nature: 'brush' }), 'brush')
  assert.equal(toolOfTab('holes', { holes: 'gate' }), 'gate')
  assert.equal(toolOfTab('screenshot', { screenshot: 'scale' }), 'select')
})

test('a size has one digit after the point below 10 m', () => {
  assert.equal(sizeText(0.8), '0.8 m')
  assert.equal(sizeText(4), '4.0 m')
  assert.equal(sizeText(6.24), '6.2 m')
  assert.equal(sizeText(12.6), '13 m')
})
