import type { SerializedAutoLinkNode, SerializedLinkNode } from '../../../../../types/nodeTypes.js'
import type { JSXConverters } from '../types.js'

import { getLinkedDocFrontendURL } from '../../../../link/getLinkedDocFrontendURL.js'

export const LinkJSXConverter: (
  args?: Record<string, never>,
) => JSXConverters<SerializedAutoLinkNode | SerializedLinkNode> = () => ({
  autolink: ({ node, nodesToJSX }) => {
    const children = nodesToJSX({
      nodes: node.children,
    })

    const rel: string | undefined = node.fields.newTab ? 'noopener noreferrer' : undefined
    const target: string | undefined = node.fields.newTab ? '_blank' : undefined

    return (
      <a href={node.fields.url} {...{ rel, target }}>
        {children}
      </a>
    )
  },
  link: ({ node, nodesToJSX }) => {
    const children = nodesToJSX({
      nodes: node.children,
    })

    const rel: string | undefined = node.fields.newTab ? 'noopener noreferrer' : undefined
    const target: string | undefined = node.fields.newTab ? '_blank' : undefined

    let href: string = node.fields.url ?? ''
    if (node.fields.linkType === 'internal') {
      const frontendURL = getLinkedDocFrontendURL(node.fields.doc)

      if (frontendURL !== undefined) {
        href = frontendURL ?? '#'
      } else {
        console.error(
          'Lexical => JSX converter: Link converter: found internal link without a frontend URL. Add generateFrontendURL to the linked collection, fetch the document with a depth of at least 1 (the default) and add frontendURL to its defaultPopulate if it has one',
        )
        href = '#' // fallback
      }
    }

    return (
      <a href={href} {...{ rel, target }}>
        {children}
      </a>
    )
  },
})
