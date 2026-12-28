import { createHeadlessEditor } from '@lexical/headless'
import { $createParagraphNode, $createTextNode, $getRoot } from 'lexical'
import { describe, expect, it } from 'vitest'

import { $convertToMarkdownString } from '@lexical/markdown'
import { AutoLinkNode } from './nodes/AutoLinkNode.js'
import { $createLinkNode, LinkNode } from './nodes/LinkNode.js'
import { PAYLOAD_LINK, createPayloadLinkTransformer } from './markdownTransformer.js'

function createEditor() {
  return createHeadlessEditor({ nodes: [LinkNode, AutoLinkNode] })
}

function toMarkdown(setupFn: () => void, transformer = PAYLOAD_LINK): string {
  const editor = createEditor()
  editor.update(setupFn, { discrete: true })
  let markdown = ''
  editor.getEditorState().read(() => {
    markdown = $convertToMarkdownString([transformer])
  })
  return markdown
}

describe('createPayloadLinkTransformer', () => {
  describe('custom links', () => {
    it('should export a custom link with its url', () => {
      const markdown = toMarkdown(() => {
        const link = $createLinkNode({
          fields: { linkType: 'custom', url: 'https://payloadcms.com', newTab: false, doc: null },
        })
        link.append($createTextNode('Payload'))
        $getRoot().append($createParagraphNode().append(link))
      })

      expect(markdown).toBe('[Payload](https://payloadcms.com)')
    })

    it('should export a custom link that opens in a new tab', () => {
      // newTab is a Payload field — markdown has no equivalent, so it is intentionally dropped
      const markdown = toMarkdown(() => {
        const link = $createLinkNode({
          fields: { linkType: 'custom', url: 'https://payloadcms.com', newTab: true, doc: null },
        })
        link.append($createTextNode('Payload'))
        $getRoot().append($createParagraphNode().append(link))
      })

      expect(markdown).toBe('[Payload](https://payloadcms.com)')
    })

    it('should produce an empty href when url is null or undefined', () => {
      const markdownNull = toMarkdown(() => {
        const link = $createLinkNode({
          fields: { linkType: 'custom', url: null as unknown as string, newTab: false, doc: null },
        })
        link.append($createTextNode('Broken'))
        $getRoot().append($createParagraphNode().append(link))
      })

      const markdownUndefined = toMarkdown(() => {
        const link = $createLinkNode({
          fields: { linkType: 'custom', newTab: false, doc: null },
        })
        link.append($createTextNode('Broken'))
        $getRoot().append($createParagraphNode().append(link))
      })

      expect(markdownNull).toBe('[Broken]()')
      expect(markdownUndefined).toBe('[Broken]()')
    })
  })

  describe('internal links', () => {
    it('should export an empty href when the link has no frontend URL', () => {
      const markdown = toMarkdown(() => {
        const link = $createLinkNode({
          fields: {
            linkType: 'internal',
            doc: { relationTo: 'pages', value: { id: '1', slug: 'about' } },
            newTab: false,
          },
        })
        link.append($createTextNode('About'))
        $getRoot().append($createParagraphNode().append(link))
      })

      expect(markdown).toBe('[About]()')
    })

    it('should export the frontend URL of internal links', () => {
      const markdown = toMarkdown(() => {
        const link = $createLinkNode({
          fields: {
            linkType: 'internal',
            doc: { relationTo: 'pages', value: { id: '1', frontendURL: '/about', slug: 'about' } },
            newTab: false,
          },
        })
        link.append($createTextNode('About'))
        $getRoot().append($createParagraphNode().append(link))
      })

      expect(markdown).toBe('[About](/about)')
    })
  })

  describe('PAYLOAD_LINK (static export)', () => {
    it('should behave identically to createPayloadLinkTransformer() with no args', () => {
      const setup = () => {
        const link = $createLinkNode({
          fields: { linkType: 'custom', url: 'https://example.com', newTab: false, doc: null },
        })
        link.append($createTextNode('Example'))
        $getRoot().append($createParagraphNode().append(link))
      }

      const fromStatic = toMarkdown(setup, PAYLOAD_LINK)
      const fromFactory = toMarkdown(setup, createPayloadLinkTransformer())

      expect(fromStatic).toBe(fromFactory)
      expect(fromStatic).toBe('[Example](https://example.com)')
    })
  })
})
