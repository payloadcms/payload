import type { SerializedLexicalNode } from 'lexical'

import { getSerializedNodeChildren } from './getSerializedNodeChildren.js'

// Initialize both flattenedNodes and nodeIDMap
export const recurseNodeTree = ({
  flattenedNodes,
  nodeIDMap,
  nodes,
}: {
  flattenedNodes?: SerializedLexicalNode[]
  nodeIDMap?: {
    [key: string]: SerializedLexicalNode
  }
  nodes: SerializedLexicalNode[]
}): void => {
  if (!nodes?.length) {
    return
  }

  for (const node of nodes) {
    if (flattenedNodes) {
      flattenedNodes.push(node)
    }
    if (nodeIDMap) {
      if (node && 'id' in node && node.id) {
        nodeIDMap[node.id as string] = node
      } else if (
        'fields' in node &&
        typeof node.fields === 'object' &&
        node.fields &&
        'id' in node.fields &&
        node?.fields?.id
      ) {
        nodeIDMap[node.fields.id as string] = node
      }
    }

    const children = getSerializedNodeChildren(node)
    if (children.length) {
      recurseNodeTree({
        flattenedNodes,
        nodeIDMap,
        nodes: children,
      })
    }
  }
}
