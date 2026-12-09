import type { Payload } from 'payload'

import { createPayloadRequest } from 'payload'
import { expect } from 'vitest'

import { test } from '../__helpers/int/vitest.js'
import { richTextFieldsSlug } from './slugs.js'

function getEditor({ payload }: { payload: Payload }) {
  const field = payload.collections[richTextFieldsSlug]!.config.fields.find(
    (field) => 'name' in field && field.name === 'lexicalCustomFields',
  )
  if (field?.type !== 'richText' || !field.editor || typeof field.editor === 'function') {
    throw new Error('Missing configured Lexical editor')
  }
  return field.editor
}

test.suite('Stored Lexical fields', { config: './config.ts' }, () => {
  test('should yield the first stored block before reading the next node', async ({ payload }) => {
    const editor = getEditor({ payload })
    const req = await createPayloadRequest({ payload })
    const children = [
      { type: 'block', fields: { id: 'first', blockType: 'relationshipBlock' } },
      {
        type: 'paragraph',
        get children() {
          throw new Error('Read past the first block')
        },
      },
    ]

    const nodes = editor.getStoredSubFields!({ req, value: { root: { children } } })

    expect(nodes[Symbol.iterator]().next().value).toMatchObject({ id: 'first' })
  })

  test('should return the stored data and relationship field for each copy of a block', async ({
    payload,
  }) => {
    const editor = getEditor({ payload })
    const req = await createPayloadRequest({ payload })
    const first = { id: 'copied', blockType: 'relationshipBlock', rel: 'first' }
    const second = { ...first, rel: 'second' }
    const children = [
      { type: 'block', fields: first },
      { type: 'paragraph', children: [{ type: 'block', fields: second }] },
    ]

    const nodes = Array.from(editor.getStoredSubFields!({ req, value: { root: { children } } }))

    expect(nodes.map(({ id }) => id)).toEqual(['copied', 'copied'])
    expect(nodes[0]!.data).toBe(first)
    expect(nodes[1]!.data).toBe(second)
    for (const { fields } of nodes) {
      expect(fields).toContainEqual(expect.objectContaining({ name: 'rel', type: 'relationship' }))
    }
  })
})
