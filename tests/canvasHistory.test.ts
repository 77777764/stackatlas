import test from 'node:test'
import assert from 'node:assert/strict'
import { advanceCanvasJournal, canvasHistoryShortcut, emptyCanvasJournal, equalResourceSnapshots, nextCanvasChange, recordCanvasChange, type CanvasChange } from '../src/canvasHistory'
import { makeResource } from '../src/model'
import { HISTORY_LIMIT } from '../src/history'

const resource = makeResource('project', '2026-01-01')
const empty = { currency: 'USD' as const, resources: [] }
const added = { currency: 'USD' as const, resources: [resource] }
const create: CanvasChange = { kind: 'resources', before: empty, after: added }
const move: CanvasChange = { kind: 'layout', before: new Map(), after: new Map([['node', { x: 4, y: 5 }]]) }
const edit: CanvasChange = { kind: 'resources', before: added, after: { ...added, resources: [{ ...resource, name: 'changed' }] } }
const start = emptyCanvasJournal

test('resource edits and layout moves share one chronological undo and redo history', () => {
  let h = [create, move, edit].reduce(recordCanvasChange, start())
  for (const change of [edit, move, create]) {
    assert.equal(nextCanvasChange(h, 'undo'), change)
    h = advanceCanvasJournal(h, 'undo')
  }
  assert.equal(nextCanvasChange(h, 'undo'), undefined)
  for (const change of [create, move, edit]) {
    assert.equal(nextCanvasChange(h, 'redo'), change)
    h = advanceCanvasJournal(h, 'redo')
  }
  assert.equal(nextCanvasChange(h, 'redo'), undefined)
})

test('a new edit drops the redo branch; equal snapshots do not', () => {
  const h = advanceCanvasJournal(recordCanvasChange(recordCanvasChange(start(), create), move), 'undo')
  const noOp = { kind: 'resources' as const, before: added, after: structuredClone(added) }
  assert.equal(recordCanvasChange(h, noOp), h)
  assert.equal(nextCanvasChange(h, 'redo'), move)
  const changed = recordCanvasChange(h, edit)
  assert.equal(nextCanvasChange(changed, 'redo'), undefined)
  assert.equal(nextCanvasChange(changed, 'undo'), edit)
})

test('history retains only the most recent 50 committed changes', () => {
  let h = start()
  for (let i = 1; i <= 60; i++) {
    h = recordCanvasChange(h, { kind: 'layout', before: new Map(), after: new Map([['a', { x: i, y: 0 }]]) })
  }
  assert.equal(h.past.length, HISTORY_LIMIT)
  assert.deepEqual(h.past[0], { kind: 'layout', before: new Map(), after: new Map([['a', { x: 11, y: 0 }]]) })
  for (let i = 0; i < 50; i++) h = advanceCanvasJournal(h, 'undo')
  assert.equal(h.future.length, 50)
  assert.equal(nextCanvasChange(h, 'undo'), undefined)
})

test('snapshot equality detects concurrent changes and currency changes', () => {
  assert.equal(equalResourceSnapshots(added, structuredClone(added)), true)
  assert.equal(equalResourceSnapshots(added, empty), false)
  assert.equal(equalResourceSnapshots(added, { ...added, currency: 'EUR' }), false)
  assert.equal(equalResourceSnapshots(added, { ...added, resources: [{ ...resource, name: 'other tab' }] }), false)
})

test('history shortcuts respect modifiers and do not capture composing/repeated/handled events', () => {
  const base = { key: 'z', ctrlKey: false, metaKey: false, shiftKey: false, altKey: false, repeat: false, isComposing: false, defaultPrevented: false }
  assert.equal(canvasHistoryShortcut({ ...base, ctrlKey: true }), 'undo')
  assert.equal(canvasHistoryShortcut({ ...base, metaKey: true, key: 'Z', shiftKey: true }), 'redo')
  assert.equal(canvasHistoryShortcut({ ...base, ctrlKey: true, key: 'y' }), 'redo')
  assert.equal(canvasHistoryShortcut({ ...base, ctrlKey: true, shiftKey: true, key: 'y' }), undefined)
  assert.equal(canvasHistoryShortcut(base), undefined)
  for (const flag of ['altKey', 'repeat', 'isComposing', 'defaultPrevented'] as const) {
    assert.equal(canvasHistoryShortcut({ ...base, ctrlKey: true, [flag]: true }), undefined)
  }
})
