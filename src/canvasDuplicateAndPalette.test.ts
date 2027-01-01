import assert from 'node:assert/strict'
import test from 'node:test'
import { makeResource, resourceNameLimit, resourceSchema, type Domain, type Project, type Database, type Service } from './model'
import { cloneResource } from './duplicateResource'
import { rankItems } from './commandPaletteLogic'

test('cloneResource clones a service node with metadata intact and deduplicates copy names', () => {
  const base = makeResource('service', '2026-12-31') as Service
  const service: Service = {
    ...base,
    name: 'Auth Worker',
    serviceType: 'Worker',
    environment: 'Prod',
    notes: 'handles token rotation',
  }

  const firstClone = cloneResource(service, [service], ' (Copy)')
  assert.notEqual(firstClone.id, service.id)
  assert.equal(firstClone.kind, 'service')
  assert.equal(firstClone.name, 'Auth Worker (Copy)')
  if (firstClone.kind === 'service') {
    assert.equal(firstClone.serviceType, 'Worker')
    assert.equal(firstClone.environment, 'Prod')
    assert.equal(firstClone.notes, 'handles token rotation')
  }

  const secondClone = cloneResource(service, [service, firstClone], ' (Copy)')
  assert.equal(secondClone.name, 'Auth Worker (Copy) 2')
})

test('cloneResource clones database nodes preserving all metadata fields', () => {
  const base = makeResource('database', '2026-12-31') as Database
  const database: Database = {
    ...base,
    name: 'Primary Postgres',
    engine: 'PostgreSQL',
    environment: 'Prod',
    notes: 'eu-west-1',
  }
  const cloned = cloneResource(database, [database], ' (Copy)')
  assert.notEqual(cloned.id, database.id)
  assert.equal(cloned.name, 'Primary Postgres (Copy)')
  assert.equal(cloned.notes, 'eu-west-1')
})

test('rankItems surfaces quick-add resource type actions in command palette search', () => {
  const actions = [
    { name: 'New Project', type: 'Create a project', domain: '', keywords: ['add project', 'create'], category: 'Actions' },
    { name: 'New Database', type: 'Create a database', domain: '', keywords: ['add database', 'postgres'], category: 'Actions' },
    { name: 'New Service', type: 'Create a service', domain: '', keywords: ['add service', 'worker'], category: 'Actions' },
  ]
  const matches = rankItems(actions, 'database')
  assert.equal(matches[0]?.name, 'New Database')
})

test('domain copies keep DNS-valid, distinct hostnames and renewal metadata', () => {
  const domain = {
    ...makeResource('domain', '2026-12-31') as Domain,
    name: 'a'.repeat(63) + '.example.com', registrar: 'Demo', annualCost: 12,
  }
  const first = cloneResource(domain, [domain], ' (Cópia)')
  const second = cloneResource(domain, [domain, first], ' (Cópia)')
  for (const clone of [first, second]) {
    resourceSchema.parse(clone)
    assert.ok(clone.name.endsWith('.example'))
    assert.deepEqual(clone, { ...domain, id: clone.id, name: clone.name })
  }
  assert.notEqual(first.name, second.name)
})

test('numbered names at the limit preserve whole Unicode characters', () => {
  const service = {
    ...makeResource('service', '2026-12-31') as Service,
    name: 'a'.repeat(112) + '🚀abcdef',
  }
  const first = cloneResource(service, [service], ' (Copy)')
  const second = cloneResource(service, [service, first], ' (Copy)')
  for (const clone of [first, second]) {
    resourceSchema.parse(clone)
    assert.ok(clone.name.length <= resourceNameLimit)
    assert.doesNotMatch(clone.name, /[\uD800-\uDFFF]/u)
  }
  assert.ok(second.name.endsWith(' (Copy) 2'))
})

test('a canvas project copy links to the original dependencies', () => {
  const project = {
    ...makeResource('project', '2026-12-31') as Project, name: 'Portal',
    databaseIds: ['shared-db'], edgeLabels: [{ targetId: 'shared-db', label: 'SQL' }],
  }
  const copy = cloneResource(project, [project], ' (Copy)')
  assert.deepEqual(copy, { ...project, name: 'Portal (Copy)', id: copy.id })
  assert.notEqual(copy.id, project.id)
})
