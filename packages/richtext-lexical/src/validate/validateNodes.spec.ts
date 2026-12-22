import type { SerializedLexicalNode } from 'lexical'

import { describe, expect, it, vi } from 'vitest'

import type { NodeValidation } from '../features/typesServer.js'

import { validateNodes } from './validateNodes.js'

const uploadValidation = vi.fn(({ node }: { node: SerializedLexicalNode }) => {
  return 'value' in node && node.value ? true : 'Upload is required.'
})

const nodeValidations = new Map<string, Array<NodeValidation>>([['upload', [uploadValidation]]])

const slotHost = (slotNodes: SerializedLexicalNode[]): SerializedLexicalNode =>
  ({
    $slots: {
      column1: {
        children: slotNodes,
        type: 'column',
        version: 1,
      },
    },
    children: [],
    type: 'columns',
    version: 1,
  }) as unknown as SerializedLexicalNode

describe('validateNodes', () => {
  it('should validate nodes stored in named slots', async () => {
    uploadValidation.mockClear()
    const invalidUpload = { type: 'upload', value: null, version: 1 } as SerializedLexicalNode

    const result = await validateNodes({
      nodeValidations,
      nodes: [slotHost([invalidUpload])],
      validation: {} as never,
    })

    expect(uploadValidation).toHaveBeenCalledTimes(1)
    expect(uploadValidation.mock.calls[0]![0].node).toBe(invalidUpload)
    expect(result).toBe('upload node failed to validate: Upload is required.')
  })

  it('should return true when nodes stored in named slots are valid', async () => {
    uploadValidation.mockClear()
    const validUpload = { type: 'upload', value: 854, version: 1 } as SerializedLexicalNode

    const result = await validateNodes({
      nodeValidations,
      nodes: [slotHost([validUpload])],
      validation: {} as never,
    })

    expect(uploadValidation).toHaveBeenCalledTimes(1)
    expect(result).toBe(true)
  })
})
