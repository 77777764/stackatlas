import test from 'node:test'
import assert from 'node:assert/strict'
import { presets, makePreset, presetSummary } from '../src/presets'
import { exportSchema } from '../src/model'
import { makeTranslator } from '../src/i18n'

const t = (s: string) => s

test('starter presets keep the curated templates alongside the new examples', () => {
  assert.deepEqual(presets.map((p) => p.label), [
    'Indie SaaS',
    'Self-Hosted Homelab',
    'Multi-Env App',
    'Self-Hosted Docker Stack',
    'IoT / Embedded Pipeline',
    'SaaS with Payments',
    'LLM / RAG App',
    'Portfolio + Edge Functions',
    'Background Jobs',
    'Microservices',
    'Freelance Client Handover',
  ])
  const indie = presets.find((p) => p.label === 'Indie SaaS')
  assert.ok(indie)
  assert.equal(indie.stack, 'Next.js · Postgres · Vercel')
})

test('makePreset creates an editable starter project with linked resources', () => {
  const now = new Date('2026-01-01T00:00:00.000Z')
  const resources = makePreset(presets[0], t as never, now)
  const parsed = exportSchema.safeParse({
    format: 'stackatlas',
    version: 1,
    exportedAt: now.toISOString(),
    resources,
  })
  assert.equal(parsed.success, true)

  const project = resources.find((r) => r.kind === 'project')
  const domain = resources.find((r) => r.kind === 'domain')
  const db = resources.find((r) => r.kind === 'database')
  const service = resources.find((r) => r.kind === 'service')
  const sub = resources.find((r) => r.kind === 'subscription')
  assert.ok(project && domain && db && service && sub)
  assert.equal(project.name, 'Indie SaaS')
  assert.equal(project.nextSteps.length > 0, true)
  assert.deepEqual(project.databaseIds, [db.id])
  assert.deepEqual(project.serviceIds, [service.id])
  assert.equal(domain.projectId, project.id)
  assert.deepEqual(db.subscriptionIds, [sub.id])
  assert.deepEqual(service.subscriptionIds, [sub.id])
  // template is just normal workspace data (no special flag) so it can be edited/cleared like any resource
  assert.equal('template' in project, false)
})

test('Self-Hosted Homelab preset is preserved unchanged alongside the new examples', () => {
  const homelab = presets.find((p) => p.label === 'Self-Hosted Homelab')
  assert.ok(homelab)
  assert.deepEqual(
    { slug: homelab.slug, stack: homelab.stack, next: homelab.next, service: homelab.service, engine: homelab.engine, environment: homelab.environment, monthly: homelab.monthly, annual: homelab.annual, hosting: homelab.hosting },
    { slug: 'homelab', stack: 'Docker Compose', next: 'Restore a backup on a spare volume.', service: 'Worker', engine: 'MariaDB', environment: 'Local', monthly: 5, annual: 12, hosting: 'Example hosting' },
  )
  const resources = makePreset(homelab, t as never, new Date('2026-01-01T00:00:00.000Z'))
  const project = resources.find((r) => r.kind === 'project')
  assert.ok(project)
  assert.equal(project.databaseIds.length, 1)
  assert.equal(project.serviceIds.length, 1)
})

test('every preset produces schema-valid linked resources available in pt-BR', () => {
  const now = new Date('2026-01-01T00:00:00.000Z')
  const pt = makeTranslator('pt-BR')
  for (const preset of presets) {
    const resources = makePreset(preset, t as never, now)
    assert.equal(exportSchema.safeParse({ format: 'stackatlas', version: 1, exportedAt: now.toISOString(), resources }).success, true, preset.label)
    const project = resources.find((r) => r.kind === 'project')
    assert.ok(project)
    assert.ok(project.databaseIds.length >= 1 && project.serviceIds.length >= 1, preset.label)
    // Picker strings must translate (not fall back to the English key) in pt-BR.
    assert.notEqual(pt(preset.label), preset.label, preset.label)
    assert.notEqual(pt(preset.next), preset.next, preset.next)
    assert.notEqual(pt(preset.hosting), preset.hosting, preset.hosting)
  }
  // Restored templates keep their original Brazilian Portuguese wording.
  assert.equal(pt('Self-Hosted Homelab'), 'Laboratório doméstico auto-hospedado')
  assert.equal(pt('Multi-Env App'), 'Aplicativo com vários ambientes')
  assert.equal(pt('Restore a backup on a spare volume.'), 'Restaure um backup em um volume separado.')
})

test('Multi-Env App preset links staging and production resources', () => {
  const now = new Date('2026-01-01T00:00:00.000Z')
  const multiEnv = presets.find((p) => p.label === 'Multi-Env App')
  assert.ok(multiEnv)
  const resources = makePreset(multiEnv, t as never, now)
  const parsed = exportSchema.safeParse({
    format: 'stackatlas',
    version: 1,
    exportedAt: now.toISOString(),
    resources,
  })
  assert.equal(parsed.success, true)

  const project = resources.find((r) => r.kind === 'project')
  const databases = resources.filter((r) => r.kind === 'database')
  const services = resources.filter((r) => r.kind === 'service')
  assert.ok(project)
  assert.equal(databases.length, 2)
  assert.equal(services.length, 2)
  assert.deepEqual(project.databaseIds, databases.map((r) => r.id))
  assert.deepEqual(project.serviceIds, services.map((r) => r.id))
  assert.deepEqual(databases.map((r) => r.environment).sort(), ['Prod', 'Staging'])
  assert.deepEqual(services.map((r) => r.environment).sort(), ['Prod', 'Staging'])
})

test('presets link their additional services and bills', () => {
  const rag = presets.find((p) => p.label === 'LLM / RAG App')
  assert.ok(rag)
  const resources = makePreset(rag, t as never, new Date('2026-01-01T00:00:00.000Z'))
  const project = resources.find((r) => r.kind === 'project')
  const services = resources.filter((r) => r.kind === 'service')
  const bills = resources.filter((r) => r.kind === 'subscription')
  assert.ok(project)
  assert.deepEqual(services.map((r) => [r.name, r.serviceType]), [['rag-app-chat-api', 'API'], ['rag-app-embeddings', 'Worker'], ['rag-app-answer-cache', 'Cache']])
  assert.deepEqual(project.serviceIds, services.map((r) => r.id))
  assert.deepEqual(bills.map((r) => [r.name, r.amount]), [['App and database hosting', 25], ['LLM API', 30]])
  assert.deepEqual(project.subscriptionIds, [bills[1].id])
  assert.equal(new Set(resources.map((r) => r.id)).size, resources.length)
})

test('the picker summary counts resources and spreads yearly costs over the months', () => {
  const summary = (label: string) => {
    const preset = presets.find((p) => p.label === label)
    assert.ok(preset)
    return presetSummary(preset, t as never)
  }
  assert.deepEqual(summary('Portfolio + Edge Functions'), { count: 5, monthly: 1, tags: ['Astro', 'Edge Functions'] })
  assert.deepEqual(summary('Self-Hosted Homelab'), { count: 5, monthly: 6, tags: ['Docker Compose'] })
  assert.equal(summary('Multi-Env App').count, 7)
  assert.equal(summary('LLM / RAG App').count, 8)
  assert.equal(summary('Microservices').count, 10)
  assert.deepEqual(summary('Freelance Client Handover'), { count: 7, monthly: 93.25, tags: ['React', 'Node.js API'] })
})

test('Freelance Client Handover tracks the domain and every bill for renewals', () => {
  const handover = presets.find((p) => p.label === 'Freelance Client Handover')
  assert.ok(handover)
  const resources = makePreset(handover, t as never, new Date(2026, 0, 1, 12))
  const domain = resources.find((r) => r.kind === 'domain')
  const bills = resources.filter((r) => r.kind === 'subscription')
  assert.equal(domain?.expiresOn, '2026-04-01')
  assert.deepEqual(bills.map((r) => [r.name, r.billsOn]), [['Client hosting', '2026-01-31'], ['Maintenance retainer', '2026-01-31']])
  assert.ok(resources.every((r) => r.notes === 'Example only. Replace with your own details.'))
})
