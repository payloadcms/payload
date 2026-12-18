import type { SerializedEditorState, SerializedLexicalNode } from 'lexical'
import type { PayloadRequest } from 'payload'

import { generateFrontendURL } from 'payload'

import type { SerializedLinkNode } from './schema.js'

import { recurseNodeTree } from '../../../utilities/recurseNodeTree.js'

/**
 * Returns `req` with its own locale. Populations share one `req` and each find writes its locale
 * to it, so after a `locale: 'all'` read `req.locale` can belong to another locale. Uses a Proxy
 * so the native `Request` accessors and methods keep working and writes never reach the shared `req`.
 */
const withLocale = (req: PayloadRequest, locale: string): PayloadRequest => {
  const overrides: Record<PropertyKey, unknown> = { locale }

  return new Proxy(req, {
    get: (target, prop) => {
      if (Object.hasOwn(overrides, prop)) {
        return overrides[prop]
      }

      const value: unknown = Reflect.get(target, prop, target)

      return typeof value === 'function' ? value.bind(target) : value
    },
    set: (_target, prop, value) => {
      overrides[prop] = value
      return true
    },
  })
}

export const attachFrontendURL = async ({
  locale,
  node,
  req,
}: {
  locale?: string
  node: SerializedLinkNode
  req: PayloadRequest
}): Promise<void> => {
  const doc = node.fields?.doc

  if (
    node.fields?.linkType !== 'internal' ||
    !doc?.value ||
    typeof doc.value !== 'object' ||
    !req.payload.collections[doc.relationTo]?.config.generateFrontendURL
  ) {
    return
  }

  doc.frontendURL = await generateFrontendURL({
    collection: doc.relationTo,
    doc: doc.value,
    payload: req.payload,
    req: locale ? withLocale(req, locale) : req,
  })
}

export const stripFrontendURLs = ({
  value,
}: {
  value?: null | SerializedEditorState
}): null | SerializedEditorState | undefined => {
  const flattenedNodes: SerializedLexicalNode[] = []

  recurseNodeTree({ flattenedNodes, nodes: value?.root?.children ?? [] })

  for (const node of flattenedNodes) {
    if (node.type === 'link') {
      delete (node as SerializedLinkNode).fields?.doc?.frontendURL
    }
  }

  return value
}
