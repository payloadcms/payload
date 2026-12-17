/**
 * Code taken from https://github.com/facebook/lexical/blob/main/packages/lexical-markdown/src/MarkdownTransformers.ts#L357
 */

// Order of text transformers matters:
//
// - code should go first as it prevents any transformations inside

import type { TextMatchTransformer } from '@lexical/markdown'

import { $createTextNode } from 'lexical'

import { sanitizeUrl } from '../../lexical/utils/url.js'
import { getLinkedDocFrontendURL } from './getLinkedDocFrontendURL.js'
import { $createLinkNode, $isLinkNode, LinkNode } from './nodes/LinkNode.js'

// - then longer tags match (e.g. ** or __ should go before * or _)

const $replaceTransformer: TextMatchTransformer['replace'] = (textNode, match) => {
  const [, linkText, linkUrl] = match
  const linkNode = $createLinkNode({
    fields: {
      doc: null,
      linkType: 'custom',
      newTab: false,
      url: linkUrl,
    },
  })
  const linkTextNode = $createTextNode(linkText)
  linkTextNode.setFormat(textNode.getFormat())
  linkNode.append(linkTextNode)
  textNode.replace(linkNode)

  return linkTextNode
}

export const createPayloadLinkTransformer = (): TextMatchTransformer => ({
  type: 'text-match',
  dependencies: [LinkNode],
  export: (_node, exportChildren) => {
    if (!$isLinkNode(_node)) {
      return null
    }
    const node: LinkNode = _node
    const fields = node.getFields()

    let url: string

    if (fields.linkType === 'internal') {
      const frontendURL = getLinkedDocFrontendURL(fields.doc)

      if (frontendURL !== undefined) {
        url = sanitizeUrl(frontendURL ?? '')
      } else {
        // eslint-disable-next-line no-console
        console.warn(
          'Lexical → Markdown converter: found internal link without a frontend URL, so the link will have an empty href. Add generateFrontendURL to the linked collection, fetch the document with a depth of at least 1 (the default) and add frontendURL to its defaultPopulate if it has one',
        )
        url = ''
      }
    } else {
      url = sanitizeUrl(fields.url ?? '')
    }

    const textContent = exportChildren(node)
    return `[${textContent}](${url.replaceAll('(', '%28').replaceAll(')', '%29')})`
  },
  importRegExp: /(?<!!)\[([^[]+)\]\(([^()\s]+)(?:\s"((?:[^"]*\\")*[^"]*)"\s*)?\)/,
  regExp: /(?<!!)\[([^[]+)\]\(([^()\s]+)(?:\s"((?:[^"]*\\")*[^"]*)"\s*)?\)$/,
  replace: $replaceTransformer,
  trigger: ')',
})

export const PAYLOAD_LINK: TextMatchTransformer = createPayloadLinkTransformer()
