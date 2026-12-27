import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { exportSchema, makeResource, pruneEdgeLabels, type Project, type Resource } from '../src/model'
import { copyProjectStack } from '../src/projectCopy'
import { backupPayload } from '../src/files'
import { decodeSnapshot, encodeSnapshot } from '../src/snapshot'

const today = '2026-01-01'
const database = { ...makeResource('database', today), id: 'db', name: 'Database' } as Resource
const project = { ...makeResource('project', today), id: 'app', name: 'App', databaseIds: ['db'] } as Project
const labeled = { ...project, edgeLabels: [{ targetId: 'db', label: 'SQL' }] }

test('edge labels survive backup serialization and old workspaces omit the field', () => {
  const old = exportSchema.parse(backupPayload([project, database], 'USD'))
  assert.ok(!('edgeLabels' in old.resources[0]))
  const imported = exportSchema.parse(JSON.parse(JSON.stringify(backupPayload([labeled, database], 'USD'))))
  assert.deepEqual(imported.resources[0].edgeLabels, labeled.edgeLabels)
})

test('shareable snapshots preserve optional edge labels', async () => {
  const snapshot = await decodeSnapshot(await encodeSnapshot([labeled, database], 'USD'))
  assert.deepEqual(snapshot.resources[0].edgeLabels, labeled.edgeLabels)
})

test('labels may only reference existing outgoing links and cannot repeat a target', () => {
  const backup = (edgeLabels: Project['edgeLabels']) => backupPayload([{ ...project, edgeLabels }, database], 'USD')
  assert.equal(exportSchema.safeParse(backup([{ targetId: 'missing', label: 'SQL' }])).success, false)
  assert.equal(exportSchema.safeParse(backup([{ targetId: 'db', label: 'SQL' }, { targetId: 'db', label: 'HTTP' }])).success, false)
  assert.equal(exportSchema.safeParse(backup([{ targetId: 'db', label: 'x'.repeat(41) }])).success, false)
  assert.equal(exportSchema.safeParse(backup([{ targetId: 'db', label: 'SQL\nREST' }])).success, false)
})

test('unlinking clears the matching label and omits the unused optional field', () => {
  const unlinked = pruneEdgeLabels({ ...labeled, databaseIds: [] })
  assert.ok(!('edgeLabels' in unlinked))
})

test('duplicating a project remaps its connection label to the copied target', () => {
  const copy = copyProjectStack(labeled, [labeled, database], ' Copy')
  const target = copy.resources.find(({ kind }) => kind === 'database')
  assert.ok(target)
  assert.deepEqual(copy.project.edgeLabels, [{ targetId: target.id, label: 'SQL' }])
  assert.doesNotThrow(() => exportSchema.parse(backupPayload(copy.resources, 'USD')))
})

test('workspace action validates labeled backups as well as old backups', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'stackatlas-edge-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  const path = join(directory, 'workspace.json')
  const run = async (value: Project) => {
    await writeFile(path, JSON.stringify(backupPayload([value, database], 'USD')))
    return spawnSync(process.execPath, ['bin/action.js', '--', path], { encoding: 'utf8' })
  }
  assert.equal((await run(project)).status, 0)
  const valid = await run(labeled)
  assert.equal(valid.status, 0, valid.stderr)
  assert.notEqual((await run({ ...labeled, edgeLabels: [{ targetId: 'missing', label: 'SQL' }] })).status, 0)
})
