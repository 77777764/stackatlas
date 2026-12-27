type Connection = { id: string; source: string; target: string }

export function dependencyFocus(nodeIds: Iterable<string>, connections: readonly Connection[], anchor: string) {
  const known = new Set(nodeIds)
  if (!known.has(anchor)) return null
  const inbound = new Map<string, Connection[]>()
  const outbound = new Map<string, Connection[]>()
  function add(map: Map<string, Connection[]>, node: string, connection: Connection) {
    const list = map.get(node)
    if (list) list.push(connection)
    else map.set(node, [connection])
  }
  for (const connection of connections) {
    if (!known.has(connection.source) || !known.has(connection.target)) continue
    add(outbound, connection.source, connection)
    add(inbound, connection.target, connection)
  }

  const nodes = new Set([anchor])
  const edges = new Set<string>()
  // Traverse each direction separately; a shared dependency must not pull in sibling projects.
  function visit(map: Map<string, Connection[]>, next: 'source' | 'target') {
    const seen = new Set([anchor])
    const queue = [anchor]
    for (let index = 0; index < queue.length; index++) {
      for (const connection of map.get(queue[index]) ?? []) {
        edges.add(connection.id)
        const node = connection[next]
        nodes.add(node)
        if (!seen.has(node)) {
          seen.add(node)
          queue.push(node)
        }
      }
    }
  }
  visit(inbound, 'source')
  visit(outbound, 'target')
  return { nodes, edges }
}
