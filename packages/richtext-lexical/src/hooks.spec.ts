import type { SerializedEditorState } from 'lexical'

import { describe, expect, it } from 'vitest'

import type { SanitizedServerEditorConfig } from './lexical/config/types.js'

import { getLexicalHooks } from './hooks.js'

const editorState = (text: string) =>
  ({
    root: {
      type: 'root',
      children: [{ type: 'text', text, version: 1 }],
      direction: null,
      format: '',
      indent: 0,
      version: 1,
    },
  }) as unknown as SerializedEditorState

describe('getLexicalHooks', () => {
  it('passes each feature beforeChange hook the value returned by the previous one', async () => {
    const replaced = editorState('replaced')
    const received: unknown[] = []

    const editorConfig = {
      features: {
        getSubFields: new Map(),
        hooks: {
          beforeChange: [
            () => replaced,
            ({ value }: { value: unknown }) => {
              received.push(value)
              return value
            },
          ],
        },
        nodeHooks: {},
      },
    } as unknown as SanitizedServerEditorConfig

    const [beforeChange] = getLexicalHooks({ editorConfig }).beforeChange!
    const result = await beforeChange!({
      value: editorState('original'),
    } as never)

    expect(received).toEqual([replaced])
    expect(result).toBe(replaced)
  })

  it('runs afterRead node hooks for nodes stored in named slots', async () => {
    const slotUpload = { relationTo: 'media', type: 'upload', value: 854, version: 1 }
    const value = {
      root: {
        children: [
          {
            $slots: {
              column1: {
                children: [slotUpload],
                type: 'column',
                version: 1,
              },
            },
            children: [],
            type: 'columns',
            version: 1,
          },
        ],
        type: 'root',
        version: 1,
      },
    } as unknown as SerializedEditorState
    const hookedNodes: unknown[] = []

    const editorConfig = {
      features: {
        getSubFields: new Map(),
        hooks: {},
        nodeHooks: {
          afterRead: new Map([
            [
              'upload',
              [
                ({ node }: { node: unknown }) => {
                  hookedNodes.push(node)
                  return node
                },
              ],
            ],
          ]),
        },
      },
    } as unknown as SanitizedServerEditorConfig

    const [afterRead] = getLexicalHooks({ editorConfig }).afterRead!
    await afterRead!({ value } as never)

    expect(hookedNodes).toEqual([slotUpload])
  })
})
