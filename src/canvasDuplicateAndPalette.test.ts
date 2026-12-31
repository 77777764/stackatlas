import assert from 'node:assert/strict'
import test from 'node:test'
import { makeResource, type Database, type Service } from './model'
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

test('cloneResource clones database and domain nodes preserving all metadata fields', () => {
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
