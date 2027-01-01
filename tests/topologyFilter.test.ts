import test from 'node:test'
import assert from 'node:assert/strict'
import type { Resource, ResourceKind } from '../src/model'
import {
  computeTopologyFilter,
  hasActiveTopologyFilter,
  matchesTopologyFilter,
  toggleHiddenKind,
} from '../src/topologyFilter'

const sampleResources: Resource[] = [
  {
    id: 'dom-1',
    kind: 'domain',
    name: 'api.orbitkit.dev',
    notes: 'Primary edge entry point',
    registrar: 'Cloudflare',
    nameservers: ['ns1.cloudflare.com'],
    expiresOn: '2027-01-01',
    autoRenew: true,
    annualCost: 12,
    projectId: 'proj-1',
  },
  {
    id: 'proj-1',
    kind: 'project',
    name: 'Orbit API',
    notes: 'Handles billing webhooks and jobs',
    status: 'Synced',
    stack: 'Node + TypeScript',
    repository: 'https://github.com/example/orbit-api',
    nextSteps: 'Roll out caching layer',
    databaseIds: ['db-1'],
    serviceIds: ['svc-1'],
    subscriptionIds: ['sub-1'],
  },
  {
    id: 'db-1',
    kind: 'database',
    name: 'orders-pg',
    notes: 'Customer orders and ledger rows',
    engine: 'PostgreSQL',
    environment: 'Prod',
    status: 'Healthy',
    subscriptionIds: ['sub-1'],
  },
  {
    id: 'svc-1',
    kind: 'service',
    name: 'job-queue',
    notes: 'Async email and invoice worker',
    serviceType: 'Worker',
    environment: 'Staging',
    status: 'Healthy',
    subscriptionIds: [],
    url: 'https://worker.orbitkit.dev',
  },
  {
    id: 'sub-1',
    kind: 'subscription',
    name: 'Cloud Hosting',
    notes: 'Monthly compute cluster',
    provider: 'Render',
    cycle: 'Monthly',
    amount: 45,
    billsOn: '2027-02-01',
  },
]

const sampleEdges = [
  { id: 'dom-1:proj-1', source: 'dom-1', target: 'proj-1' },
  { id: 'proj-1:db-1', source: 'proj-1', target: 'db-1' },
  { id: 'proj-1:svc-1', source: 'proj-1', target: 'svc-1' },
  { id: 'proj-1:sub-1', source: 'proj-1', target: 'sub-1' },
  { id: 'db-1:sub-1', source: 'db-1', target: 'sub-1' },
]

test('returns null when no query or hidden layer is active', () => {
  const hidden = new Set<ResourceKind>()
  assert.equal(hasActiveTopologyFilter('   ', hidden), false)
  assert.equal(computeTopologyFilter(sampleResources, sampleEdges, '  ', hidden), null)
})

test('matches across node name, notes, and category metadata', () => {
  const hidden = new Set<ResourceKind>()
  assert.equal(matchesTopologyFilter(sampleResources[0], 'cloudflare', hidden), true)
  assert.equal(matchesTopologyFilter(sampleResources[1], 'typescript webhooks', hidden), true)
  assert.equal(matchesTopologyFilter(sampleResources[2], 'prod postgresql', hidden), true)
  assert.equal(matchesTopologyFilter(sampleResources[3], 'worker invoice', hidden), true)
  assert.equal(matchesTopologyFilter(sampleResources[4], 'render monthly', hidden), true)
  assert.equal(matchesTopologyFilter(sampleResources[2], 'staging postgresql', hidden), false)
})

test('hides layers via toggleHiddenKind and dims disconnected edges', () => {
  const hidden = toggleHiddenKind(new Set<ResourceKind>(), 'database')
  assert.equal(hidden.has('database'), true)
  assert.equal(toggleHiddenKind(hidden, 'database').has('database'), false)

  const result = computeTopologyFilter(sampleResources, sampleEdges, '', hidden)
  assert.notEqual(result, null)
  assert.deepEqual([...result!.matchedIds], ['dom-1', 'proj-1', 'svc-1', 'sub-1'])
  assert.deepEqual([...result!.matchedEdgeIds], ['dom-1:proj-1', 'proj-1:svc-1', 'proj-1:sub-1'])
})

test('combines instant search query with layer filters', () => {
  const hidden = new Set<ResourceKind>(['service'])
  const result = computeTopologyFilter(sampleResources, sampleEdges, 'orbit', hidden)
  assert.notEqual(result, null)
  assert.deepEqual([...result!.matchedIds], ['dom-1', 'proj-1'])
  assert.deepEqual([...result!.matchedEdgeIds], ['dom-1:proj-1'])
})

test('returns empty sets when nothing matches', () => {
  const result = computeTopologyFilter(sampleResources, sampleEdges, 'nonexistent-xyz', new Set())
  assert.notEqual(result, null)
  assert.equal(result!.matchedIds.size, 0)
  assert.equal(result!.matchedEdgeIds.size, 0)
})
