import { demoText } from './demo'
import type { Translator } from './i18n'
import type { Resource } from './model'
import { orderedQueueProjects, queueFilterMatches, queueLanes, type QueueFilter } from './queueOrder'

function inline(value: string) {
  return value.trim().replace(/\s+/g, ' ').replace(/[\\`*_\[\]<>|~&]/g, '\\$&')
}

export function formatQueueChecklist(resources: readonly Resource[], queueOrder: readonly string[] | undefined, filter: QueueFilter, t: Translator) {
  const projects = orderedQueueProjects(resources, queueOrder).filter((project) => queueFilterMatches(project, filter))
  const sections = queueLanes.flatMap(({ title, statuses }) => {
    const items = projects.filter((project) => statuses.some((status) => status === project.status))
    if (!items.length) return []
    const lines = items.map((project) => {
      const next = demoText(project.id, project.nextSteps, t).trim()
      return `- [ ] **${inline(project.name)}** — ${inline(next) || t('Not recorded')}`
    })
    return [`### ${t(title)}`, '', ...lines, '']
  })
  return sections.length ? `${sections.join('\n').trimEnd()}\n` : ''
}
