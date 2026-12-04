import type { DefaultTranslationKeys, TFunction } from '@payloadcms/translations'
import type { SerializedEditorState, SerializedLexicalNode } from 'lexical'
import type { JsonObject, PayloadRequest } from 'payload'

import type { SanitizedServerEditorConfig } from '../lexical/config/types.js'

// Feature translations are registered by the Lexical adapter on this request.
type ReferenceTranslationKey = `lexical:${'relationship' | 'upload'}:label` | DefaultTranslationKeys

type Entry = {
  anchors: { id: number | string; index: number }[]
  node: JsonObject & SerializedLexicalNode
  path: (number | string)[]
}

export function* getReferenceNodes({
  editorConfig,
  req,
  value,
}: {
  editorConfig: SanitizedServerEditorConfig
  req: PayloadRequest
  value: SerializedEditorState
}) {
  const translate = req.t as TFunction<ReferenceTranslationKey>
  const pending: Entry[] = []
  if (value.root) {
    pending.push({ anchors: [], node: value.root, path: ['root'] })
  }

  while (pending.length) {
    const { anchors, node, path } = pending.pop()!
    const { type } = node
    const relationTo: string[] | undefined =
      type === 'upload' || type === 'relationship'
        ? editorConfig.resolvedFeatureMap.get(type)?.sanitizedServerFeatureProps
            ?.enabledCollectionSlugs
        : undefined
    const relationship = relationTo?.includes(node.relationTo)
      ? {
          collection: node.relationTo as string,
          getLabel: () =>
            translate(type === 'upload' ? 'lexical:upload:label' : 'lexical:relationship:label'),
          relationTo,
          value: node.value,
        }
      : undefined
    const fields = editorConfig.features.getSubFields?.get(type)?.({ node, req }) ?? undefined
    const data = fields && editorConfig.features.getSubFieldsData?.get(type)?.({ node, req })
    // Locate the configured subfields on the actual node, including custom node layouts.
    const dataKey = data && Object.keys(node).find((key) => node[key] === data)
    if (relationship || dataKey !== undefined || data === node) {
      yield {
        anchors,
        data,
        dataPath: dataKey === undefined ? [] : [dataKey],
        fields,
        path,
        relationship,
      }
    }

    if (Array.isArray(node.children)) {
      // Push in reverse so the next child popped is the first one in the editor.
      for (let index = node.children.length - 1; index >= 0; index--) {
        const child: Entry['node'] = node.children[index]
        if (child && typeof child.type === 'string') {
          const id = child.id ?? child.fields?.id
          pending.push({
            anchors:
              typeof id === 'number' || typeof id === 'string'
                ? [...anchors, { id, index: path.length + 1 }]
                : anchors,
            node: child,
            path: [...path, 'children', index],
          })
        }
      }
    }
  }
}
