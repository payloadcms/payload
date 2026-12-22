import type { SerializedLexicalNode } from 'lexical'

import { getSerializedNodeChildren } from './getSerializedNodeChildren.js'

export function recurseNodes({
  callback,
  nodes,
}: {
  callback: (node: SerializedLexicalNode) => void
  nodes: SerializedLexicalNode[]
}) {
  for (const node of nodes) {
    callback(node)

    const children = getSerializedNodeChildren(node)
    if (children.length) {
      recurseNodes({ callback, nodes: children })
    }
  }
}

export async function recurseNodesAsync({
  callback,
  nodes,
}: {
  callback: (node: SerializedLexicalNode) => Promise<void>
  nodes: SerializedLexicalNode[]
}) {
  for (const node of nodes) {
    await callback(node)

    const children = getSerializedNodeChildren(node)
    if (children.length) {
      await recurseNodesAsync({ callback, nodes: children })
    }
  }
}
