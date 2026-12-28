import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { backupPayload, readBackup } from '../src/files'
import { getStatus, makeResource, parseNameservers, renewalDate, resourceSchema, type Domain } from '../src/model'
import { recurringCosts, renewalSpikes } from '../src/costs'
import { resourceEndpoint } from '../src/health'
import { dueReminders } from '../src/reminders'
import { PreferencesProvider } from '../src/preferences'
import { WorkspaceOverview } from '../src/Screens'

const today = '2027-01-01'
const domain: Domain = {
  kind: 'domain', id: 'web', name: 'shop.example', notes: '', registrar: 'Example',
  expiresOn: '2027-10-01', autoRenew: true, annualCost: 12, projectId: null,
}

test('existing domains and domains without DNS details are valid version 1 records', () => {
  assert.deepEqual(resourceSchema.parse(domain), domain)
  const minimal = { ...makeResource('domain', today), name: domain.name }
  const parsed = resourceSchema.parse(minimal)
  assert.ok(!('registrar' in parsed || 'nameservers' in parsed || 'sslExpiresOn' in parsed))
  assert.deepEqual(resourceSchema.parse({ ...minimal, registrar: '  ', nameservers: [] }), parsed)
})

test('DNS details and SSL expiry round-trip alongside legacy domains in JSON backups', async () => {
  const tracked = { ...domain, id: 'api', name: 'api.example', nameservers: ['ns1.example', 'ns2.example'], sslExpiresOn: '2027-01-31' }
  const backup = backupPayload([domain, tracked], 'USD')
  assert.equal(backup.version, 1)
  const restored = await readBackup(new File([JSON.stringify(backup)], 'workspace.json'))
  assert.deepEqual(restored.resources, [domain, tracked])
  assert.equal(resourceEndpoint(tracked), null)
})

test('domain details reject malformed hostnames and invalid certificate dates', () => {
  for (const invalid of [
    { nameservers: 'ns.example' }, { nameservers: [''] }, { nameservers: ['https://ns.example'] },
    { sslExpiresOn: '2027-02-29' }, { sslExpiresOn: 'soon' }, { registrar: 'x'.repeat(121) },
  ]) assert.equal(resourceSchema.safeParse({ ...domain, ...invalid }).success, false)
})

test('nameservers pasted as a list are normalized and deduplicated in input order', () => {
  assert.deepEqual(parseNameservers(' NS1.Example.\r\nns2.example, ns1.example \n'), ['ns1.example', 'ns2.example'])
  assert.deepEqual(parseNameservers('  \n'), [])
})

test('SSL warnings include day 30 and overdue dates without changing renewal dates or costs', () => {
  const tracked = { ...domain, sslExpiresOn: '2027-01-31' }
  assert.equal(getStatus(domain, today), 'Healthy')
  assert.equal(getStatus(tracked, '2026-12-31'), 'Healthy')
  assert.equal(getStatus(tracked, today), 'Expiring soon')
  assert.equal(getStatus(tracked, '2027-01-28'), 'Critical')
  assert.equal(getStatus(tracked, '2027-01-31'), 'Critical')
  assert.equal(getStatus(tracked, '2027-02-01'), 'Critical')
  assert.equal(getStatus({ ...tracked, expiresOn: today }, today), 'Critical')
  assert.equal(renewalDate(tracked), domain.expiresOn)
  assert.deepEqual(recurringCosts([tracked]), recurringCosts([domain]))
  assert.deepEqual(renewalSpikes([tracked], today), [])
})

test('upcoming renewals show SSL at 30 days, sorted separately from domain registration', () => {
  const overview = (sslExpiresOn: string) => renderToStaticMarkup(createElement(PreferencesProvider, {
    currency: 'USD',
    children: createElement(WorkspaceOverview, { resources: [{ ...domain, sslExpiresOn }], today, inspect: () => {} }),
  }))
  assert.doesNotMatch(overview('2027-02-01'), /SSL expiry/)
  const html = overview('2027-01-31')
  assert.match(html, /SSL expiry · Jan 31, 2027.*In 30d.*Oct 1, 2027/)
})

test('browser reminders have separate 30-day SSL and 7-day renewal windows and receipts', () => {
  const tracked = { ...domain, expiresOn: '2027-01-09', sslExpiresOn: '2027-01-31' }
  assert.deepEqual(dueReminders([tracked], '2026-12-31', 'en'), [])
  assert.deepEqual(dueReminders([tracked], today, 'en').map(({ body }) => body), ['SSL expiry · In 30d'])
  assert.equal(dueReminders([tracked], '2027-01-02', 'en').length, 2)
  assert.deepEqual(dueReminders([tracked], '2027-02-01', 'en'), [])
  const sameDay = dueReminders([{ ...domain, expiresOn: today, sslExpiresOn: today }], today, 'pt-BR')
  assert.equal(sameDay.length, 2)
  assert.equal(sameDay[0].key, `${today}:web:${today}`)
  assert.notEqual(sameDay[0].key, sameDay[1].key)
  assert.deepEqual(sameDay.map(({ body }) => body), ['Vence hoje', 'Vencimento do SSL · Vence hoje'])
})

test('the workspace action validates domain metadata and warns about SSL independently', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'stackatlas-ssl-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  const path = join(directory, 'workspace.json')
  const run = async (value: Domain) => {
    await writeFile(path, JSON.stringify(backupPayload([value], 'USD')))
    return spawnSync(process.execPath, ['bin/action.js', '--', path], { encoding: 'utf8', env: {} })
  }
  assert.equal((await run(domain)).status, 0)
  const tracked = { ...domain, registrar: undefined, annualCost: 0, nameservers: ['ns.example'], expiresOn: '9999-12-31', sslExpiresOn: '2000-01-01' }
  const valid = await run(tracked)
  assert.equal(valid.status, 0, valid.stderr)
  assert.match(valid.stdout, /SSL certificate for shop\.example expired/)
  assert.doesNotMatch(valid.stdout, /9999-12-31/)
  assert.notEqual((await run({ ...tracked, sslExpiresOn: '2027-02-29' })).status, 0)
  assert.notEqual((await run({ ...tracked, nameservers: ['https://ns.example'] })).status, 0)
})
