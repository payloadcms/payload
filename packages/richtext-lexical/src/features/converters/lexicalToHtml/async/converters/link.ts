import escapeHTML from 'escape-html'
import { sanitizeUrl } from 'payload/shared'

import type { SerializedAutoLinkNode, SerializedLinkNode } from '../../../../../types/nodeTypes.js'
import type { HTMLConvertersAsync } from '../types.js'

import { getLinkedDocFrontendURL } from '../../../../link/getLinkedDocFrontendURL.js'

export const LinkHTMLConverterAsync: (
  args?: Record<string, never>,
) => HTMLConvertersAsync<SerializedAutoLinkNode | SerializedLinkNode> = () => ({
  autolink: async ({ node, nodesToHTML, providedDirAttribute, providedStyleTag }) => {
    const children = (
      await nodesToHTML({
        nodes: node.children,
      })
    ).join('')

    const href = escapeHTML(sanitizeUrl(node.fields.url ?? ''))

    return `<a${providedDirAttribute}${providedStyleTag} href="${href}"${node.fields.newTab ? ' rel="noopener noreferrer" target="_blank"' : ''}>${children}</a>`
  },
  link: async ({ node, nodesToHTML, providedDirAttribute, providedStyleTag }) => {
    const children = (
      await nodesToHTML({
        nodes: node.children,
      })
    ).join('')

    let href: string = node.fields.url ?? ''
    if (node.fields.linkType === 'internal') {
      const frontendURL = getLinkedDocFrontendURL(node.fields.doc)

      if (frontendURL !== undefined) {
        href = frontendURL ?? '#'
      } else {
        // eslint-disable-next-line no-console
        console.error(
          'Lexical => HTML converter: Link converter: found internal link without a frontend URL. Add generateFrontendURL to the linked collection, fetch the document with a depth of at least 1 (the default) and add frontendURL to its defaultPopulate if it has one',
        )
        href = '#' // fallback
      }
    }

    const safeHref = escapeHTML(sanitizeUrl(href))

    return `<a${providedDirAttribute}${providedStyleTag} href="${safeHref}"${node.fields.newTab ? ' rel="noopener noreferrer" target="_blank"' : ''}>${children}</a>`
  },
})
