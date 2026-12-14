import { isDeepStrictEqual } from 'node:util'

import type { RichTextAdapter } from '../admin/RichText.js'
import type { Field, Tab } from '../fields/config/types.js'
import type { SanitizedConfig } from '../index.js'
import type { JsonObject, PayloadRequest } from '../types/index.js'

import { fieldShouldBeLocalized } from '../fields/config/types.js'
import { deepCopyObjectSimple } from './deepCopyObject.js'
import { getLocalizationSource } from './getLocalizationSource.js'

type Args = {
  configBlockReferences: SanitizedConfig['blocks']
  docWithLocales: JsonObject
  fields: Field[]
  locale: string
  parentIsLocalized?: boolean
  req?: PayloadRequest
}

const localizedEditorFieldsByConfig = new WeakMap<
  SanitizedConfig,
  WeakMap<RichTextAdapter, boolean>
>()

type StoredFieldContainer = { data: JsonObject; id?: number | string }
type ProjectedFieldContainers = Map<JsonObject, StoredFieldContainer['id']>

const projectedEditorFields = new WeakMap<object, ProjectedFieldContainers>()
const noProjectedFields: ProjectedFieldContainers = new Map()

/**
 * Returns a copy of locale-keyed data flattened to one locale and converts field storage
 * representations needed by validators, without running after-read hooks, access control,
 * sanitization, or population.
 */
export function flattenDataByLocale(args: Args): JsonObject {
  return deepCopyObjectSimple(projectDataByLocale(args))
}

/** Read-only locale view. Unchanged values, including rich text, share storage with the source. */
export function projectDataByLocale({
  configBlockReferences,
  docWithLocales,
  fields,
  locale,
  parentIsLocalized = false,
  req,
}: Args): JsonObject {
  function project(
    source: JsonObject,
    fields: (Field | Tab)[],
    parentIsLocalized: boolean,
    result = source,
  ): JsonObject {
    for (const field of fields) {
      if ('type' in field && field.type === 'ui') {
        continue
      }
      if (!('name' in field) || !field.name) {
        if ('fields' in field) {
          result = project(source, field.fields, parentIsLocalized, result)
        } else if ('tabs' in field) {
          result = project(source, field.tabs, parentIsLocalized, result)
        }
        continue
      }
      const original = source[field.name]
      const isLocalized = parentIsLocalized || Boolean(field.localized)
      let value = fieldShouldBeLocalized({ field, parentIsLocalized })
        ? getLocaleValue({ locale, value: original })
        : original

      if ('type' in field && (field.type === 'array' || field.type === 'blocks')) {
        if (Array.isArray(value)) {
          let rows = value
          for (const [i, row] of value.entries()) {
            if (!row || typeof row !== 'object') {
              continue
            }
            const block =
              field.type === 'blocks'
                ? field.blocks.find(
                    (block) => (typeof block === 'string' ? block : block.slug) === row.blockType,
                  )
                : undefined
            const rowFields =
              field.type === 'array'
                ? field.fields
                : (typeof block === 'string'
                    ? configBlockReferences?.find(({ slug }) => slug === block)
                    : block
                  )?.fields
            if (!rowFields) {
              continue
            }
            const projected = project(row, rowFields, isLocalized)
            if (projected !== row) {
              if (rows === value) {
                rows = value.slice()
              }
              rows[i] = projected
            }
          }
          value = rows
        }
      } else if (
        'type' in field &&
        field.type === 'richText' &&
        !isLocalized &&
        req &&
        typeof field.editor === 'object' &&
        field.editor?.getStoredSubFields
      ) {
        value = projectStoredRichTextByLocale({ editor: field.editor, locale, req, value })
      } else if ('fields' in field && value && typeof value === 'object' && !Array.isArray(value)) {
        value = project(value, field.fields, isLocalized)
      } else if ('type' in field && field.type === 'point') {
        value = Array.isArray(value)
          ? value
          : Array.isArray(value?.coordinates) && value.coordinates.length === 2
            ? value.coordinates
            : undefined
      }
      if (value !== original) {
        if (result === source) {
          result = { ...source }
        }
        result[field.name] = value
      }
    }
    return result
  }

  return project(docWithLocales, fields, parentIsLocalized)
}

/** Flatten localized node fields while retaining the editor's serialized structure. */
export function projectStoredRichTextByLocale({
  editor,
  locale,
  req,
  value,
}: {
  editor: RichTextAdapter
  locale: string
  req: PayloadRequest
  value: JsonObject | null | undefined
}): JsonObject | null | undefined {
  if (
    !value ||
    !editor.getStoredSubFields ||
    !hasLocalizedEditorFields({ config: req.payload.config, editor })
  ) {
    return value
  }
  const replacements = new Map<JsonObject, StoredFieldContainer>()
  const read = editor.getStoredSubFieldContainers ?? editor.getStoredSubFields
  for (const { id, data, fields } of read.call(editor, { req, value })) {
    const projected = projectDataByLocale({
      configBlockReferences: req.payload.config.blocks,
      docWithLocales: data,
      fields,
      locale,
      req,
    })
    if (projected !== data) {
      replacements.set(data, { id, data: projected })
    }
  }
  if (!replacements.size) {
    projectedEditorFields.set(value, noProjectedFields)
    return value
  }

  const projectedFields: ProjectedFieldContainers = new Map()
  function replaceNodeData(source: JsonObject): JsonObject {
    const replacement = replacements.get(source)
    const projected = replacement?.data ?? source
    let result = projected
    for (const [key, child] of Object.entries(projected)) {
      if (child && typeof child === 'object') {
        const replaced = replaceNodeData(child)
        if (replaced !== child) {
          if (result === projected) {
            result = Array.isArray(projected) ? projected.slice() : { ...projected }
          }
          result[key] = replaced
        }
      }
    }
    if (replacement) {
      projectedFields.set(result, replacement.id)
    }
    return result
  }
  const result = replaceNodeData(value)
  projectedEditorFields.set(result, projectedFields)
  return result
}

/**
 * A read-only adapter can assemble field data from its own storage format. Embedded field
 * objects were projected with the editor value; detached views still contain stored locales.
 */
export function* getStoredEditorFieldsForValidation({
  editor,
  isLocalized,
  req,
  value,
}: {
  editor: RichTextAdapter
  isLocalized: boolean
  req: PayloadRequest
  value: JsonObject
}) {
  if (
    !editor.getStoredSubFields ||
    (!isLocalized && !hasLocalizedEditorFields({ config: req.payload.config, editor }))
  ) {
    return
  }
  let projectedFields = projectedEditorFields.get(value)
  let embedded: undefined | WeakSet<object>
  let matchesContainer: ReturnType<typeof createContainerMatcher> | undefined
  for (const node of editor.getStoredSubFields({ req, value })) {
    if (isLocalized || node.data === value || projectedFields?.has(node.data)) {
      yield node
      continue
    }
    const data = projectDataByLocale({
      configBlockReferences: req.payload.config.blocks,
      docWithLocales: node.data,
      fields: node.fields,
      locale: req.locale!,
      req,
    })
    if (data === node.data) {
      yield node
      continue
    }

    // A delegated validator can submit its own copy without the original projection's index.
    if (!projectedFields) {
      embedded ??= getEmbeddedObjects(value)
      if (embedded.has(node.data)) {
        yield node
        continue
      }
      projectedFields = new Map()
      const read = editor.getStoredSubFieldContainers ?? editor.getStoredSubFields
      for (const { id, data } of read.call(editor, { req, value })) {
        if (embedded.has(data)) {
          projectedFields.set(data, id)
        }
      }
      projectedEditorFields.set(value, projectedFields)
    }

    if (projectedFields.size) {
      matchesContainer ??= createContainerMatcher({ containers: projectedFields })
      if (matchesContainer(node)) {
        yield node
        continue
      }
    }
    yield { ...node, data }
  }
}

// A reader can return a deep copy of an already projected container. Compare its stored
// values only when flattening them again would change the validation input.
function createContainerMatcher({ containers }: { containers: ProjectedFieldContainers }) {
  const byID = new Map<number | string, JsonObject[]>()
  let byValue: Map<string, JsonObject[]> | undefined
  for (const [data, id] of containers) {
    if (id != null) {
      addContainer({ data, index: byID, key: id })
    }
    if (data.id != null && data.id !== id) {
      addContainer({ data, index: byID, key: data.id })
    }
  }
  return ({ id, data }: StoredFieldContainer): boolean => {
    const rowID = id ?? data.id
    let candidates: JsonObject[] | undefined
    if (rowID != null) {
      candidates = byID.get(rowID)
    } else {
      if (!byValue) {
        byValue = new Map()
        for (const stored of containers.keys()) {
          addContainer({ data: stored, index: byValue, key: getStoredValueKey({ value: stored }) })
        }
      }
      candidates = byValue.get(getStoredValueKey({ value: data }))
    }
    return Boolean(candidates?.some((stored) => isDeepStrictEqual(stored, data)))
  }
}

function addContainer<Key>({
  data,
  index,
  key,
}: {
  data: JsonObject
  index: Map<Key, JsonObject[]>
  key: Key
}) {
  const rows = index.get(key)
  if (rows) {
    rows.push(data)
  } else {
    index.set(key, [data])
  }
}

function getStoredValueKey({ value }: { value: unknown }): string {
  if (Array.isArray(value)) {
    return `[${value.map((item) => getStoredValueKey({ value: item })).join(',')}]`
  }
  if (value && typeof value === 'object') {
    const data = value as JsonObject
    const keys = Object.keys(data).sort()
    return `{${keys.map((key) => `${JSON.stringify(key)}:${getStoredValueKey({ value: data[key] })}`).join(',')}}`
  }
  return JSON.stringify(value) ?? 'undefined'
}

function getEmbeddedObjects(value: JsonObject): WeakSet<object> {
  const objects = new WeakSet<object>()
  function visit(value: JsonObject) {
    objects.add(value)
    for (const child of Object.values(value)) {
      if (child && typeof child === 'object' && !objects.has(child)) {
        visit(child)
      }
    }
  }
  visit(value)
  return objects
}

export function hasLocalizedEditorFields({
  config,
  editor,
}: {
  config: SanitizedConfig
  editor: RichTextAdapter
}): boolean {
  if (!editor.getSubFieldSchemas) {
    return true
  }
  let localizedEditorFields = localizedEditorFieldsByConfig.get(config)
  if (!localizedEditorFields) {
    localizedEditorFields = new WeakMap()
    localizedEditorFieldsByConfig.set(config, localizedEditorFields)
  }
  const cached = localizedEditorFields.get(editor)
  if (cached !== undefined) {
    return cached
  }
  for (const fields of editor.getSubFieldSchemas()) {
    if (getLocalizationSource({ blocks: config.blocks, fields })) {
      localizedEditorFields.set(editor, true)
      return true
    }
  }
  localizedEditorFields.set(editor, false)
  return false
}

export function getLocaleValue({ locale, value }: { locale: string; value: unknown }): unknown {
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    return (value as Record<string, unknown>)[locale]
  }

  return value
}
