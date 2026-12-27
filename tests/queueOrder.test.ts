import test from 'node:test'
import assert from 'node:assert/strict'
import { makeResource, type Project, type Resource } from '../src/model'
import { moveQueueOrder, orderedQueueProjects, queueFilterMatches } from '../src/queueOrder'

const project = (id: string, status: Project['status'], updatedAt: string) =>
  ({ ...makeResource('project', '2026-12-27'), id, name: id, status, updatedAt } as Project)
const fixtures = [
  project('active-old', 'In progress', '2026-12-25T00:00:00.000Z'),
  project('active-new', 'In progress', '2026-12-27T00:00:00.000Z'),
  project('paused', 'Paused', '2026-12-26T00:00:00.000Z'),
  project('blocked', 'Critical', '2026-12-24T00:00:00.000Z'),
  project('ready', 'Synced', '2026-12-23T00:00:00.000Z'),
]
const ids = (resources: Resource[], order?: string[]) => orderedQueueProjects(resources, order).map(p => p.id)

test('old workspaces default to recent activity and saved order preserves all remaining projects', () => {
  assert.deepEqual(ids(fixtures), ['active-new', 'paused', 'active-old', 'blocked', 'ready'])
  assert.deepEqual(ids(fixtures, ['ready', 'active-old', 'deleted', 'active-old']), ['ready', 'active-old', 'active-new', 'paused', 'blocked'])
})

test('queue filters map Active, Paused and Blocked to distinct persisted project statuses', () => {
  assert.deepEqual(fixtures.filter(p => queueFilterMatches(p, 'Active')).map(p => p.id), ['active-old', 'active-new'])
  assert.deepEqual(fixtures.filter(p => queueFilterMatches(p, 'Paused')).map(p => p.id), ['paused'])
  assert.deepEqual(fixtures.filter(p => queueFilterMatches(p, 'Blocked')).map(p => p.id), ['blocked'])
  assert.equal(fixtures.filter(p => queueFilterMatches(p, 'All')).length, 5)
})

test('moving within the lane preserves other cards and does not modify resources or statuses', () => {
  const snapshot = JSON.stringify(fixtures)
  const moved = moveQueueOrder(fixtures, undefined, 'active-old', 'active-new')!
  assert.deepEqual(moved, ['active-old', 'active-new', 'paused', 'blocked', 'ready'])
  assert.deepEqual(moveQueueOrder(fixtures, moved, 'active-new', 'active-old'), ['active-new', 'active-old', 'paused', 'blocked', 'ready'])
  assert.deepEqual(moveQueueOrder(fixtures, moved, 'blocked', 'paused'), ['active-old', 'active-new', 'blocked', 'paused', 'ready'])
  assert.equal(JSON.stringify(fixtures), snapshot)
})

test('move rejects removed IDs, self drops and cross-lane changes; unrelated edits and new projects preserve manual priority', () => {
  assert.equal(moveQueueOrder(fixtures, undefined, 'active-old', 'paused'), null)
  assert.equal(moveQueueOrder(fixtures, undefined, 'missing', 'paused'), null)
  assert.equal(moveQueueOrder(fixtures, undefined, 'paused', 'paused'), null)
  const moved = moveQueueOrder(fixtures, undefined, 'active-old', 'active-new')!
  const newer = fixtures.map(p => p.id === 'active-new' ? { ...p, updatedAt: '2026-12-28T00:00:00.000Z' } : p)
  newer.push(project('new', 'In progress', '2026-12-29T00:00:00.000Z'))
  assert.deepEqual(ids(newer, moved).filter(id=>id.startsWith('active')||id==='new'), ['active-old','active-new','new'])
})
