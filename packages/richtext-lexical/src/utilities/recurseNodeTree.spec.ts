import type { SerializedLexicalNode } from 'lexical'

import { describe, expect, it } from 'vitest'

import { recurseNodeTree } from './recurseNodeTree.js'

describe('recurseNodeTree', () => {
  it('should flatten nodes stored in named slots', () => {
    const uploadNode = { id: 'upload-1', type: 'upload', value: 854, version: 1 }
    const nodes = [
      {
        $slots: {
          column1: {
            children: [uploadNode],
            type: 'column',
            version: 1,
          },
        },
        children: [{ id: 'paragraph-1', type: 'paragraph', version: 1 }],
        type: 'columns',
        version: 1,
      },
    ] as unknown as SerializedLexicalNode[]
    const flattenedNodes: SerializedLexicalNode[] = []

    recurseNodeTree({ flattenedNodes, nodes })

    expect(flattenedNodes.map((node) => node.type)).toEqual([
      'columns',
      'paragraph',
      'column',
      'upload',
    ])
    expect(flattenedNodes).toContain(uploadNode)
  })

  it('should index nodes stored in named slots by id', () => {
    const uploadNode = { id: 'upload-1', type: 'upload', value: 854, version: 1 }
    const blockNode = { fields: { id: 'block-1' }, type: 'block', version: 1 }
    const nodes = [
      {
        $slots: {
          column1: {
            children: [uploadNode, blockNode],
            type: 'column',
            version: 1,
          },
        },
        children: [],
        type: 'columns',
        version: 1,
      },
    ] as unknown as SerializedLexicalNode[]
    const nodeIDMap: Record<string, SerializedLexicalNode> = {}

    recurseNodeTree({ nodeIDMap, nodes })

    expect(Object.keys(nodeIDMap)).toEqual(['upload-1', 'block-1'])
    expect(nodeIDMap['upload-1']).toBe(uploadNode)
    expect(nodeIDMap['block-1']).toBe(blockNode)
  })
})
