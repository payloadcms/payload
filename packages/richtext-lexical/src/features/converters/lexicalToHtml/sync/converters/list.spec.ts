import { describe, expect, it } from 'vitest'

import type { DefaultTypedEditorState } from '../../../../../nodeTypes.js'
import { convertLexicalToHTMLAsync } from '../../async/index.js'
import { convertLexicalToHTML } from '../index.js'

const checklistData = {
  root: {
    type: 'root',
    direction: null,
    format: '',
    indent: 0,
    version: 1,
    children: [
      {
        type: 'list',
        listType: 'check',
        tag: 'ul',
        start: 1,
        direction: null,
        format: '',
        indent: 0,
        version: 1,
        children: [
          {
            type: 'listitem',
            checked: true,
            value: 1,
            direction: null,
            format: '',
            indent: 0,
            version: 1,
            children: [
              {
                type: 'text',
                text: 'Buy milk',
                format: 0,
                detail: 0,
                mode: 'normal',
                style: '',
                version: 1,
              },
            ],
          },
          {
            type: 'listitem',
            checked: false,
            value: 2,
            direction: null,
            format: '',
            indent: 0,
            version: 1,
            children: [
              {
                type: 'text',
                text: 'Call the bank',
                format: 0,
                detail: 0,
                mode: 'normal',
                style: '',
                version: 1,
              },
            ],
          },
        ],
      },
    ],
  },
} as unknown as DefaultTypedEditorState

function assertValidChecklistHtml(html: string) {
  expect(html).not.toContain('htmlFor=')
  expect(html).not.toContain('readOnly=')

  const inputMatches = [...html.matchAll(/<input([^>]+)>/g)]
  expect(inputMatches).toHaveLength(2)

  const labelMatches = [...html.matchAll(/<label\s+for="([^"]+)">([^<]+)<\/label>/g)]
  expect(labelMatches).toHaveLength(2)

  expect(inputMatches[0]![1]).toContain('checked')
  expect(inputMatches[0]![1]).toContain('disabled')
  expect(inputMatches[0]![1]).toContain(`id="${labelMatches[0]![1]}"`)
  expect(labelMatches[0]![2]).toBe('Buy milk')

  expect(inputMatches[1]![1]).not.toContain('checked')
  expect(inputMatches[1]![1]).toContain('disabled')
  expect(inputMatches[1]![1]).toContain(`id="${labelMatches[1]![1]}"`)
  expect(labelMatches[1]![2]).toBe('Call the bank')
}

describe('ListHTMLConverter - checklist HTML attributes', () => {
  it('renders valid for and disabled attributes in sync converter', () => {
    const html = convertLexicalToHTML({ data: checklistData })
    assertValidChecklistHtml(html)
  })

  it('renders valid for and disabled attributes in async converter', async () => {
    const html = await convertLexicalToHTMLAsync({ data: checklistData })
    assertValidChecklistHtml(html)
  })
})
