import type { Access, Config, Field, PayloadRequest } from 'payload'

import { buildConfigWithDefaults } from '../buildConfigWithDefaults.js'
import { SharedEditorHeader, SharedEditorPosts } from './collections/SharedEditorPosts.js'
import {
  TranslatedBlockOwners,
  TranslatedDraftBlockOwners,
} from './collections/TranslatedBlockOwners.js'
import { TranslatedEditorOwners } from './collections/TranslatedEditorOwners.js'
import { translatedBlockGlobalSlug, translatedLinkBlockSlug } from './shared.js'

export const nativeLifecycleEvents: {
  locale: unknown
  operation: string
  originalTitle: unknown
  requestOperation: string | undefined
}[] = []

export const nativeValidationSlug = 'native-validation'
export const nativeDraftValidationSlug = 'native-draft-validation'
export const nativeValidationGlobalSlug = 'native-validation-global'

const fields: Field[] = [
  {
    name: 'title',
    type: 'text',
    required: true,
    hooks: {
      afterRead: [
        ({ req, value }) =>
          req.context.decorateOriginalTitle && typeof value === 'string' ? `Read: ${value}` : value,
      ],
    },
  },
  {
    name: 'related',
    type: 'relationship',
    filterOptions: { title: { equals: 'Eligible target' } },
    localized: true,
    relationTo: nativeValidationSlug,
  },
  { name: 'uniqueKey', type: 'text', unique: true },
  {
    name: 'link',
    type: 'group',
    fields: [
      { name: 'type', type: 'select', options: ['custom', 'internal'], defaultValue: 'custom' },
      {
        name: 'url',
        type: 'text',
        required: true,
        admin: { condition: (_, siblingData) => siblingData.type === 'custom' },
      },
      {
        name: 'reference',
        type: 'relationship',
        relationTo: [nativeValidationSlug],
        required: true,
        admin: { condition: (_, siblingData) => siblingData.type === 'internal' },
      },
    ],
  },
  {
    name: 'items',
    type: 'array',
    localized: true,
    required: true,
    fields: [
      { name: 'label', type: 'text', required: true },
      {
        name: 'related',
        type: 'relationship',
        filterOptions: { title: { equals: 'Eligible target' } },
        relationTo: nativeValidationSlug,
      },
    ],
  },
  {
    name: 'layout',
    type: 'blocks',
    localized: true,
    required: true,
    blocks: [
      { slug: 'text', fields: [{ name: 'label', type: 'text', required: true }] },
      { slug: 'archived', fields: [{ name: 'label', type: 'text' }] },
    ],
  },
  {
    name: 'protectedValue',
    type: 'text',
    access: {
      create: ({ siblingData }) => !siblingData?.protectedValue,
      update: () => false,
      validate: () => false,
    },
  },
  {
    name: 'custom',
    type: 'text',
    hasMany: false,
    validate: (value, { operation, overrideAccess }) => {
      if (value === 'batch-import' && !overrideAccess) {
        return 'Batch imports require overrideAccess'
      }

      return operation === 'validate' && value === 'invalid' ? 'Rejected by native validator' : true
    },
  },
]

const operationWriteAccess = {
  create: async ({ req }) => {
    if (req.context.tryAccessWrite) {
      await req.payload.jobs.queue({ task: 'nativeValidationProbe', input: {}, req })
    }

    return req.operation === 'create'
  },
  update: ({ req }) => req.operation === 'update' && !req.context.denyUpdate,
} satisfies Record<'create' | 'update', Access>

export const getNativeValidationConfig = ({
  useDefaultWriteAccess = false,
  ...overrides
}: { useDefaultWriteAccess?: boolean } & Pick<Partial<Config>, 'branching' | 'db'> = {}) =>
  buildConfigWithDefaults({
    config: {
      branching: true,
      blocks: [
        {
          slug: translatedLinkBlockSlug,
          fields: [
            {
              name: 'target',
              type: 'relationship',
              localized: true,
              relationTo: nativeValidationSlug,
              filterOptions: ({ siblingData }) => ({
                title: {
                  equals: (siblingData as { blockName?: string })?.blockName || 'Eligible target',
                },
              }),
            },
            {
              name: 'polymorphicTarget',
              type: 'relationship',
              localized: true,
              relationTo: [nativeValidationSlug],
              filterOptions: { title: { equals: 'Eligible target' } },
            },
          ],
        },
      ],
      typescript: { autoGenerate: false },
      collections: [
        SharedEditorPosts,
        TranslatedBlockOwners,
        TranslatedDraftBlockOwners,
        TranslatedEditorOwners,
        {
          slug: nativeValidationSlug,
          access: {
            ...(useDefaultWriteAccess ? {} : operationWriteAccess),
            validate: () => false,
          },
          hooks: {
            beforeValidate: [
              ({ data, operation, req }) => {
                if (operation === 'validate' && req.context.tryValidationWrite) {
                  return req.payload.create({
                    collection: nativeValidationSlug,
                    data: { title: 'Forbidden nested write' },
                    req,
                  })
                }

                return data
              },
            ],
            beforeChange: [
              ({ data, operation, originalDoc, req }) => {
                if (req.context.recordNativeLifecycle) {
                  nativeLifecycleEvents.push({
                    operation,
                    requestOperation: req.operation,
                    originalTitle: originalDoc?.title,
                    locale: req.locale,
                  })
                }

                if (operation === 'validate' && req.context.transformValidationCopy) {
                  data.title = 'Prepared only for validation'
                  req.context.changedByValidation = true
                }

                return data
              },
            ],
          },
          fields: [
            ...fields,
            {
              name: 'translatedLinks',
              type: 'relationship',
              localized: true,
              hasMany: true,
              relationTo: nativeValidationSlug,
              filterOptions: { title: { equals: 'Eligible target' } },
            },
            { name: 'translatedKey', type: 'text', localized: true, unique: true },
            {
              name: 'legacyRelated',
              type: 'relationship',
              localized: true,
              relationTo: nativeValidationSlug,
              filterOptions: () => false,
              validate: (): true => true,
            },
            {
              name: 'translatedContent',
              type: 'richText',
              localized: true,
              editor: () => ({
                CellComponent: '@payloadcms/richtext-lexical/rsc#RscEntryLexicalCell',
                FieldComponent: '@payloadcms/richtext-lexical/rsc#RscEntryLexicalField',
                validate: () => true,
                *getStoredSubFields({
                  req,
                  value,
                }: {
                  req: PayloadRequest
                  value?: { links?: { id: string; target: number | string }[] }
                }) {
                  const fields = req.payload.blocks[translatedLinkBlockSlug]!.fields
                  for (const data of value?.links ?? []) {
                    yield { data, fields, id: data.id }
                  }
                },
              }),
            },
          ],
        },
        { slug: nativeDraftValidationSlug, fields: [...fields], versions: { drafts: true } },
      ],
      globals: [
        SharedEditorHeader,
        { slug: nativeValidationGlobalSlug, fields: [...fields] },
        {
          slug: translatedBlockGlobalSlug,
          fields: [{ name: 'layout', type: 'blocks', blocks: [translatedLinkBlockSlug] }],
        },
      ],
      jobs: { tasks: [{ slug: 'nativeValidationProbe', handler: () => ({ output: {} }) }] },
      localization: { defaultLocale: 'en', locales: ['en', 'fr'] },
      ...overrides,
    },
    suite: 'branching',
  })
