import escapeHTML from 'escape-html'
import { sanitizeUrl } from 'payload/shared'

import type { HTMLConverter } from '../types.js'

import { replaceDoubleCurlys } from '../../replaceDoubleCurlys.js'
import { convertLexicalNodesToHTML } from '../serializeLexical.js'

const getInternalHref = ({
  baseURL,
  frontendURL,
}: {
  baseURL: string
  frontendURL: unknown
}): string => {
  if (typeof frontendURL !== 'string') {
    return ''
  }

  return baseURL ? new URL(frontendURL, baseURL).href : frontendURL
}

export const createLinkHTMLConverter = ({ baseURL }: { baseURL: string }): HTMLConverter => ({
  async converter({ converters, node, parent, submissionData }) {
    const childrenText = await convertLexicalNodesToHTML({
      converters,
      lexicalNodes: node.children,
      parent: {
        ...node,
        parent,
      },
      submissionData,
    })

    let href: string =
      node.fields.linkType === 'custom'
        ? (node.fields.url ?? '')
        : getInternalHref({ baseURL, frontendURL: node.fields.doc?.frontendURL })

    if (submissionData) {
      // The complete URL is sanitized and escaped below.
      href = replaceDoubleCurlys(href, submissionData, { escapeValues: false })
    }

    const safeHref = escapeHTML(sanitizeUrl(href))

    return `<a href="${safeHref}"${node.fields.newTab ? ' rel="noopener noreferrer" target="_blank"' : ''}>${childrenText}</a>`
  },
  nodeTypes: ['autolink', 'link'],
})

export const LinkHTMLConverter: HTMLConverter = createLinkHTMLConverter({ baseURL: '' })
