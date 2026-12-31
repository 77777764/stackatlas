import type { Resource } from './model'

/**
 * Clone a non-project resource with a fresh ID and deduplicated copy name,
 * keeping all metadata fields intact.
 */
export function cloneResource(
  source: Exclude<Resource, { kind: 'project' }>,
  existingResources: readonly Resource[],
  copySuffix: string,
): Exclude<Resource, { kind: 'project' }> {
  const baseName = `${source.name}${copySuffix}`
  const existingNames = new Set(
    existingResources.filter((item) => item.kind === source.kind).map((item) => item.name),
  )
  let name = baseName
  let counter = 2
  while (existingNames.has(name)) {
    name = `${baseName} ${counter}`
    counter += 1
  }
  return {
    ...source,
    id: crypto.randomUUID(),
    name,
  }
}
