import type { Resource, ResourceKind } from './model'

type Connection = { id: string; source: string; target: string }

function normalizeText(value: string): string {
  return value.trim().toLocaleLowerCase().normalize('NFC')
}

export function resourceSearchText(resource: Resource): string {
  const parts: string[] = [resource.name, resource.kind, resource.notes]
  switch (resource.kind) {
    case 'domain':
      if (resource.registrar) parts.push(resource.registrar)
      if (resource.nameservers?.length) parts.push(...resource.nameservers)
      break
    case 'project':
      parts.push(resource.stack, resource.status, resource.nextSteps, resource.repository)
      if (resource.pauseReason) parts.push(resource.pauseReason)
      break
    case 'database':
      parts.push(resource.engine, resource.environment, resource.status)
      break
    case 'service':
      parts.push(resource.serviceType, resource.environment, resource.status)
      if (resource.url) parts.push(resource.url)
      break
    case 'subscription':
      parts.push(resource.provider, resource.cycle)
      break
  }
  return normalizeText(parts.filter(Boolean).join(' '))
}

export function hasActiveTopologyFilter(query: string, hiddenKinds: ReadonlySet<ResourceKind>): boolean {
  return query.trim().length > 0 || hiddenKinds.size > 0
}

export function toggleHiddenKind(hiddenKinds: ReadonlySet<ResourceKind>, kind: ResourceKind): Set<ResourceKind> {
  const next = new Set(hiddenKinds)
  if (next.has(kind)) next.delete(kind)
  else next.add(kind)
  return next
}

export function matchesTopologyFilter(
  resource: Resource,
  query: string,
  hiddenKinds: ReadonlySet<ResourceKind>,
): boolean {
  if (hiddenKinds.has(resource.kind)) return false
  const normalized = normalizeText(query)
  if (!normalized) return true
  const haystack = resourceSearchText(resource)
  return normalized.split(/\s+/).every((token) => haystack.includes(token))
}

export function computeTopologyFilter(
  resources: readonly Resource[],
  connections: readonly Connection[],
  query: string,
  hiddenKinds: ReadonlySet<ResourceKind>,
): { matchedIds: Set<string>; matchedEdgeIds: Set<string> } | null {
  if (!hasActiveTopologyFilter(query, hiddenKinds)) return null
  const matchedIds = new Set<string>()
  for (const resource of resources) {
    if (matchesTopologyFilter(resource, query, hiddenKinds)) {
      matchedIds.add(resource.id)
    }
  }
  const matchedEdgeIds = new Set<string>()
  for (const connection of connections) {
    if (matchedIds.has(connection.source) && matchedIds.has(connection.target)) {
      matchedEdgeIds.add(connection.id)
    }
  }
  return { matchedIds, matchedEdgeIds }
}
