import assert from 'node:assert/strict'
import test from 'node:test'
import { makeTranslator } from '../src/i18n'
import type { Project, Service, Subscription } from '../src/model'
import { makeTopologyHtml } from '../src/topologyHtml'

const graph = { svg: '<svg width="100" height="80"></svg>', width: 100, height: 80 }
const options = {
  language: 'en' as const, t: makeTranslator('en'), today: '2026-12-29',
  money: (amount: number) => `GBP ${amount.toFixed(2)}`,
}
const project: Project = {
  id: 'private-id', kind: 'project', name: 'Store & Co', stack: 'TypeScript <v5>',
  status: 'Synced', repository: 'https://private.example.org', notes: 'private notes',
  nextSteps: 'private tasks', activity: [{ at: '2026-01-01T00:00:00Z', summary: 'private activity' }],
  databaseIds: [], subscriptionIds: ['bill'], serviceIds: ['svc'],
}
const bill: Subscription = {
  kind: 'subscription', id: 'bill', name: 'Hosting', notes: '', provider: 'Example',
  cycle: 'Monthly', amount: 8.75, billsOn: '2027-01-01',
}
const service: Service = {
  kind: 'service', id: 'svc', name: 'A </summary> & B', notes: '', serviceType: 'Worker',
  status: 'Healthy', environment: 'Prod', subscriptionIds: ['bill'], url: 'https://private.example.org',
}

test('embeds the diagram and counts each bill once across projects, including unlinked bills', () => {
  const html = makeTopologyHtml(graph, [project, { ...project, id: 'second' }, service, bill,
    { ...bill, id: 'unlinked', cycle: 'Annual', amount: 12 }], options)
  assert.ok(html.includes(graph.svg))
  assert.match(html, /GBP 9\.75/)
  assert.match(html, /GBP 117\.00/)
  assert.match(html, /<td>Live<\/td>/)
  assert.equal(html.match(/<details>/g)?.length, 2)
  assert.doesNotMatch(html, /<script|<link | src=| href=|private/)
})

test('escapes project and dependency names without serializing the workspace', () => {
  const html = makeTopologyHtml(graph, [project, service, bill], options)
  assert.match(html, /Store &amp; Co/)
  assert.match(html, /TypeScript &lt;v5&gt;/)
  assert.match(html, /A &lt;\/summary&gt; &amp; B/)
  assert.doesNotMatch(html, /private/)
})

test('localizes a snapshot with no projects or costs', () => {
  const html = makeTopologyHtml(graph, [], { ...options, language: 'pt-BR', t: makeTranslator('pt-BR') })
  assert.match(html, /lang="pt-BR"/)
  assert.match(html, /Nenhum projeto/)
  assert.match(html, /Total anual/)
  assert.match(html, /GBP 0\.00/)
  assert.doesNotMatch(html, /<table>/)
})
