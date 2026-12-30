import { recurringCosts } from './costs'
import type { Message, Translator } from './i18n'
import { localDate, type Database, type Resource, type Service } from './model'

interface Preset {
  label: Message
  slug: string
  stack: string
  next: Message
  service: Service['serviceType']
  serviceName: string
  engine: Database['engine']
  environment: Database['environment']
  monthly: number
  annual: number
  hosting: Message
  /** Services and monthly bills on top of the basic project, domain, database, service and plan. */
  services?: readonly { type: Service['serviceType']; name: string }[]
  bills?: readonly { name: string; amount: number }[]
}

export const presets = [
  { label: 'Indie SaaS', slug: 'indie-saas', stack: 'Next.js · Postgres · Vercel', next: 'Deploy the app and test the first signup.', service: 'API', serviceName: 'vercel-app', engine: 'PostgreSQL', environment: 'Prod', monthly: 20, annual: 14, hosting: 'Vercel + managed Postgres' },
  { label: 'Self-Hosted Homelab', slug: 'homelab', stack: 'Docker Compose', next: 'Restore a backup on a spare volume.', service: 'Worker', serviceName: 'worker', engine: 'MariaDB', environment: 'Local', monthly: 5, annual: 12, hosting: 'Example hosting' },
  { label: 'Multi-Env App', slug: 'multi-env', stack: 'TypeScript · CI/CD', next: 'Run the migration in staging before deploying to production.', service: 'API', serviceName: 'api', engine: 'PostgreSQL', environment: 'Staging', monthly: 35, annual: 18, hosting: 'Example hosting' },
  { label: 'Self-Hosted Docker Stack', slug: 'docker-stack', stack: 'Docker Compose · Caddy', next: 'Start the stack locally and confirm health checks.', service: 'Worker', serviceName: 'compose-worker', engine: 'PostgreSQL', environment: 'Local', monthly: 5, annual: 12, hosting: 'Self-hosted infrastructure' },
  { label: 'IoT / Embedded Pipeline', slug: 'iot-edge', stack: 'MQTT · Timeseries', next: 'Connect a device and verify telemetry ingestion.', service: 'Worker', serviceName: 'telemetry-ingest', engine: 'SQLite', environment: 'Prod', monthly: 9, annual: 10, hosting: 'Edge hosting' },
  { label: 'SaaS with Payments', slug: 'saas-payments', stack: 'Next.js · Supabase · Stripe', next: 'Send a test payment and check that the webhook arrives.', service: 'API', serviceName: 'web', engine: 'Supabase', environment: 'Prod', monthly: 20, annual: 14, hosting: 'Web hosting', services: [{ type: 'Worker', name: 'stripe-webhooks' }], bills: [{ name: 'Supabase', amount: 25 }] },
  { label: 'LLM / RAG App', slug: 'rag-app', stack: 'Python · pgvector · LLM API', next: 'Index a few documents and compare the answers with their sources.', service: 'API', serviceName: 'chat-api', engine: 'PostgreSQL', environment: 'Prod', monthly: 25, annual: 14, hosting: 'App and database hosting', services: [{ type: 'Worker', name: 'embeddings' }, { type: 'Cache', name: 'answer-cache' }], bills: [{ name: 'LLM API', amount: 30 }] },
  { label: 'Portfolio + Edge Functions', slug: 'portfolio', stack: 'Astro · Edge Functions', next: 'Publish the site and send a message through the contact form.', service: 'API', serviceName: 'contact-form', engine: 'SQLite', environment: 'Prod', monthly: 0, annual: 12, hosting: 'Free edge plan' },
  { label: 'Background Jobs', slug: 'background-jobs', stack: 'Python · Celery · Redis', next: 'Retry a failed job in staging and verify it only runs once.', service: 'Worker', serviceName: 'celery-worker', engine: 'PostgreSQL', environment: 'Staging', monthly: 18, annual: 12, hosting: 'Worker hosting', services: [{ type: 'Cache', name: 'redis-broker' }, { type: 'Worker', name: 'scheduler' }] },
  { label: 'Microservices', slug: 'microservices', stack: 'Go · NATS · Kubernetes', next: 'Stop one service and check that the others keep responding.', service: 'API', serviceName: 'gateway', engine: 'PostgreSQL', environment: 'Prod', monthly: 60, annual: 14, hosting: 'Managed Kubernetes', services: [{ type: 'API', name: 'accounts' }, { type: 'API', name: 'orders' }, { type: 'Worker', name: 'notifications' }, { type: 'Cache', name: 'sessions' }], bills: [{ name: 'Container registry', amount: 5 }] },
  { label: 'Freelance Client Handover', slug: 'client-handover', stack: 'React · Node.js API', next: 'Move the domain and the hosting plan to the client before the next renewal.', service: 'API', serviceName: 'api', engine: 'PostgreSQL', environment: 'Prod', monthly: 12, annual: 15, hosting: 'Client hosting', services: [{ type: 'Worker', name: 'contact-emails' }], bills: [{ name: 'Maintenance retainer', amount: 80 }] },
] as const satisfies readonly Preset[]

export function makePreset(preset: Preset, t: Translator, now = new Date()): Resource[] {
  const id = crypto.randomUUID()
  const at = now.toISOString()
  const domainDate = new Date(now)
  domainDate.setDate(domainDate.getDate() + 90)
  const billDate = new Date(now)
  billDate.setDate(billDate.getDate() + 30)
  const notes = t('Example only. Replace with your own details.')
  const projectId = id + '-project'
  const domainId = id + '-domain'
  const databaseId = id + '-db'
  const serviceId = id + '-service'
  const subscriptionId = id + '-subscription'
  const subscriptionIds = [subscriptionId]
  const multiEnv = preset.slug === 'multi-env'
  const prodDatabaseId = id + '-prod-db'
  const prodServiceId = id + '-prod-api'
  const extraServices = (preset.services ?? []).map((service, index) => ({ ...service, id: `${id}-service-${index + 2}` }))
  const extraBills = (preset.bills ?? []).map((bill, index) => ({ ...bill, id: `${id}-subscription-${index + 2}` }))
  return [
    { kind: 'project', id: projectId, name: t(preset.label), notes, status: 'In progress', stack: preset.stack, repository: '', nextSteps: t(preset.next), updatedAt: at, databaseIds: multiEnv ? [databaseId, prodDatabaseId] : [databaseId], serviceIds: [serviceId, ...(multiEnv ? [prodServiceId] : []), ...extraServices.map((service) => service.id)], subscriptionIds: extraBills.map((bill) => bill.id) },
    { kind: 'domain', id: domainId, name: preset.slug + '.example', notes, registrar: t('Example registrar'), expiresOn: localDate(domainDate), autoRenew: false, annualCost: preset.annual, projectId },
    { kind: 'database', id: databaseId, name: preset.slug + (multiEnv ? '-staging-db' : '-db'), notes, engine: preset.engine, environment: preset.environment, status: 'Healthy', subscriptionIds },
    { kind: 'service', id: serviceId, name: preset.slug + (multiEnv ? '-staging-' : '-') + preset.serviceName, notes, serviceType: preset.service, environment: preset.environment, status: 'Healthy', subscriptionIds },
    { kind: 'subscription', id: subscriptionId, name: t(preset.hosting), notes, provider: t(preset.hosting), cycle: 'Monthly', amount: preset.monthly, billsOn: localDate(billDate) },
    ...(multiEnv ? [
      { kind: 'database', id: prodDatabaseId, name: preset.slug + '-prod-db', notes, engine: preset.engine, environment: 'Prod', status: 'Healthy', subscriptionIds },
      { kind: 'service', id: prodServiceId, name: preset.slug + '-prod-api', notes, serviceType: preset.service, environment: 'Prod', status: 'Healthy', subscriptionIds },
    ] satisfies Resource[] : []),
    ...extraServices.map((service): Resource => ({ kind: 'service', id: service.id, name: preset.slug + '-' + service.name, notes, serviceType: service.type, environment: preset.environment, status: 'Healthy', subscriptionIds })),
    ...extraBills.map((bill): Resource => ({ kind: 'subscription', id: bill.id, name: bill.name, notes, provider: bill.name, cycle: 'Monthly', amount: bill.amount, billsOn: localDate(billDate) })),
  ]
}

/** What a preset adds, for the summary in the picker. */
export function presetSummary(preset: Preset, t: Translator) {
  const resources = makePreset(preset, t)
  return { count: resources.length, monthly: recurringCosts(resources).annual / 12, tags: preset.stack.split(' · ') }
}
