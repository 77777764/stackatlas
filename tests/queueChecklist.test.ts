import test from 'node:test'
import assert from 'node:assert/strict'
import { makeTranslator } from '../src/i18n'
import type { Project } from '../src/model'
import { formatQueueChecklist } from '../src/queueChecklist'

const project = (id: string, name: string, status: Project['status'], nextSteps: string, updatedAt?: string): Project => ({
  kind: 'project', id, name, notes: '', status, stack: '', repository: '', nextSteps, databaseIds: [], subscriptionIds: [], updatedAt,
})

const t = makeTranslator('en')
const resources: Project[] = [
  project('shop', 'Shop', 'Synced', 'Add the checkout test', '2026-12-01T10:00:00Z'),
  project('api', 'API', 'In progress', 'Ship pagination', '2026-12-03T10:00:00Z'),
  project('blog', 'Blog', 'Paused', 'Finish the theme', '2026-12-02T10:00:00Z'),
  project('docs', 'Docs', 'Critical', 'Restore the build', '2026-12-02T12:00:00Z'),
]

test('exports a GFM task list grouped by queue lane in queue order', () => {
  assert.equal(formatQueueChecklist(resources, ['api', 'blog', 'docs', 'shop'], 'All', t), [
    '### Active / In progress', '', '- [ ] **API** — Ship pagination', '',
    '### Paused / Blocked', '', '- [ ] **Blog** — Finish the theme', '- [ ] **Docs** — Restore the build', '',
    '### Ready / Maintenance', '', '- [ ] **Shop** — Add the checkout test', '',
  ].join('\n'))
})

test('keeps only the projects of the active filter and respects queue order', () => {
  assert.equal(formatQueueChecklist(resources, ['blog', 'docs'], 'Paused', t), '### Paused / Blocked\n\n- [ ] **Blog** — Finish the theme\n')
  assert.equal(formatQueueChecklist(resources, ['blog', 'docs'], 'Blocked', t), '### Paused / Blocked\n\n- [ ] **Docs** — Restore the build\n')
  assert.equal(formatQueueChecklist(resources, undefined, 'Active', t), '### Active / In progress\n\n- [ ] **API** — Ship pagination\n')
  assert.equal(formatQueueChecklist([], undefined, 'All', t), '')
})

test('keeps each task on one line and escapes Markdown syntax', () => {
  const tricky = [project('notes', 'Notes *v2* [beta]', 'Synced', 'Check **bold**\nand `code` | pipes_')]
  assert.equal(formatQueueChecklist(tricky, undefined, 'All', t),
    '### Ready / Maintenance\n\n- [ ] **Notes \\*v2\\* \\[beta\\]** — Check \\*\\*bold\\*\\* and \\`code\\` \\| pipes\\_\n')
})

test('shows the next step placeholder when a project has none and translates headings', () => {
  const pt = makeTranslator('pt-BR')
  const empty = [project('home', 'Site', 'In progress', '   ')]
  assert.equal(formatQueueChecklist(empty, undefined, 'All', pt), '### Ativos / Em andamento\n\n- [ ] **Site** — Não registrado\n')
})
