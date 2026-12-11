import type { CollectionConfig, SanitizedCollectionConfig } from '../collections/config/types.js'
import type { SanitizedConfig } from '../config/types.js'
import type { FlattenedField } from '../fields/config/types.js'
import type { SanitizedGlobalConfig } from '../globals/config/types.js'
import type { SelectType } from '../types/index.js'

import { flattenAllFields } from '../utilities/flattenAllFields.js'
import { referenceHash } from './keys.js'

export const referencesCollectionSlug = 'payload-references'
const denyAccess = () => false

type SourceSlugs = { collections: string[]; globals: string[] }

export const getReferencesCollection = (sources: SourceSlugs): CollectionConfig => ({
  slug: referencesCollectionSlug,
  access: { create: denyAccess, delete: denyAccess, read: denyAccess, update: denyAccess },
  admin: { hidden: true },
  authorship: false,
  custom: { sources },
  endpoints: false,
  fields: [
    { name: 'edgeKey', type: 'text', required: true, unique: true },
    { name: 'sourceAddress', type: 'json' },
    { name: 'revision', type: 'text' },
    { name: 'sourceKey', type: 'text' },
    { name: 'sourceType', type: 'select', options: ['collection', 'global'] },
    { name: 'sourceSlug', type: 'text' },
    { name: 'sourceID', type: 'json' },
    { name: 'sourceStatus', type: 'select', options: ['draft', 'published'] },
    { name: 'targetKey', type: 'text' },
    { name: 'targetCollection', type: 'text' },
    { name: 'targetID', type: 'json' },
    { name: 'schemaPath', type: 'text' },
    { name: 'locale', type: 'text' },
    { name: 'locator', type: 'json' },
    { name: 'occurrenceKey', type: 'text' },
  ],
  graphQL: false,
  indexes: [
    { fields: ['targetKey', 'sourceKey', 'occurrenceKey', 'sourceStatus'] },
    { fields: ['sourceKey', 'sourceStatus'] },
  ],
  lockDocuments: false,
  timestamps: false,
  versions: false,
})

type SourceEntity = SanitizedCollectionConfig | SanitizedGlobalConfig

function getSourceSchema({
  config,
  entity,
  targets,
}: {
  config: SanitizedConfig
  entity: SourceEntity
  targets: Set<string>
}) {
  const paths: string[] = []
  const select: SelectType = {}

  function visit(field: FlattenedField, path: unknown[], ancestors: Set<object>) {
    if (('virtual' in field && field.virtual) || ancestors.has(field)) {
      return
    }
    const address = [
      ...path,
      [field.name, field.type, Boolean('localized' in field && field.localized)],
    ]
    if (field.type === 'upload' || field.type === 'relationship') {
      const collections = Array.isArray(field.relationTo)
        ? [...field.relationTo].sort()
        : [field.relationTo]
      if (collections.some((slug) => targets.has(slug))) {
        paths.push(
          JSON.stringify([
            ...address,
            collections,
            Boolean(field.hasMany),
            Array.isArray(field.relationTo),
          ]),
        )
      }
      return
    }

    const next = new Set(ancestors).add(field)
    if (field.type === 'richText') {
      const editor = field.editor
      if (typeof editor !== 'object' || !editor.getReferenceNodes || next.has(editor)) {
        return
      }
      next.add(editor)
      paths.push(JSON.stringify(address))
      for (const node of editor.getReferenceSchema?.() ?? []) {
        const nodePath = [...address, node.key]
        paths.push(JSON.stringify([...nodePath, [...(node.relationTo ?? [])].sort()]))
        for (const child of flattenAllFields({ fields: node.fields ?? [] })) {
          visit(child, nodePath, next)
        }
      }
    } else if (field.type === 'blocks') {
      for (const ref of field.blocks) {
        const block =
          typeof ref === 'string' ? config.blocks?.find(({ slug }) => slug === ref) : ref
        for (const child of block?.flattenedFields ?? []) {
          visit(child, [...address, block!.slug], next)
        }
      }
    } else if ('flattenedFields' in field) {
      for (const child of field.flattenedFields) {
        visit(child, address, next)
      }
    }
  }

  for (const field of entity.flattenedFields) {
    const before = paths.length
    visit(field, [], new Set())
    if (before !== paths.length) {
      select[field.name] = true
    }
  }
  if (!paths.length) {
    return
  }
  for (const field of entity.flattenedFields) {
    if (field.name === '_status' || field.name === 'deletedAt') {
      select[field.name] = true
      paths.push(JSON.stringify([field.name, 'localized' in field && field.localized]))
    }
  }
  return { select, signature: referenceHash(paths.sort()) }
}

type TrackingConfig = {
  collections: Set<string>
  completionKey: string
  fields: Map<SourceEntity, SelectType>
  globals: Set<string>
  targets: Set<string>
}
const trackingConfigs = new WeakMap<SanitizedConfig, null | TrackingConfig>()

export function getReferenceTracking(config: SanitizedConfig): null | TrackingConfig {
  const cached = trackingConfigs.get(config)
  if (cached !== undefined) {
    return cached
  }

  const targets = new Set(
    config.collections.filter(({ references }) => references).map(({ slug }) => slug),
  )
  const registry = config.collections.find(({ slug }) => slug === referencesCollectionSlug)
  const sources = registry?.custom?.sources as SourceSlugs | undefined
  const tracking =
    targets.size && sources
      ? {
          collections: new Set(sources.collections),
          completionKey: '',
          fields: new Map<SourceEntity, SelectType>(),
          globals: new Set(sources.globals),
          targets,
        }
      : null
  if (tracking) {
    const entities = [
      ...config.collections.filter(({ slug }) => tracking.collections.has(slug)),
      ...config.globals.filter(({ slug }) => tracking.globals.has(slug)),
    ]
    const schemas: string[] = []
    for (const entity of entities) {
      const schema = getSourceSchema({ config, entity, targets })
      if (schema) {
        tracking.fields.set(entity, schema.select)
        schemas.push(
          JSON.stringify([
            config.globals.includes(entity as SanitizedGlobalConfig) ? 'global' : 'collection',
            entity.slug,
            schema.signature,
          ]),
        )
      }
    }
    tracking.completionKey =
      'complete-' +
      referenceHash([
        1,
        [...targets].sort(),
        config.localization && [...config.localization.localeCodes].sort(),
        schemas.sort(),
      ])
  }
  trackingConfigs.set(config, tracking)
  return tracking
}
