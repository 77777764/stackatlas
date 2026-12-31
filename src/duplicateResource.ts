import { resourceNameLimit, type Resource } from './model'

/** Clone one canvas node, retaining its metadata and outgoing links. */
export function cloneResource(source: Resource, existingResources: readonly Resource[], copySuffix: string): Resource {
  const isDomain = source.kind === 'domain'
  const names = new Set(existingResources.filter(item => item.kind === source.kind)
    .map(item => isDomain ? item.name.toLowerCase() : item.name))

  for (let index = 1; ; index++) {
    let name: string
    if (isDomain) {
      const suffix = index === 1 ? '-copy' : `-copy-${index}`
      const label = source.name.split('.')[0].toLowerCase().slice(0, 63 - suffix.length)
      name = `${label}${suffix}.example`
    } else {
      const suffix = index === 1 ? copySuffix : `${copySuffix} ${index}`
      const prefix = source.name.slice(0, resourceNameLimit - suffix.length).replace(/[\uD800-\uDBFF]$/, '').trimEnd()
      name = prefix + suffix
    }
    if (!names.has(name)) return { ...source, id: crypto.randomUUID(), name }
  }
}
