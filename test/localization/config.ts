import { fileURLToPath } from 'node:url'
import path from 'path'
const filename = fileURLToPath(import.meta.url)
const dirname = path.dirname(filename)
import type { CollectionConfig } from 'payload'

import type { LocalizedPost } from './payload-types.js'

import { buildConfigWithDefaults } from '../buildConfigWithDefaults.js'
import { devUser } from '../credentials.js'
import { AllFieldsLocalized } from './collections/AllFields/index.js'
import { ArrayCollection } from './collections/Array/index.js'
import { ArrayWithFallbackCollection } from './collections/ArrayWithFallback/index.js'
import { BlocksCollection } from './collections/Blocks/index.js'
import { Group } from './collections/Group/index.js'
import {
  getLocaleValidationFields,
  LocaleValidation,
  LocaleValidationBlock,
} from './collections/LocaleValidation/index.js'
import { LocalizedDateFields } from './collections/LocalizedDateFields/index.js'
import { LocalizedDrafts } from './collections/LocalizedDrafts/index.js'
import { LocalizedFieldAccess } from './collections/LocalizedFieldAccess/index.js'
import { LocalizedWithinLocalized } from './collections/LocalizedWithinLocalized/index.js'
import { NestedArray } from './collections/NestedArray/index.js'
import { NestedFields } from './collections/NestedFields/index.js'
import { NestedToArrayAndBlock } from './collections/NestedToArrayAndBlock/index.js'
import { NoLocalizedFieldsCollection } from './collections/NoLocalizedFields/index.js'
import { RichTextCollection } from './collections/RichText/index.js'
import { Tab } from './collections/Tab/index.js'
import {
  blocksWithLocalizedSameName,
  cannotCreateDefaultLocale,
  defaultLocale,
  englishTitle,
  globalWithDraftsSlug,
  hungarianLocale,
  localeRestrictedSlug,
  localeValidationGlobalSlug,
  localizedDateFieldsSlug,
  localizedPostsSlug,
  localizedSortSlug,
  localizedStatusSharedGlobalSlug,
  portugueseLocale,
  publicationAccessGlobalSlug,
  publicationAccessSlug,
  publicationAsyncFieldHookSlug,
  publicationBeforeOperationGlobalSlug,
  publicationBeforeOperationSanitizeGlobalSlug,
  publicationBeforeOperationSlug,
  publicationFieldAccessGlobalSlug,
  publicationFieldAccessSlug,
  publicationHookGlobalSlug,
  publicationHookSlug,
  relationEnglishTitle,
  relationEnglishTitle2,
  relationshipLocalizedSlug,
  relationSpanishTitle,
  relationSpanishTitle2,
  scheduledLocalizedStatusGlobalSlug,
  scheduledLocalizedStatusSlug,
  spanishLocale,
  spanishTitle,
  withLocalizedRelSlug,
  withRequiredLocalizedFields,
} from './shared.js'
export type LocalizedPostAllLocale = {
  title: {
    en?: string
    es?: string
  }
} & LocalizedPost

const openAccess: CollectionConfig['access'] = {
  create: () => true,
  delete: () => true,
  read: () => true,
  update: () => true,
}

const preventPublicationStatusChange = ({ data }: { data?: Record<string, unknown> }) => {
  return typeof data?._status === 'undefined'
}

const localizedPublicationFields: CollectionConfig['fields'] = [
  {
    name: 'title',
    localized: true,
    type: 'text',
  },
]

export default buildConfigWithDefaults({
  admin: {
    importMap: {
      baseDir: path.resolve(dirname),
    },
  },
  experimental: {
    localizeStatus: true,
  },
  blocks: [LocaleValidationBlock],
  collections: [
    RichTextCollection,
    BlocksCollection,
    NestedArray,
    NestedFields,
    LocalizedDrafts,
    LocalizedFieldAccess,
    LocalizedDateFields,
    AllFieldsLocalized,
    LocaleValidation,
    {
      admin: {
        listSearchableFields: 'name',
      },
      auth: true,
      fields: [
        {
          name: 'name',
          label: { en: 'Full name' },
          type: 'text',
        },
        {
          name: 'relation',
          relationTo: localizedPostsSlug,
          type: 'relationship',
        },
      ],
      slug: 'users',
    },
    {
      slug: localizedPostsSlug,
      access: openAccess,
      admin: {
        useAsTitle: 'title',
      },
      fields: [
        {
          name: 'title',
          label: { en: 'Full title' },
          index: true,
          localized: true,
          type: 'text',
        },
        {
          name: 'description',
          type: 'text',
        },
        {
          name: 'localizedDescription',
          localized: true,
          type: 'text',
        },
        {
          name: 'localizedCheckbox',
          localized: true,
          type: 'checkbox',
        },
        {
          name: 'children',
          hasMany: true,
          relationTo: localizedPostsSlug,
          type: 'relationship',
        },
        {
          name: 'group',
          fields: [
            {
              name: 'children',
              type: 'text',
            },
          ],
          type: 'group',
        },
        {
          name: 'unique',
          type: 'text',
          localized: true,
          unique: true,
        },
      ],
    },
    NoLocalizedFieldsCollection,
    ArrayCollection,
    {
      fields: [
        {
          name: 'title',
          localized: true,
          required: true,
          type: 'text',
        },
        {
          type: 'tabs',
          tabs: [
            {
              label: 'SEO',
              fields: [
                {
                  name: 'seoTitle',
                  type: 'text',
                  localized: true,
                  unique: true,
                },
              ],
            },
            {
              label: 'Main Nav',
              fields: [
                {
                  name: 'nav',
                  type: 'group',
                  fields: [
                    {
                      name: 'layout',
                      blocks: [
                        {
                          fields: [
                            {
                              name: 'text',
                              type: 'text',
                            },
                            {
                              name: 'nestedArray',
                              type: 'array',
                              fields: [
                                {
                                  name: 'text',
                                  type: 'text',
                                },
                                {
                                  name: 'l2',
                                  type: 'array',
                                  fields: [
                                    {
                                      name: 'l3',
                                      type: 'array',
                                      fields: [
                                        {
                                          name: 'l4',
                                          type: 'array',
                                          fields: [
                                            {
                                              name: 'superNestedText',
                                              type: 'text',
                                            },
                                          ],
                                        },
                                      ],
                                    },
                                  ],
                                },
                              ],
                            },
                          ],
                          slug: 'text',
                        },
                        {
                          fields: [
                            {
                              name: 'number',
                              type: 'number',
                            },
                          ],
                          slug: 'number',
                        },
                      ],
                      localized: true,
                      required: true,
                      type: 'blocks',
                    },
                  ],
                },
              ],
            },
            {
              name: 'myTab',
              fields: [
                {
                  name: 'text',
                  type: 'text',
                },
                {
                  name: 'group',
                  type: 'group',
                  localized: true,
                  fields: [
                    {
                      name: 'nestedArray2',
                      type: 'array',
                      fields: [
                        {
                          name: 'nestedText',
                          type: 'text',
                        },
                      ],
                    },
                    {
                      name: 'nestedText',
                      type: 'text',
                    },
                  ],
                },
              ],
            },
          ],
        },
      ],
      slug: withRequiredLocalizedFields,
    },
    {
      access: openAccess,
      fields: [
        // Relationship
        {
          name: 'localizedRelationship',
          relationTo: localizedPostsSlug,
          type: 'relationship',
        },
        // Relation hasMany
        {
          name: 'localizedRelationHasManyField',
          hasMany: true,
          relationTo: localizedPostsSlug,
          type: 'relationship',
        },
        // Relation multiple relationTo
        {
          name: 'localizedRelationMultiRelationTo',
          relationTo: [localizedPostsSlug, cannotCreateDefaultLocale],
          type: 'relationship',
        },
        // Relation multiple relationTo hasMany
        {
          name: 'localizedRelationMultiRelationToHasMany',
          hasMany: true,
          relationTo: [localizedPostsSlug, cannotCreateDefaultLocale],
          type: 'relationship',
        },
      ],
      slug: withLocalizedRelSlug,
    },
    {
      fields: [
        {
          name: 'relationship',
          localized: true,
          relationTo: localizedPostsSlug,
          type: 'relationship',
        },
        {
          name: 'relationshipHasMany',
          hasMany: true,
          localized: true,
          relationTo: localizedPostsSlug,
          type: 'relationship',
        },
        {
          name: 'relationMultiRelationTo',
          localized: true,
          relationTo: [localizedPostsSlug, cannotCreateDefaultLocale],
          type: 'relationship',
        },
        {
          name: 'relationMultiRelationToHasMany',
          hasMany: true,
          localized: true,
          relationTo: [localizedPostsSlug, cannotCreateDefaultLocale],
          type: 'relationship',
        },
        {
          name: 'arrayField',
          fields: [
            {
              name: 'nestedRelation',
              label: 'Nested Relation',
              relationTo: localizedPostsSlug,
              type: 'relationship',
            },
          ],
          label: 'Array Field',
          localized: true,
          type: 'array',
        },
      ],
      slug: relationshipLocalizedSlug,
    },
    {
      access: {
        ...openAccess,
        create: ({ req }) => req.locale !== defaultLocale,
      },
      fields: [
        {
          name: 'name',
          type: 'text',
        },
      ],
      slug: cannotCreateDefaultLocale,
    },
    {
      access: {
        ...openAccess,
        update: ({ req }) => req.locale === spanishLocale,
      },
      fields: [
        {
          name: 'title',
          type: 'text',
          localized: true,
        },
      ],
      slug: localeRestrictedSlug,
    },
    NestedToArrayAndBlock,
    Group,
    Tab,
    {
      slug: localizedSortSlug,
      access: openAccess,
      fields: [
        {
          name: 'title',
          index: true,
          localized: true,
          type: 'text',
        },
        {
          name: 'date',
          type: 'date',
          localized: true,
        },
      ],
    },
    {
      slug: blocksWithLocalizedSameName,
      fields: [
        {
          type: 'blocks',
          name: 'blocks',
          blocks: [
            {
              slug: 'block_first',
              fields: [
                {
                  name: 'title',
                  type: 'text',
                  localized: true,
                },
              ],
            },
            {
              slug: 'block_second',
              fields: [
                {
                  name: 'title',
                  type: 'text',
                  localized: true,
                },
              ],
            },
          ],
        },
      ],
    },
    LocalizedWithinLocalized,
    ArrayWithFallbackCollection,
    {
      slug: publicationAccessSlug,
      access: {
        create: preventPublicationStatusChange,
        update: preventPublicationStatusChange,
      },
      fields: localizedPublicationFields,
      versions: {
        drafts: {
          localizeStatus: true,
        },
      },
    },
    {
      slug: publicationFieldAccessSlug,
      access: openAccess,
      fields: [
        ...localizedPublicationFields,
        { name: 'sharedText', type: 'text' },
        {
          name: '_status',
          access: {
            create: () => false,
            update: ({ data, doc, req }) =>
              Boolean(req.context.comparePublicationStatus && data?._status === doc?._status),
          },
          hooks: {
            beforeValidate: [
              ({ context, previousValue, value }) => {
                if (context.validatePublicationStatus && value !== previousValue) {
                  throw new Error('Publication status validation is not allowed')
                }

                return value
              },
            ],
          },
          options: [],
          type: 'select',
        },
      ],
      versions: {
        drafts: {
          localizeStatus: true,
        },
      },
    },
    {
      slug: publicationBeforeOperationSlug,
      access: openAccess,
      fields: localizedPublicationFields,
      hooks: {
        beforeOperation: [
          ({ args }) => {
            if (args.data?._status === 'published') {
              throw new Error('Publication is not allowed in beforeOperation')
            }

            return args
          },
        ],
      },
      versions: {
        drafts: {
          localizeStatus: true,
        },
      },
    },
    {
      slug: publicationAsyncFieldHookSlug,
      access: openAccess,
      fields: [
        {
          name: 'title',
          hooks: {
            beforeChange: [
              async ({ context, siblingData }) => {
                if (context.removePublicationIntent) {
                  await new Promise((resolve) => setTimeout(resolve, 25))
                  delete siblingData._status
                }
              },
            ],
          },
          localized: true,
          type: 'text',
        },
      ],
      hooks: {
        beforeOperation: [
          ({ args, context }) => {
            if (context.saveAsDraft) {
              args.draft = true
              args.publishAllLocales = false
            }

            return args
          },
        ],
      },
      versions: {
        drafts: {
          localizeStatus: true,
        },
      },
    },
    {
      slug: publicationHookSlug,
      access: openAccess,
      fields: localizedPublicationFields,
      hooks: {
        beforeChange: [
          ({ context, data, operation, originalDoc }) => {
            if (
              !context.seedPublicationStatus &&
              operation === 'update' &&
              data?._status &&
              data._status !== originalDoc?._status
            ) {
              throw new Error('Publication status changes are not allowed')
            }

            return data
          },
        ],
      },
      versions: {
        drafts: {
          localizeStatus: true,
        },
      },
    },
    {
      slug: scheduledLocalizedStatusSlug,
      fields: [{ name: 'title', type: 'text', localized: true }],
      versions: {
        drafts: {
          localizeStatus: true,
          schedulePublish: true,
        },
      },
    },
  ],
  globals: [
    { slug: localeValidationGlobalSlug, fields: getLocaleValidationFields(), versions: false },
    {
      slug: scheduledLocalizedStatusGlobalSlug,
      fields: [{ name: 'title', type: 'text', localized: true }],
      versions: {
        drafts: {
          localizeStatus: true,
          schedulePublish: true,
        },
      },
    },
    {
      fields: [
        {
          name: 'array',
          fields: [
            {
              name: 'text',
              localized: true,
              type: 'text',
            },
          ],
          type: 'array',
        },
      ],
      slug: 'global-array',
    },
    {
      fields: [
        {
          name: 'text',
          localized: true,
          type: 'text',
        },
        {
          name: 'localizedTextWithLength',
          type: 'text',
          localized: true,
          maxLength: 20,
          minLength: 5,
        },
      ],
      slug: 'global-text',
    },
    {
      fields: [
        {
          name: 'localizedText',
          localized: true,
          type: 'text',
        },
        {
          name: 'sharedText',
          type: 'text',
        },
        {
          name: 'hiddenSharedText',
          type: 'text',
          hidden: true,
        },
        {
          name: 'sharedArray',
          type: 'array',
          fields: [
            { name: 'sharedText', type: 'text' },
            { name: 'localizedText', type: 'text', localized: true },
          ],
        },
        {
          name: 'sharedBlocks',
          type: 'blocks',
          blocks: [
            {
              slug: 'shared-content',
              fields: [
                { name: 'sharedText', type: 'text' },
                { name: 'localizedText', type: 'text', localized: true },
              ],
            },
          ],
        },
      ],
      slug: localizedStatusSharedGlobalSlug,
      versions: {
        drafts: {
          localizeStatus: true,
        },
      },
    },
    {
      fields: [
        {
          name: 'text',
          localized: true,
          type: 'text',
        },
      ],
      slug: globalWithDraftsSlug,
      versions: {
        drafts: {
          localizeStatus: true,
        },
      },
    },
    {
      slug: publicationAccessGlobalSlug,
      access: {
        update: preventPublicationStatusChange,
      },
      fields: localizedPublicationFields,
      versions: {
        drafts: {
          localizeStatus: true,
        },
      },
    },
    {
      slug: publicationBeforeOperationGlobalSlug,
      access: {
        update: () => true,
      },
      fields: localizedPublicationFields,
      hooks: {
        beforeOperation: [
          ({ args }) => {
            if (args.data?._status === 'published') {
              throw new Error('Publication is not allowed in beforeOperation')
            }

            return args
          },
        ],
      },
      versions: {
        drafts: {
          localizeStatus: true,
        },
      },
    },
    {
      slug: publicationBeforeOperationSanitizeGlobalSlug,
      access: {
        update: () => true,
      },
      fields: localizedPublicationFields,
      hooks: {
        beforeOperation: [
          ({ args, context }) => {
            if (context.sanitizePublicationIntent && args.data?._status === 'published') {
              delete args.data._status
              args.publishAllLocales = false
            }

            return args
          },
        ],
      },
      versions: {
        drafts: {
          localizeStatus: true,
        },
      },
    },
    {
      slug: publicationFieldAccessGlobalSlug,
      access: {
        update: () => true,
      },
      fields: [
        ...localizedPublicationFields,
        { name: 'sharedText', type: 'text' },
        {
          name: '_status',
          access: {
            create: () => false,
            update: ({ data, doc, req }) =>
              Boolean(req.context.comparePublicationStatus && data?._status === doc?._status),
          },
          hooks: {
            beforeValidate: [
              ({ context, previousValue, value }) => {
                if (context.validatePublicationStatus && value !== previousValue) {
                  throw new Error('Publication status validation is not allowed')
                }

                return value
              },
            ],
          },
          options: [],
          type: 'select',
        },
      ],
      versions: {
        drafts: {
          localizeStatus: true,
        },
      },
    },
    {
      slug: publicationHookGlobalSlug,
      access: {
        update: () => true,
      },
      fields: localizedPublicationFields,
      hooks: {
        beforeChange: [
          ({ context, data, originalDoc }) => {
            if (
              !context.seedPublicationStatus &&
              data?._status &&
              data._status !== originalDoc?._status
            ) {
              throw new Error('Publication status changes are not allowed')
            }

            return data
          },
        ],
      },
      versions: {
        drafts: {
          localizeStatus: true,
        },
      },
    },
  ],
  localization: {
    filterAvailableLocales: ({ locales }) => {
      return locales.filter((locale) => locale.code !== 'xx')
    },
    defaultLocale,
    fallback: true,
    locales: [
      {
        code: 'xx',
        label: 'FILTERED',
      },
      {
        code: defaultLocale,
        label: {
          de: 'Englisch',
          en: 'English',
          es: 'Inglés',
        },
        rtl: false,
      },
      {
        code: spanishLocale,
        label: {
          de: 'Spanisch',
          en: 'Spanish',
          es: 'Español',
        },
        rtl: false,
      },
      {
        code: portugueseLocale,
        fallbackLocale: spanishLocale,
        label: {
          de: 'Portugiesisch',
          en: 'Portuguese',
          es: 'Portugués',
        },
      },
      {
        code: 'ar',
        label: {
          de: 'Arabisch',
          en: 'Arabic',
          es: 'Árabe',
        },
        rtl: true,
      },
      {
        code: hungarianLocale,
        label: {
          de: 'Ungarische',
          en: 'Hungarian',
          es: 'Húngaro',
        },
        rtl: false,
      },
    ],
  },
  onInit: async (payload) => {
    const collection = localizedPostsSlug

    await payload.create({
      collection,
      data: {
        title: englishTitle,
      },
    })

    const localizedPost = await payload.create({
      collection,
      data: {
        title: englishTitle,
      },
    })

    await payload.create({
      collection: localizedDateFieldsSlug,
      data: {
        localizedDate: new Date().toISOString(),
        date: new Date().toISOString(),
      },
    })

    await payload.create({
      collection: 'users',
      data: {
        email: devUser.email,
        password: devUser.password,
        relation: localizedPost.id,
      },
    })

    await payload.update({
      id: localizedPost.id,
      collection,
      data: {
        title: spanishTitle,
      },
      locale: spanishLocale,
    })

    const localizedRelation = await payload.create({
      collection,
      data: {
        title: relationEnglishTitle,
      },
    })

    await payload.update({
      id: localizedPost.id,
      collection,
      data: {
        title: relationSpanishTitle,
      },
      locale: spanishLocale,
    })

    const localizedRelation2 = await payload.create({
      collection,
      data: {
        title: relationEnglishTitle2,
      },
    })
    await payload.update({
      id: localizedPost.id,
      collection,
      data: {
        title: relationSpanishTitle2,
      },
      locale: spanishLocale,
    })

    await payload.create({
      collection: withLocalizedRelSlug,
      data: {
        localizedRelationHasManyField: [localizedRelation.id, localizedRelation2.id],
        localizedRelationMultiRelationTo: { relationTo: collection, value: localizedRelation.id },
        localizedRelationMultiRelationToHasMany: [
          { relationTo: localizedPostsSlug, value: localizedRelation.id },
          { relationTo: localizedPostsSlug, value: localizedRelation2.id },
        ],
        relationship: localizedRelation.id,
      },
    })
    const relationshipLocalized = await payload.create({
      collection: relationshipLocalizedSlug,
      data: {
        arrayField: [
          {
            nestedRelation: localizedRelation.id,
          },
        ],
        relationMultiRelationTo: { relationTo: collection, value: localizedRelation.id },
        relationMultiRelationToHasMany: [
          { relationTo: localizedPostsSlug, value: localizedRelation.id },
          { relationTo: localizedPostsSlug, value: localizedRelation2.id },
        ],
        relationship: localizedRelation.id,
        relationshipHasMany: [localizedRelation.id, localizedRelation2.id],
      },
      locale: 'en',
    })

    await payload.update({
      collection: relationshipLocalizedSlug,
      id: relationshipLocalized.id,
      data: {
        relationMultiRelationTo: { relationTo: collection, value: localizedPost.id },
      },
      locale: 'es',
    })

    const globalArray = await payload.updateGlobal({
      data: {
        array: [
          {
            text: 'test en 1',
          },
          {
            text: 'test en 2',
          },
        ],
      },
      slug: 'global-array',
    })

    await payload.updateGlobal({
      data: {
        array: globalArray.array.map((row, i) => ({
          ...row,
          text: `test es ${i + 1}`,
        })),
      },
      locale: 'es',
      slug: 'global-array',
    })
  },
  typescript: {
    outputFile: path.resolve(dirname, 'payload-types.ts'),
  },
})
