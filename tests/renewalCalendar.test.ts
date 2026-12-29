import test from 'node:test'
import assert from 'node:assert/strict'
import { renewalCalendar } from '../src/files'
import { makeTranslator } from '../src/i18n'
import type { Renewal } from '../src/model'

const domain: Renewal = {
  kind: 'domain', id: 'web', name: 'example.org', notes: '', expiresOn: '2027-01-01',
  registrar: 'Example', autoRenew: false, annualCost: 12, projectId: null,
}
const subscription: Renewal = {
  kind: 'subscription', id: 'app', name: 'Cloud, Pro', notes: 'One; two\n' + '界'.repeat(50),
  provider: 'Example', cycle: 'Monthly', amount: 10, billsOn: '2027-02-15',
}

test('one calendar holds both all-day renewals with the same UIDs as individual exports', () => {
  const t = makeTranslator('en')
  const calendar = renewalCalendar([domain, subscription], t, 'en')
  assert.equal(calendar.match(/BEGIN:VCALENDAR/g)?.length, 1)
  assert.ok(calendar.endsWith('END:VCALENDAR\r\n'))
  assert.equal(calendar.match(/BEGIN:VEVENT/g)?.length, 2)
  assert.equal(calendar.match(/END:VEVENT/g)?.length, 2)
  assert.equal(calendar.match(/TRIGGER:-P7D/g)?.length, 2)
  for (const item of [domain, subscription]) {
    const single = renewalCalendar([item], t, 'en')
    const uid = single.match(/^UID:.+$/m)![0]
    assert.ok(calendar.includes(uid))
  }
  assert.ok(calendar.includes('DTSTART;VALUE=DATE:20270101\r\n'))
  assert.ok(calendar.includes('DTSTART;VALUE=DATE:20270215\r\n'))
  assert.ok(calendar.includes('Cloud\\, Pro'))
  assert.ok(calendar.replaceAll('\r\n ', '').includes('One\\; two\\n' + '界'.repeat(50)))
  for (const line of calendar.split('\r\n')) assert.ok(Buffer.byteLength(line) <= 75)
})

test('same-day SSL and registration reminders have distinct UIDs and alarm times', () => {
  const tracked = { ...domain, sslExpiresOn: '2027-01-01', nameservers: ['ns.example'] }
  const calendar = renewalCalendar([tracked], makeTranslator('en'), 'en')
  assert.equal(new Set(calendar.match(/^UID:.+$/gm)).size, 2)
  assert.ok(calendar.includes('UID:web-20270101@stackatlas.local'))
  assert.ok(calendar.includes('SUMMARY:SSL expiry: example.org'))
  assert.ok(calendar.includes('TRIGGER:-P30D'))
  assert.ok(calendar.includes('TRIGGER:-P7D'))
  assert.ok(!calendar.includes('ns.example'))
})

test('bulk export filters each date independently, including SSL on a past-due domain', () => {
  const tracked = { ...domain, sslExpiresOn: '2027-03-01' }
  const t = makeTranslator('pt-BR')
  const calendar = renewalCalendar([tracked], t, 'pt-BR', '2027-03-01')
  assert.ok(calendar.includes('SUMMARY:Vencimento do SSL: example.org'))
  assert.ok(calendar.includes('DTSTART;VALUE=DATE:20270301'))
  assert.ok(!calendar.includes('DTSTART;VALUE=DATE:20270101'))
  const pastSsl = renewalCalendar([{ ...tracked, sslExpiresOn: '2026-12-31' }], t, 'pt-BR', '2027-01-01')
  assert.ok(pastSsl.includes('DTSTART;VALUE=DATE:20270101'))
  assert.ok(!pastSsl.includes('TRIGGER:-P30D'))
})
