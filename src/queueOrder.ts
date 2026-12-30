import { byRecentActivity, localDate, type Project, type Resource } from './model'

export const queueLanes = [
  { title: 'Active / In progress', statuses: ['In progress'] },
  { title: 'Paused / Blocked', statuses: ['Paused', 'Critical'] },
  { title: 'Ready / Maintenance', statuses: ['Synced'] },
] as const

export const queueFilters = ['All', 'Active', 'Paused', 'Blocked'] as const
export type QueueFilter = typeof queueFilters[number]

export function queueFilterMatches(project: Project, filter: QueueFilter) {
  return filter === 'All' || project.status === ({ Active: 'In progress', Paused: 'Paused', Blocked: 'Critical' } as const)[filter]
}

export const activityFilters = ['All', 'Active today', 'Stale (>7d)', 'Paused (>30d)'] as const
export type ActivityFilter = typeof activityFilters[number]

const dayInMs = 86_400_000
export const staleBadgeDays = 14

/** Full days since the project was last touched, or null when no activity is recorded. */
export function daysUntouched(project: Project, now: number) {
  return project.updatedAt ? Math.max(0, Math.floor((now - Date.parse(project.updatedAt)) / dayInMs)) : null
}

function untouchedLongerThan(project: Project, days: number, now: number) {
  return Boolean(project.updatedAt) && now - Date.parse(project.updatedAt!) > days * dayInMs
}

export function activityFilterMatches(project: Project, filter: ActivityFilter, now: number) {
  if (filter === 'All') return true
  if (filter === 'Active today') return Boolean(project.updatedAt) && localDate(new Date(project.updatedAt!)) === localDate(new Date(now))
  return untouchedLongerThan(project, filter === 'Stale (>7d)' ? 7 : 30, now)
}

export function needsStaleBadge(project: Project, now: number) {
  return untouchedLongerThan(project, staleBadgeDays, now)
}

export function queueLane(status: Project['status']) {
  return queueLanes.findIndex((lane) => lane.statuses.some((item) => item === status))
}

export function orderedQueueProjects(resources: readonly Resource[], order?: readonly string[]) {
  const projects = resources.filter((resource): resource is Project => resource.kind === 'project').sort(byRecentActivity)
  if (!order?.length) return projects
  const byId = new Map(projects.map((project) => [project.id, project]))
  const result: Project[] = []
  for (const id of order) {
    const project = byId.get(id)
    if (project) {
      result.push(project)
      byId.delete(id)
    }
  }
  return result.concat(projects.filter((project) => byId.has(project.id)))
}

export function moveQueueOrder(resources: readonly Resource[], order: readonly string[] | undefined, sourceId: string, targetId: string) {
  const projects = orderedQueueProjects(resources, order)
  const from = projects.findIndex((project) => project.id === sourceId)
  const to = projects.findIndex((project) => project.id === targetId)
  if (from < 0 || to < 0 || from === to || queueLane(projects[from].status) !== queueLane(projects[to].status)) return null
  const ids = projects.map((project) => project.id)
  ids.splice(from, 1)
  ids.splice(to, 0, sourceId)
  return ids
}
