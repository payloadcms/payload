import type { SerializedLexicalNode } from 'lexical'

/**
 * Returns the serialized nodes nested directly under a node: its `children` plus any nodes
 * stored in Lexical named slots (`$slots`).
 *
 * Slot content is serialized under `$slots` instead of `children`, so tree walkers have to
 * visit both to reach every node.
 */
export function getSerializedNodeChildren(node: SerializedLexicalNode): SerializedLexicalNode[] {
  const nestedNodes: SerializedLexicalNode[] = []

  if ('children' in node && Array.isArray(node.children)) {
    for (const child of node.children as SerializedLexicalNode[]) {
      nestedNodes.push(child)
    }
  }

  if ('$slots' in node && node.$slots && typeof node.$slots === 'object') {
    for (const slotNode of Object.values(node.$slots)) {
      if (slotNode && typeof slotNode === 'object' && !Array.isArray(slotNode)) {
        nestedNodes.push(slotNode)
      }
    }
  }

  return nestedNodes
}
