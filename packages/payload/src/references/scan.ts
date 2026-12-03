import type { Field, TabAsField } from '../fields/config/types.js'
import type { JsonObject, PayloadRequest } from '../types/index.js'
import type { ReferenceLocator, ReferenceOccurrence } from './types.js'

import { fieldShouldBeLocalized } from '../fields/config/types.js'
import { toWords } from '../utilities/formatLabels.js'
import { getTranslatedLabel } from '../utilities/getTranslatedLabel.js'
import { referenceHash, referenceTargetKey } from './keys.js'

type Location = {
  fieldLabels?: string[]
  schema: string[]
} & Pick<ReferenceLocator, 'anchors' | 'locale' | 'localeIndex' | 'path'>

type Work = { data: JsonObject; fields: (Field | TabAsField)[] } & Location

const isRecord = (value: unknown): value is JsonObject =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

export function* iterateReferences({
  data,
  fields,
  includeFieldLabels = false,
  req,
  targets,
}: {
  data: JsonObject
  fields: (Field | TabAsField)[]
  includeFieldLabels?: boolean
  req: PayloadRequest
  targets: Set<string>
}) {
  function record({
    collection,
    location,
    polymorphic,
    relationTo,
    value,
  }: {
    collection: string
    location: Location
    polymorphic: boolean
    relationTo: string[]
    value: unknown
  }) {
    if (!targets.has(collection)) {
      return
    }
    const id = isRecord(value) ? value.id : value
    if (typeof id !== 'number' && typeof id !== 'string') {
      return
    }
    const { anchors, locale, localeIndex, path, schema } = location
    const locator: ReferenceLocator = {
      anchors,
      ...(locale ? { locale, localeIndex } : {}),
      path,
      polymorphic,
      relationTo,
      version: 1,
    }
    const identity = path.map((part, index) => {
      const anchor = anchors.find((item) => item.index === index)
      return anchor ? { id: anchor.id } : part
    })
    return {
      ...(location.fieldLabels ? { fieldLabels: location.fieldLabels } : {}),
      ...(locale ? { locale } : {}),
      locator,
      occurrenceKey: referenceHash([1, identity]),
      schemaPath: schema.join('.'),
      targetCollection: collection,
      targetID: id,
      targetKey: referenceTargetKey({ id, collection }),
    }
  }

  function* scanValue(
    field: Field | TabAsField,
    value: unknown,
    location: Location,
  ): Generator<({ fieldLabels?: string[] } & ReferenceOccurrence) | Work> {
    if (value === undefined || value === null) {
      return
    }
    switch (field.type) {
      case 'array':
      case 'blocks':
        if (Array.isArray(value)) {
          for (const [index, row] of value.entries()) {
            if (!isRecord(row)) {
              continue
            }
            const block =
              field.type === 'blocks'
                ? field.blocks.find(
                    (item) => (typeof item === 'string' ? item : item.slug) === row.blockType,
                  )
                : undefined
            const blockConfig = typeof block === 'string' ? req.payload.blocks[block] : block
            const rowFields = field.type === 'array' ? field.fields : blockConfig?.fields
            if (rowFields) {
              yield {
                ...location,
                anchors:
                  row.id == null
                    ? location.anchors
                    : [...location.anchors, { id: row.id, index: location.path.length }],
                data: row,
                fieldLabels:
                  location.fieldLabels && blockConfig
                    ? [
                        ...location.fieldLabels,
                        getTranslatedLabel(blockConfig.labels?.singular, req.i18n) ||
                          toWords(blockConfig.slug),
                      ]
                    : location.fieldLabels,
                fields: rowFields,
                path: [...location.path, index],
                schema:
                  field.type === 'blocks' ? [...location.schema, row.blockType] : location.schema,
              }
            }
          }
        }
        break
      case 'collapsible':
      case 'group':
      case 'row':
      case 'tab':
        if (isRecord(value)) {
          yield { ...location, data: value, fields: field.fields }
        }
        break
      case 'relationship':
      case 'upload': {
        const polymorphic = Array.isArray(field.relationTo)
        const relationTo = Array.isArray(field.relationTo) ? field.relationTo : [field.relationTo]
        const values = Array.isArray(value) ? value : [value]
        for (const [index, entry] of values.entries()) {
          const path = Array.isArray(value) ? [...location.path, index] : location.path
          const collection = polymorphic && isRecord(entry) ? entry.relationTo : relationTo[0]
          if (collection && relationTo.includes(collection)) {
            const occurrence = record({
              collection,
              location: { ...location, path: polymorphic ? [...path, 'value'] : path },
              polymorphic,
              relationTo,
              value: polymorphic ? entry?.value : entry,
            })
            if (occurrence) {
              yield occurrence
            }
          }
        }
        break
      }
      case 'richText': {
        const editor = field.editor
        if (typeof editor !== 'object' || !editor.getReferenceNodes || !isRecord(value)) {
          break
        }
        for (const node of editor.getReferenceNodes({ req, value })) {
          const nodeLocation = {
            ...location,
            anchors: [
              ...location.anchors,
              ...node.anchors.map(({ id, index }) => ({ id, index: index + location.path.length })),
            ],
            path: [...location.path, ...node.path],
          }
          if (node.relationship) {
            const occurrence = record({
              collection: node.relationship.collection,
              location: {
                ...nodeLocation,
                fieldLabels:
                  nodeLocation.fieldLabels && node.relationship.getLabel
                    ? [...nodeLocation.fieldLabels, node.relationship.getLabel()]
                    : nodeLocation.fieldLabels,
                path: [...nodeLocation.path, 'value'],
              },
              polymorphic: true,
              relationTo: node.relationship.relationTo,
              value: node.relationship.value,
            })
            if (occurrence) {
              yield occurrence
            }
          }
          if (node.fields && node.data) {
            yield {
              ...nodeLocation,
              data: node.data,
              fields: node.fields,
              path: [...nodeLocation.path, ...node.dataPath],
            }
          }
        }
        break
      }
      case 'tabs':
        if (isRecord(value)) {
          yield {
            ...location,
            data: value,
            fields: field.tabs.map((tab) => ({ ...tab, type: 'tab' })),
          }
        }
        break
    }
  }

  function* visit({ anchors, data, fieldLabels, fields, locale, localeIndex, path, schema }: Work) {
    for (const field of fields) {
      if (field.type === 'join' || field.type === 'ui' || ('virtual' in field && field.virtual)) {
        continue
      }
      const name = 'name' in field ? field.name : undefined
      const value = name ? data[name] : data
      const location = {
        anchors,
        fieldLabels:
          fieldLabels && name
            ? [
                ...fieldLabels,
                getTranslatedLabel(('label' in field && field.label) || undefined, req.i18n) ||
                  toWords(name),
              ]
            : fieldLabels,
        locale,
        localeIndex,
        path: name ? [...path, name] : path,
        schema: name ? [...schema, name] : schema,
      }
      if (
        req.payload.config.localization &&
        fieldShouldBeLocalized({ field, parentIsLocalized: Boolean(locale) })
      ) {
        if (isRecord(value)) {
          for (const code of req.payload.config.localization.localeCodes) {
            yield* scanValue(field, value[code], {
              ...location,
              locale: code,
              localeIndex: location.path.length,
              path: [...location.path, code],
            })
          }
        }
      } else {
        yield* scanValue(field, value, location)
      }
    }
  }
  const pending = [
    visit({
      anchors: [],
      data,
      fieldLabels: includeFieldLabels ? [] : undefined,
      fields,
      path: [],
      schema: [],
    }),
  ]
  while (pending.length) {
    const next = pending[pending.length - 1]!.next()
    if (next.done) {
      pending.pop()
    } else if ('fields' in next.value) {
      pending.push(visit(next.value))
    } else {
      yield next.value
    }
  }
}

export function scanReferences(options: Parameters<typeof iterateReferences>[0]) {
  return Array.from(iterateReferences(options))
}
