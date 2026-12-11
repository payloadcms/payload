import type { Config, Field, GroupField, PayloadRequest, TabsField } from 'payload'

import {
  canAccessAdmin,
  definePlugin,
  executeAccess,
  Forbidden,
  getRequestOrigin,
  traverseFields,
  UnauthorizedError,
} from 'payload'
import { deepMergeSimple } from 'payload/shared'

import type {
  GenerateDescription,
  GenerateImage,
  GenerateTitle,
  GenerateURL,
  SEOPluginConfig,
} from './types.js'

import { MetaDescriptionField } from './fields/MetaDescription/index.js'
import { MetaImageField } from './fields/MetaImage/index.js'
import { MetaTitleField } from './fields/MetaTitle/index.js'
import { OverviewField } from './fields/Overview/index.js'
import { PreviewField } from './fields/Preview/index.js'
import { translations } from './translations/index.js'

export const seoPlugin = definePlugin<SEOPluginConfig>({
  slug: '@payloadcms/plugin-seo',
  plugin: ({ config, options: pluginConfig }) => {
    const getSEOFields = ({
      hasGenerateFrontendURL,
    }: {
      hasGenerateFrontendURL: boolean
    }): GroupField[] => {
      const defaultFields: Field[] = [
        OverviewField({}),
        MetaTitleField({
          hasGenerateFn: typeof pluginConfig?.generateTitle === 'function',
        }),
        MetaDescriptionField({
          hasGenerateFn: typeof pluginConfig?.generateDescription === 'function',
        }),
        ...(pluginConfig?.uploadsCollection
          ? [
              MetaImageField({
                hasGenerateFn: typeof pluginConfig?.generateImage === 'function',
                relationTo: pluginConfig.uploadsCollection as string,
              }),
            ]
          : []),
        PreviewField({
          hasGenerateFn: typeof pluginConfig?.generateURL === 'function' || hasGenerateFrontendURL,
        }),
      ]

      return [
        {
          name: 'meta',
          type: 'group',
          fields: [
            ...(pluginConfig?.fields && typeof pluginConfig.fields === 'function'
              ? pluginConfig.fields({ defaultFields })
              : defaultFields),
          ],
          interfaceName: pluginConfig.interfaceName,
          label: 'SEO',
        },
      ]
    }

    const collectionConfigBySlug = new Map<string, NonNullable<Config['collections']>[number]>()
    const collectionGenerationTargetSlugs = new Set(pluginConfig.collections ?? [])
    for (const c of config.collections ?? []) {
      collectionConfigBySlug.set(c.slug, c)

      if (hasSEOGenerationField({ config, fields: c.fields })) {
        collectionGenerationTargetSlugs.add(c.slug)
      }
    }
    const globalConfigBySlug = new Map<string, NonNullable<Config['globals']>[number]>()
    for (const g of config.globals ?? []) {
      globalConfigBySlug.set(g.slug, g)
    }

    const authorizeGenerateTarget = async ({
      data,
      req,
    }: {
      data:
        | null
        | Omit<Parameters<GenerateTitle>[0], 'collectionConfig' | 'globalConfig' | 'req'>
        | undefined
      req: PayloadRequest
    }) => {
      if (!data || typeof data !== 'object') {
        throw new Forbidden(req.t)
      }

      const collectionConfig =
        data.collectionSlug && collectionGenerationTargetSlugs.has(data.collectionSlug)
          ? collectionConfigBySlug.get(data.collectionSlug)
          : undefined
      const globalConfig =
        data.globalSlug && pluginConfig.globals?.includes(data.globalSlug)
          ? globalConfigBySlug.get(data.globalSlug)
          : undefined

      if (collectionConfig && !data.globalSlug) {
        const dataDocumentID =
          data.doc && typeof data.doc === 'object' && 'id' in data.doc ? data.doc.id : undefined
        const documentIDs = [data.id, dataDocumentID].filter(
          (id) => id !== null && id !== undefined,
        )

        if (documentIDs.some((id) => typeof id !== 'string' && typeof id !== 'number')) {
          throw new Forbidden(req.t)
        }

        if (documentIDs.length === 2 && String(documentIDs[0]) !== String(documentIDs[1])) {
          throw new Forbidden(req.t)
        }

        const documentID = documentIDs[0] as number | string | undefined

        if (documentID !== undefined) {
          const accessibleDoc = await req.payload.findByID({
            id: documentID,
            collection: collectionConfig.slug,
            depth: 0,
            disableErrors: true,
            draft: true,
            overrideAccess: false,
            req,
            trash: true,
            user: req.user,
          })

          if (!accessibleDoc) {
            const { totalDocs } = await req.payload.count({
              collection: collectionConfig.slug,
              disableErrors: true,
              overrideAccess: true,
              req,
              trash: true,
              where: {
                id: {
                  equals: documentID,
                },
              },
            })

            if (totalDocs > 0) {
              throw new Forbidden(req.t)
            }

            if (collectionConfig.access?.create) {
              await executeAccess(
                { slug: collectionConfig.slug, data: data.doc, req },
                collectionConfig.access.create,
              )
            }
          }
        } else if (collectionConfig.access?.create) {
          await executeAccess(
            { slug: collectionConfig.slug, data: data.doc, req },
            collectionConfig.access.create,
          )
        }

        return { collectionConfig, globalConfig: undefined }
      }

      if (globalConfig && !data.collectionSlug) {
        const doc = await req.payload.findGlobal({
          slug: globalConfig.slug,
          depth: 0,
          disableErrors: true,
          draft: true,
          overrideAccess: false,
          req,
          user: req.user,
        })

        if (!doc) {
          throw new Forbidden(req.t)
        }

        return { collectionConfig: undefined, globalConfig }
      }

      throw new Forbidden(req.t)
    }

    return {
      ...config,
      collections:
        config.collections?.map((collection) => {
          const { slug } = collection
          const isEnabled = pluginConfig?.collections?.includes(slug)

          if (isEnabled) {
            const seoFields = getSEOFields({
              hasGenerateFrontendURL: typeof collection.generateFrontendURL === 'function',
            })

            if (pluginConfig?.tabbedUI) {
              // prevent issues with auth enabled collections having an email field that shouldn't be moved to the SEO tab
              const emailField =
                collection.auth &&
                !(typeof collection.auth === 'object' && collection.auth.disableLocalStrategy) &&
                collection.fields?.find((field) => 'name' in field && field.name === 'email')
              const hasOnlyEmailField = collection.fields?.length === 1 && emailField

              const seoTabs: TabsField[] = hasOnlyEmailField
                ? [
                    {
                      type: 'tabs',
                      tabs: [
                        {
                          fields: seoFields,
                          label: 'SEO',
                        },
                      ],
                    },
                  ]
                : [
                    {
                      type: 'tabs',
                      tabs: [
                        // append a new tab onto the end of the tabs array, if there is one at the first index
                        // if needed, create a new `Content` tab in the first index for this collection's base fields
                        ...(collection?.fields?.[0]?.type === 'tabs' &&
                        collection?.fields?.[0]?.tabs
                          ? collection.fields[0].tabs
                          : [
                              {
                                fields: [
                                  ...(emailField
                                    ? collection.fields.filter(
                                        (field) => 'name' in field && field.name !== 'email',
                                      )
                                    : collection.fields),
                                ],
                                label: collection?.labels?.singular || 'Content',
                              },
                            ]),
                        {
                          fields: seoFields,
                          label: 'SEO',
                        },
                      ],
                    },
                  ]

              return {
                ...collection,
                fields: [
                  ...(emailField ? [emailField] : []),
                  ...seoTabs,
                  ...(collection?.fields?.[0]?.type === 'tabs' ? collection.fields.slice(1) : []),
                ],
              }
            }

            return {
              ...collection,
              fields: [...(collection?.fields || []), ...seoFields],
            }
          }

          return collection
        }) || [],
      endpoints: [
        ...(config.endpoints ?? []),
        {
          handler: async (req) => {
            await authorizeGenerate({ req })

            const data: Omit<
              Parameters<GenerateTitle>[0],
              'collectionConfig' | 'globalConfig' | 'req'
            > = await req.json?.()

            const reqData = data ?? req.data
            const { collectionConfig, globalConfig } = await authorizeGenerateTarget({
              data: reqData,
              req,
            })

            const result = pluginConfig.generateTitle
              ? await pluginConfig.generateTitle({
                  ...data,
                  collectionConfig,
                  globalConfig,
                  req,
                } satisfies Parameters<GenerateTitle>[0])
              : ''
            return new Response(JSON.stringify({ result }), { status: 200 })
          },
          method: 'post',
          path: '/plugin-seo/generate-title',
        },
        {
          handler: async (req) => {
            await authorizeGenerate({ req })

            const data: Omit<
              Parameters<GenerateTitle>[0],
              'collectionConfig' | 'globalConfig' | 'req'
            > = await req.json?.()

            const reqData = data ?? req.data
            const { collectionConfig, globalConfig } = await authorizeGenerateTarget({
              data: reqData,
              req,
            })

            const result = pluginConfig.generateDescription
              ? await pluginConfig.generateDescription({
                  ...data,
                  collectionConfig,
                  globalConfig,
                  req,
                } satisfies Parameters<GenerateDescription>[0])
              : ''
            return new Response(JSON.stringify({ result }), { status: 200 })
          },
          method: 'post',
          path: '/plugin-seo/generate-description',
        },
        {
          handler: async (req) => {
            await authorizeGenerate({ req })

            const data: Omit<
              Parameters<GenerateTitle>[0],
              'collectionConfig' | 'globalConfig' | 'req'
            > = await req.json?.()

            const reqData = data ?? req.data
            const { collectionConfig, globalConfig } = await authorizeGenerateTarget({
              data: reqData,
              req,
            })

            let result = ''

            if (pluginConfig.generateURL) {
              result = await pluginConfig.generateURL({
                ...data,
                collectionConfig,
                globalConfig,
                req,
              } satisfies Parameters<GenerateURL>[0])
            } else if (collectionConfig || globalConfig) {
              const url = await req.payload.generateFrontendURL({
                ...(collectionConfig
                  ? { collection: collectionConfig.slug }
                  : { global: globalConfig!.slug }),
                doc: data.id === undefined ? data.doc : { ...data.doc, id: data.id },
                req,
              })
              const origin = url ? getRequestOrigin({ config: req.payload.config, req }) : ''

              result = url && origin ? new URL(url, origin).href : (url ?? '')
            }

            return new Response(JSON.stringify({ result }), { status: 200 })
          },
          method: 'post',
          path: '/plugin-seo/generate-url',
        },
        {
          handler: async (req) => {
            await authorizeGenerate({ req })

            const data: Omit<
              Parameters<GenerateTitle>[0],
              'collectionConfig' | 'globalConfig' | 'req'
            > = await req.json?.()

            const reqData = data ?? req.data
            const { collectionConfig, globalConfig } = await authorizeGenerateTarget({
              data: reqData,
              req,
            })

            const result = pluginConfig.generateImage
              ? await pluginConfig.generateImage({
                  ...data,
                  collectionConfig,
                  globalConfig,
                  req,
                } satisfies Parameters<GenerateImage>[0])
              : ''
            return new Response(JSON.stringify({ result }), { status: 200 })
          },
          method: 'post',
          path: '/plugin-seo/generate-image',
        },
      ],
      globals:
        config.globals?.map((global) => {
          const { slug } = global
          const isEnabled = pluginConfig?.globals?.includes(slug)

          if (isEnabled) {
            const seoFields = getSEOFields({
              hasGenerateFrontendURL: typeof global.generateFrontendURL === 'function',
            })

            if (pluginConfig?.tabbedUI) {
              const seoTabs: TabsField[] = [
                {
                  type: 'tabs',
                  tabs: [
                    // append a new tab onto the end of the tabs array, if there is one at the first index
                    // if needed, create a new `Content` tab in the first index for this global's base fields
                    ...(global?.fields?.[0]?.type === 'tabs' && global?.fields?.[0].tabs
                      ? global.fields[0].tabs
                      : [
                          {
                            fields: [...(global?.fields || [])],
                            label: global?.label || 'Content',
                          },
                        ]),
                    {
                      fields: seoFields,
                      label: 'SEO',
                    },
                  ],
                },
              ]

              return {
                ...global,
                fields: [
                  ...seoTabs,
                  ...(global?.fields?.[0]?.type === 'tabs' ? global.fields.slice(1) : []),
                ],
              }
            }

            return {
              ...global,
              fields: [...(global?.fields || []), ...seoFields],
            }
          }

          return global
        }) || [],
      i18n: {
        ...config.i18n,
        translations: deepMergeSimple(translations, config.i18n?.translations ?? {}),
      },
    }
  },
})

const hasSEOGenerationField = ({
  config,
  fields,
}: {
  config: Config
  fields: Field[]
}): boolean => {
  let hasGenerationField = false

  traverseFields({
    callback: ({ field }) => {
      if (!('admin' in field)) {
        return
      }

      const fieldComponent = field.admin?.components?.Field
      const generationProp =
        fieldComponent && typeof fieldComponent === 'object'
          ? seoGenerationComponentProps[
              fieldComponent.path as keyof typeof seoGenerationComponentProps
            ]
          : undefined

      if (
        generationProp &&
        (fieldComponent as { clientProps?: Record<string, unknown> }).clientProps?.[
          generationProp
        ] === true
      ) {
        hasGenerationField = true

        return true
      }
    },
    config,
    fields,
  })

  return hasGenerationField
}

const seoGenerationComponentProps = {
  '@payloadcms/plugin-seo/client#MetaDescriptionComponent': 'hasGenerateDescriptionFn',
  '@payloadcms/plugin-seo/client#MetaImageComponent': 'hasGenerateImageFn',
  '@payloadcms/plugin-seo/client#MetaTitleComponent': 'hasGenerateTitleFn',
  '@payloadcms/plugin-seo/client#PreviewComponent': 'hasGenerateURLFn',
} as const

const authorizeGenerate = async ({ req }: { req: PayloadRequest }): Promise<void> => {
  if (!req.user) {
    throw new UnauthorizedError(req.t)
  }

  await canAccessAdmin({ req })
}
