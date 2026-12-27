import test from 'node:test'
import assert from 'node:assert/strict'
import { dependencyFocus } from '../src/dependencyFocus'

const link = (source: string, target: string) => ({ id: source + ':' + target, source, target })
const graph = [
  link('domain', 'project'), link('project', 'db'), link('project', 'service'),
  link('db', 'billing'), link('other', 'db'), link('other', 'other-service'),
  link('other-service', 'billing'), link('unrelated', 'unrelated-billing'),
]
const nodes = ['domain', 'project', 'db', 'service', 'billing', 'other', 'other-service', 'unrelated', 'unrelated-billing']

test('focus follows directed ancestors and descendants, not alternating through shared dependencies', () => {
  const focus = dependencyFocus(nodes, graph, 'project')!
  assert.deepEqual([...focus.nodes].sort(), ['billing', 'db', 'domain', 'project', 'service'])
  assert.deepEqual([...focus.edges].sort(), ['db:billing', 'domain:project', 'project:db', 'project:service'])
})

test('focus on a shared service includes every upstream project and its own downstream chain, not their sibling branches', () => {
  const focus = dependencyFocus(nodes, graph, 'db')!
  assert.deepEqual([...focus.nodes].sort(), ['billing', 'db', 'domain', 'other', 'project'])
  assert.deepEqual([...focus.edges].sort(), ['db:billing', 'domain:project', 'other:db', 'project:db'])
})

test('cycles, parallel edges, self links and stale endpoint references do not break focus', () => {
  const cyclic = [
    link('a', 'b'), link('b', 'a'), link('b', 'b'),
    { ...link('a', 'b'), id: 'parallel' },
    link('missing', 'a'), link('b', 'missing'),
  ]
  const focus = dependencyFocus(['a', 'b', 'c'], cyclic, 'a')!
  assert.deepEqual([...focus.nodes].sort(), ['a', 'b'])
  assert.deepEqual([...focus.edges].sort(), ['a:b', 'b:a', 'b:b', 'parallel'])
  assert.deepEqual(dependencyFocus(['a', 'b', 'c'], cyclic, 'c'), { nodes: new Set(['c']), edges: new Set() })
  assert.equal(dependencyFocus(['a', 'b', 'c'], cyclic, 'missing'), null)
})

test('long chains are traversed iteratively without recursion limits', () => {
  const ids = Array.from({ length: 20_000 }, (_, index) => String(index))
  const links = ids.slice(1).map((id, index) => link(ids[index], id))
  const focus = dependencyFocus(ids, links, '10000')!
  assert.equal(focus.nodes.size, ids.length)
  assert.equal(focus.edges.size, links.length)
})
