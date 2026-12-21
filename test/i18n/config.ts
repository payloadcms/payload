/**
 * This test suites primarily tests the i18n types (in this config.ts, the ComponentWithCustomI18n.tsx and ComponentWithDefaultI18n.tsx) and the i18n functionality in the admin UI.
 *
 * Thus, please do not remove any ts-expect-error comments in this test suite. This test suite will eventually have to be compiled to ensure there are no type errors.
 */

import type {
  DefaultTranslationKeys,
  NestedKeysStripped,
  TFunction,
} from '@payloadcms/translations'

import { fileURLToPath } from 'node:url'
const filename = fileURLToPath(import.meta.url)
const dirname = path.dirname(filename)

import path from 'path'

import { buildConfigWithDefaults } from '../buildConfigWithDefaults.js'
import { devUser } from '../credentials.js'

const customTranslationsObject = {
  en: {
    general: {
      test: 'My custom translation',
    },
  },
}

export type CustomTranslationsObject = typeof customTranslationsObject.en
export type CustomTranslationsKeys = NestedKeysStripped<CustomTranslationsObject>

export default buildConfigWithDefaults({
  suite: 'i18n',
  config: {
    admin: {
      components: {
        afterDashboard: [
          '/ComponentWithDefaultI18n.js#ComponentWithDefaultI18n',
          '/ComponentWithCustomI18n.js#ComponentWithCustomI18n',
        ],
      },
      importMap: {
        baseDir: path.resolve(dirname),
      },
    },
    collections: [
      {
        slug: 'collection1',
        fields: [
          {
            name: 'i18nFieldLabel',
            type: 'text',
            label: {
              en: 'en-label',
              es: 'es-label',
            },
          },
          {
            name: 'fieldDefaultI18nValid',
            type: 'text',
            label: ({ t }) => t('fields:addLabel'),
          },
          {
            name: 'fieldDefaultI18nInvalid',
            type: 'text',
            // @ts-expect-error // Keep the ts-expect-error comment. This NEEDS to throw an error
            label: ({ t }) => t('fields:addLabel2'),
          },
          {
            name: 'fieldCustomI18nValidDefault',
            type: 'text',
            label: ({ t }: { t: TFunction<CustomTranslationsKeys | DefaultTranslationKeys> }) =>
              t('fields:addLabel'),
          },
          {
            name: 'fieldCustomI18nValidCustom',
            type: 'text',
            label: ({ t }: { t: TFunction<CustomTranslationsKeys | DefaultTranslationKeys> }) =>
              t('general:test'),
          },
          {
            name: 'i18nBlocks',
            type: 'blocks',
            blocks: [
              {
                slug: 'i18nBlock',
                fields: [
                  {
                    name: 'text',
                    type: 'text',
                  },
                ],
              },
            ],
          },
          {
            name: 'fieldCustomI18nInvalid',
            type: 'text',
            label: ({ t }: { t: TFunction<CustomTranslationsKeys | DefaultTranslationKeys> }) =>
              // @ts-expect-error // Keep the ts-expect-error comment. This NEEDS to throw an error
              t('fields:addLabel2'),
          },
        ],
        labels: {
          plural: {
            en: 'EN Collection 1s',
            es: 'ES Collection 1s',
          },
          singular: {
            en: 'EN Collection 1',
            es: 'ES Collection 1',
          },
        },
        versions: false,
      },
    ],
    globals: [
      {
        slug: 'global',
        fields: [{ name: 'text', type: 'text' }],
        label: {
          en: 'EN Global',
          es: 'ES Global',
        },
        versions: false,
      },
    ],
    i18n: {
      translations: customTranslationsObject,
    },
    typescript: {
      outputFile: path.resolve(dirname, 'payload-types.ts'),
    },
  },
  seed: async (payload) => {
    await payload.create({
      collection: 'users',
      data: {
        email: devUser.email,
        password: devUser.password,
      },
      overrideAccess: true,
    })
  },
})
