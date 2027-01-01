import test from 'node:test'
import assert from 'node:assert/strict'
import { defaultCurrency, exportSchema, nodeStatusLabels, nodeStatuses, resourceSchema, type Resource } from '../src/model'
import { decryptWorkspace, encryptWorkspace, readBackupFile } from '../src/files'
import { compareWorkspaces } from '../src/workspaceDiff'
import { makeTopologySvg, type ExportNode } from '../src/topologyExport'
import { makeTopologyHtml } from '../src/topologyHtml'
import { makeTranslator } from '../src/i18n'

const palette = {
  canvas: '#181c27',
  surface: '#1e222d',
  border: '#454e63',
  text: '#f1f4fa',
  muted: '#a4afc3',
  kinds: {
    domain: { tone: '#68e0c8', edge: '#61a79d' },
    project: { tone: '#c0b4ff', edge: '#9a87c7' },
    database: { tone: '#9abfff', edge: '#719cda' },
    service: { tone: '#a7dfed', edge: '#64aeb8' },
    subscription: { tone: '#efc68e', edge: '#ae905d' },
  },
  nodeStatuses: {
    active: '#8ce4b3',
    planned: '#a5c0ff',
    warning: '#f3c985',
    deprecated: '#a4afc3',
  },
}

const sampleResources: Resource[] = [
  { id: 'dom-1', kind: 'domain', name: 'example.com', notes: '', expiresOn: '2027-01-01', autoRenew: true, annualCost: 15, projectId: 'proj-1', nodeStatus: 'active' },
  { id: 'proj-1', kind: 'project', name: 'Checkout', notes: '', status: 'In progress', stack: 'React', repository: '', nextSteps: 'Migrate worker', databaseIds: ['db-1'], serviceIds: ['svc-1'], subscriptionIds: [], nodeStatus: 'planned' },
  { id: 'db-1', kind: 'database', name: 'Primary DB', notes: '', engine: 'PostgreSQL', environment: 'Prod', status: 'Healthy', subscriptionIds: [], nodeStatus: 'warning' },
  { id: 'svc-1', kind: 'service', name: 'Legacy Worker', notes: '', serviceType: 'Worker', environment: 'Prod', status: 'Paused', subscriptionIds: [], nodeStatus: 'deprecated' },
  { id: 'sub-1', kind: 'subscription', name: 'Cloud Plan', notes: '', provider: 'Host', cycle: 'Monthly', amount: 25, billsOn: '2027-02-01' },
]

test('resourceSchema and exportSchema accept all optional nodeStatus values and reject unknown ones', () => {
  const parsed = exportSchema.parse({
    format: 'stackatlas',
    version: 1,
    exportedAt: '2026-12-30T12:00:00.000Z',
    currency: defaultCurrency,
    resources: sampleResources,
  })
  assert.equal(parsed.resources[0].nodeStatus, 'active')
  assert.equal(parsed.resources[1].nodeStatus, 'planned')
  assert.equal(parsed.resources[2].nodeStatus, 'warning')
  assert.equal(parsed.resources[3].nodeStatus, 'deprecated')
  assert.equal(parsed.resources[4].nodeStatus, undefined)

  const invalid = resourceSchema.safeParse({ ...sampleResources[0], nodeStatus: 'unknown' })
  assert.equal(invalid.success, false)
})

test('nodeStatus persists across plain and encrypted workspace JSON round-trips', async () => {
  const plainJson = JSON.stringify({
    format: 'stackatlas',
    version: 1,
    exportedAt: '2026-12-30T12:00:00.000Z',
    currency: defaultCurrency,
    resources: sampleResources,
  })
  const plainBackup = await readBackupFile(new File([plainJson], 'workspace.json', { type: 'application/json' }))
  assert.deepEqual(plainBackup.resources.map((item) => item.nodeStatus), ['active', 'planned', 'warning', 'deprecated', undefined])

  const encrypted = await encryptWorkspace(sampleResources, defaultCurrency, 'test-passphrase')
  const decrypted = await decryptWorkspace(encrypted, 'test-passphrase')
  assert.deepEqual(decrypted.resources.map((item) => item.nodeStatus), ['active', 'planned', 'warning', 'deprecated', undefined])
})

test('compareWorkspaces reports nodeStatus additions, changes, and removals', () => {
  const before: Resource[] = [{ ...sampleResources[4] }]
  const after: Resource[] = [{ ...sampleResources[4], nodeStatus: 'planned' }]
  const diff = compareWorkspaces({ resources: before, currency: defaultCurrency }, { resources: after, currency: defaultCurrency })
  assert.equal(diff.identical, false)
  assert.equal(diff.modified.length, 1)
  assert.deepEqual(diff.modified[0].fields, [{ field: 'nodeStatus', before: undefined, after: 'planned' }])
})

test('SVG and HTML exports render status dots and dashed borders only for planned and deprecated nodes', () => {
  const nodes: ExportNode[] = [
    { id: 'a', x: 0, y: 0, kind: 'project', name: 'Active Node', subtitle: 'React', status: 'Live', nodeStatus: 'active' },
    { id: 'b', x: 240, y: 0, kind: 'project', name: 'Planned Node', subtitle: 'React', status: 'In progress', nodeStatus: 'planned' },
    { id: 'c', x: 480, y: 0, kind: 'service', name: 'Warning Node', subtitle: 'API · Prod', status: 'Healthy', nodeStatus: 'warning' },
    { id: 'd', x: 720, y: 0, kind: 'service', name: 'Deprecated Node', subtitle: 'Worker · Prod', status: 'Paused', nodeStatus: 'deprecated' },
    { id: 'e', x: 960, y: 0, kind: 'database', name: 'Plain Node', subtitle: 'PostgreSQL · Prod', status: 'Healthy' },
  ]
  const graph = makeTopologySvg(nodes, [], palette)
  assert.ok(graph)
  assert.equal((graph.svg.match(/class="node-status-dot"/g) ?? []).length, 4)
  assert.equal((graph.svg.match(/stroke-dasharray="4 3"/g) ?? []).length, 2)
  assert.match(graph.svg, /data-node-status="active"[^>]*fill="#8ce4b3"/)
  assert.match(graph.svg, /data-node-status="planned"[^>]*fill="#a5c0ff"/)
  assert.match(graph.svg, /data-node-status="warning"[^>]*fill="#f3c985"/)
  assert.match(graph.svg, /data-node-status="deprecated"[^>]*fill="#a4afc3"/)

  const t = makeTranslator('pt-BR')
  const html = makeTopologyHtml(graph, sampleResources, { today: '2026-12-30', language: 'pt-BR', t, money: (n) => `$${n.toFixed(2)}` })
  assert.match(html, /data-node-status="planned"/)
  for (const status of nodeStatuses) {
    assert.ok(t(nodeStatusLabels[status]).length > 0)
  }
})
