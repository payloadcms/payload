import type { SerializedLexicalNode } from 'lexical'

import { describe, expect, it } from 'vitest'

import { recurseNodes, recurseNodesAsync } from './forEachNodeRecursively.js'

const textNode = (text: string): SerializedLexicalNode =>
  ({ text, type: 'text', version: 1 }) as unknown as SerializedLexicalNode

const slotHostNode = (): SerializedLexicalNode =>
  ({
    $slots: {
      column1: {
        children: [
          {
            children: [textNode('inside slot')],
            type: 'paragraph',
            version: 1,
          },
        ],
        type: 'column',
        version: 1,
      },
    },
    children: [],
    type: 'columns',
    version: 1,
  }) as unknown as SerializedLexicalNode

describe('recurseNodes', () => {
  it('should visit nodes stored in named slots', () => {
    const visited: SerializedLexicalNode[] = []

    recurseNodes({
      callback: (node) => visited.push(node),
      nodes: [slotHostNode()],
    })

    expect(visited.map((node) => node.type)).toEqual(['columns', 'column', 'paragraph', 'text'])
  })

  it('should visit slots nested inside other slots and on nodes without children', () => {
    const innerUpload = { type: 'upload', value: 854, version: 1 }
    const outerDecorator = {
      $slots: {
        panel: {
          $slots: {
            upload: innerUpload,
          },
          type: 'panel',
          version: 1,
        },
      },
      type: 'decorator',
      version: 1,
    }
    const visited: SerializedLexicalNode[] = []

    recurseNodes({
      callback: (node) => visited.push(node),
      nodes: [outerDecorator as unknown as SerializedLexicalNode],
    })

    expect(visited).toEqual([
      outerDecorator,
      outerDecorator.$slots.panel,
      outerDecorator.$slots.panel.$slots.upload,
    ])
  })

  it('should ignore empty and non-object slot values', () => {
    const nodeWithInvalidSlots = {
      $slots: {
        empty: null,
        list: [],
        valid: textNode('valid'),
      },
      children: [],
      type: 'host',
      version: 1,
    }

    const visited: SerializedLexicalNode[] = []

    recurseNodes({
      callback: (node) => visited.push(node),
      nodes: [nodeWithInvalidSlots as unknown as SerializedLexicalNode],
    })

    expect(visited.map((node) => node.type)).toEqual(['host', 'text'])
  })
})

describe('recurseNodesAsync', () => {
  it('should visit and await nodes stored in named slots', async () => {
    const visited: SerializedLexicalNode[] = []

    await recurseNodesAsync({
      callback: async (node) => {
        await Promise.resolve()
        visited.push(node)
      },
      nodes: [slotHostNode()],
    })

    expect(visited.map((node) => node.type)).toEqual(['columns', 'column', 'paragraph', 'text'])
  })
})
