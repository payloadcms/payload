import type { Payload, User, Where } from 'payload'

import path from 'path'
import { createLocalReq } from 'payload'
import { fileURLToPath } from 'url'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'

import type { NextRESTClient } from '../__helpers/shared/NextRESTClient.js'
import type {
  ArrayField,
  BlocksField,
  LocalizedPost,
  LocalizedSort,
  Nested,
  RelationshipLocalized,
  WithLocalizedRelationship,
} from './payload-types.js'

import { isMongoose, mongooseList } from '../__helpers/shared/isMongoose.js'
import { devUser } from '../credentials.js'

// eslint-disable-next-line payload/no-relative-monorepo-imports
import { copyDataFromLocaleHandler } from '../../packages/ui/src/utilities/copyDataFromLocale.js'
import { it as test } from '../__helpers/int/vitest.js'
import { idToString } from '../__helpers/shared/idToString.js'
import { initPayloadInt } from '../__helpers/shared/initPayloadInt.js'
import { arrayCollectionSlug } from './collections/Array/index.js'
import { groupSlug } from './collections/Group/index.js'
import { nestedToArrayAndBlockCollectionSlug } from './collections/NestedToArrayAndBlock/index.js'
import { noLocalizedFieldsCollectionSlug } from './collections/NoLocalizedFields/index.js'
import { tabSlug } from './collections/Tab/index.js'
import {
  publishSharedCollectionLocales,
  publishSharedGlobalLocales,
} from './helpers/publishLocales.js'
import {
  allFieldsLocalizedSlug,
  defaultLocale,
  defaultLocale as englishLocale,
  englishTitle,
  globalWithDraftsSlug,
  hungarianLocale,
  localeValidationBlockSlug,
  localeValidationGlobalSlug,
  localeValidationSlug,
  localizedDateFieldsSlug,
  localizedDraftsSlug,
  localizedFieldAccessSlug,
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

const collection = localizedPostsSlug
const global = 'global-text'
let payload: Payload
let restClient: NextRESTClient

const filename = fileURLToPath(import.meta.url)
const dirname = path.dirname(filename)

describe('Localization', () => {
  beforeAll(async () => {
    ;({ payload, restClient } = await initPayloadInt(dirname))
  })

  afterAll(async () => {
    await payload.destroy()
  })

  describe('localized draft preservation', () => {
    const createdDocuments: { collection: string; id: number | string }[] = []

    afterEach(async () => {
      for (const doc of createdDocuments) {
        await payload.delete({ id: doc.id, collection: doc.collection as any })
      }
      createdDocuments.length = 0
    })

    it('should preserve other published collection locales when unpublishing with a pending draft', async () => {
      const doc = await publishSharedCollectionLocales({ payload })

      createdDocuments.push({ id: doc.id, collection: allFieldsLocalizedSlug })

      await payload.update({
        collection: allFieldsLocalizedSlug,
        id: doc.id,
        locale: spanishLocale,
        draft: true,
        data: { _status: 'draft', text: 'Spanish draft' },
      })

      await payload.update({
        collection: allFieldsLocalizedSlug,
        id: doc.id,
        locale: defaultLocale,
        data: { _status: 'draft', text: 'English unpublished' },
      })

      const stored = await payload.db.findOne({
        collection: allFieldsLocalizedSlug,
        locale: 'all',
        where: { id: { equals: doc.id } },
      })

      expect(stored.text.es).toBe('spanish published')
      expect(stored._status.es).toBe('published')
    })

    it('should preserve other published global locales when unpublishing with a pending draft', async () => {
      await publishSharedGlobalLocales({ payload })

      await payload.updateGlobal({
        slug: localizedStatusSharedGlobalSlug,
        locale: spanishLocale,
        draft: true,
        data: { _status: 'draft', localizedText: 'Spanish draft' },
      })

      await payload.updateGlobal({
        slug: localizedStatusSharedGlobalSlug,
        locale: defaultLocale,
        data: { _status: 'draft', localizedText: 'English unpublished' },
      })

      const stored = await payload.db.findGlobal({
        slug: localizedStatusSharedGlobalSlug,
        locale: 'all',
      })

      expect(stored.localizedText.es).toBe(spanishTitle)
      expect(stored._status.es).toBe('published')
    })

    it.each(['localized', 'shared'] as const)(
      'should preserve collection status when field access denies draft status changes during a %s edit',
      async (editType) => {
        const doc = await payload.create({
          collection: publicationFieldAccessSlug as any,
          data: { _status: 'published', sharedText: 'Published shared value', title: 'Published' },
          overrideAccess: true,
        })

        createdDocuments.push({ id: doc.id, collection: publicationFieldAccessSlug })

        await payload.update({
          id: doc.id,
          collection: publicationFieldAccessSlug as any,
          data: {
            _status: 'draft',
            title: 'Localized draft',
            ...(editType === 'shared' ? { sharedText: 'Shared draft' } : {}),
          },
          draft: true,
          locale: defaultLocale,
          overrideAccess: false,
        })

        const draft = await payload.findByID({
          id: doc.id,
          collection: publicationFieldAccessSlug as any,
          draft: true,
          locale: defaultLocale,
          overrideAccess: true,
        })

        expect(draft.title).toBe('Localized draft')
        expect(draft._status).toBe('published')
        expect(draft.sharedText).toBe(
          editType === 'shared' ? 'Shared draft' : 'Published shared value',
        )
      },
    )

    it.each(['localized', 'shared'] as const)(
      'should preserve global status when field access denies draft status changes during a %s edit',
      async (editType) => {
        await payload.updateGlobal({
          slug: publicationFieldAccessGlobalSlug as any,
          data: { _status: 'published', sharedText: 'Published shared value', title: 'Published' },
          overrideAccess: true,
        })

        await payload.updateGlobal({
          slug: publicationFieldAccessGlobalSlug as any,
          data: {
            _status: 'draft',
            title: 'Localized draft',
            ...(editType === 'shared' ? { sharedText: 'Shared draft' } : {}),
          },
          draft: true,
          locale: defaultLocale,
          overrideAccess: false,
        })

        const versions = await payload.findGlobalVersions({
          slug: publicationFieldAccessGlobalSlug as any,
          limit: 1,
          locale: defaultLocale,
          overrideAccess: true,
          sort: '-updatedAt',
          where: { latest: { equals: true } },
        })

        const draft = versions.docs[0]!.version

        expect(draft.title).toBe('Localized draft')
        expect(draft._status).toBe('published')
        expect(draft.sharedText).toBe(
          editType === 'shared' ? 'Shared draft' : 'Published shared value',
        )
      },
    )

    it.each(['sharedArray', 'sharedBlocks'] as const)(
      'should preserve other locale status when only a localized child of global %s changes',
      async (fieldName) => {
        const row = {
          ...(fieldName === 'sharedBlocks' ? { blockType: 'shared-content' } : {}),
          localizedText: 'English published',
          sharedText: 'Shared published value',
        }
        const published = await payload.updateGlobal({
          slug: localizedStatusSharedGlobalSlug as any,
          data: { _status: 'published', [fieldName]: [row] },
          locale: defaultLocale,
        })
        const id = published[fieldName][0].id

        await payload.updateGlobal({
          slug: localizedStatusSharedGlobalSlug as any,
          data: {
            _status: 'published',
            [fieldName]: [{ ...row, id, localizedText: 'Spanish published' }],
          },
          locale: spanishLocale,
        })
        await payload.updateGlobal({
          slug: localizedStatusSharedGlobalSlug as any,
          data: {
            _status: 'draft',
            [fieldName]: [
              {
                id,
                ...(fieldName === 'sharedBlocks' ? { blockType: 'shared-content' } : {}),
                localizedText: 'English draft',
              },
            ],
          },
          draft: true,
          locale: defaultLocale,
        })
        const draft = await payload.findGlobal({
          slug: localizedStatusSharedGlobalSlug as any,
          draft: true,
          locale: 'all',
        })

        expect(draft._status.en).toBe('draft')
        expect(draft._status.es).toBe('published')
        expect(draft[fieldName][0].sharedText).toBe('Shared published value')
        expect(draft[fieldName][0].localizedText.en).toBe('English draft')
        expect(draft[fieldName][0].localizedText.es).toBe('Spanish published')
      },
    )

    it('should retain other locale content when publishing a shared array deletion', async () => {
      const doc = await publishSharedCollectionLocales({
        payload,
        data: { nonLocalizedArray: [{ localizedItem: 'Published row' }] },
      })

      createdDocuments.push({ id: doc.id, collection: allFieldsLocalizedSlug })

      await payload.update({
        id: doc.id,
        collection: allFieldsLocalizedSlug,
        data: { _status: 'published', nonLocalizedArray: null },
        locale: defaultLocale,
      })
      const published = await payload.findByID({
        id: doc.id,
        collection: allFieldsLocalizedSlug,
        draft: false,
        locale: 'all',
      })

      expect(published.nonLocalizedArray).toEqual([])
      expect(published.text!.en).toBe('english published')
      expect(published.text!.es).toBe('spanish published')
      expect(published._status!.en).toBe('published')
      expect(published._status!.es).toBe('published')
    })

    it('should draft all locales when a shared array is cleared with null', async () => {
      const doc = await publishSharedCollectionLocales({
        payload,
        data: { nonLocalizedArray: [{ localizedItem: 'Published row' }] },
      })

      createdDocuments.push({ id: doc.id, collection: allFieldsLocalizedSlug })

      await payload.update({
        id: doc.id,
        collection: allFieldsLocalizedSlug,
        data: { _status: 'draft', nonLocalizedArray: null },
        draft: true,
        locale: defaultLocale,
        overrideAccess: true,
      })

      const draft = await payload.findByID({
        id: doc.id,
        collection: allFieldsLocalizedSlug,
        draft: true,
        locale: 'all',
        overrideAccess: true,
      })

      expect(draft.nonLocalizedArray).toEqual([])
      expect(draft._status!.en).toBe('draft')
      expect(draft._status!.es).toBe('draft')
    })
  })

  describe('count with localized field query', () => {
    const createdIDs: Array<number | string> = []

    afterEach(async () => {
      for (const id of createdIDs) {
        await payload.delete({ collection: localizedPostsSlug, id })
      }
      createdIDs.length = 0
    })

    it('should respect the requested locale and agree with find', async () => {
      const doc = await payload.create({
        collection: localizedPostsSlug,
        data: { title: 'count-en' },
        locale: englishLocale,
      })
      createdIDs.push(doc.id)

      await payload.update({
        id: doc.id,
        collection: localizedPostsSlug,
        data: { title: 'count-es' },
        locale: spanishLocale,
      })

      const englishWhere = { title: { equals: 'count-en' } }

      const { totalDocs: countEn } = await payload.count({
        collection: localizedPostsSlug,
        locale: englishLocale,
        where: englishWhere,
      })

      const { docs: findEn } = await payload.find({
        collection: localizedPostsSlug,
        locale: englishLocale,
        where: englishWhere,
      })

      // count must agree with find for a localized-field query
      expect(countEn).toBe(findEn.length)
      expect(countEn).toBe(1)

      // The same value must not match in a locale where the field holds a different value
      const { totalDocs: countEsForEnglishTitle } = await payload.count({
        collection: localizedPostsSlug,
        locale: spanishLocale,
        where: englishWhere,
      })

      expect(countEsForEnglishTitle).toBe(0)
    })
  })

  describe('Localization with fallback true', () => {
    let post1: LocalizedPost
    let postWithLocalizedData: LocalizedPost

    beforeAll(async () => {
      post1 = await payload.create({
        collection,
        data: {
          title: englishTitle,
        },
      })

      postWithLocalizedData = await payload.create({
        collection,
        data: {
          title: englishTitle,
        },
      })

      await payload.update({
        id: postWithLocalizedData.id,
        collection,
        data: {
          title: spanishTitle,
        },
        locale: spanishLocale,
      })

      await payload.updateGlobal({
        slug: global,
        data: {
          text: spanishTitle,
        },
        locale: spanishLocale,
      })

      await payload.updateGlobal({
        slug: global,
        data: {
          text: englishTitle,
        },
        locale: englishLocale,
      })
    })

    describe('Localized text', () => {
      it('create english', async () => {
        const allDocs = await payload.find({
          collection,
          where: {
            title: { equals: post1.title },
          },
        })
        expect(allDocs.docs).toContainEqual(expect.objectContaining(post1))
      })

      it('add spanish translation', async () => {
        const updated = await payload.update({
          id: post1.id,
          collection,
          data: {
            title: spanishTitle,
          },
          locale: spanishLocale,
        })

        expect(updated.title).toEqual(spanishTitle)

        const localized: any = await payload.findByID({
          id: post1.id,
          collection,
          locale: 'all',
        })

        expect(localized.title.en).toEqual(englishTitle)
        expect(localized.title.es).toEqual(spanishTitle)
      })

      it('should fallback to english translation when empty', async () => {
        await payload.update({
          id: post1.id,
          collection,
          data: {
            title: '',
          },
          locale: spanishLocale,
        })

        const retrievedInSpanish = await payload.findByID({
          id: post1.id,
          collection,
          locale: spanishLocale,
        })

        expect(retrievedInSpanish.title).toEqual(englishTitle)

        const localizedFallback: any = await payload.findByID({
          id: post1.id,
          collection,
          locale: 'all',
        })

        expect(localizedFallback.title.en).toEqual(englishTitle)
        expect(localizedFallback.title.es).toEqual('')
      })

      it('should show correct fallback data for arrays', async () => {
        const localizedArrayPost = await payload.create({
          collection: arrayCollectionSlug,
          data: {
            items: [
              {
                text: 'localized array item',
              },
            ],
          },
        })

        const resultAllLocales: any = await payload.findByID({
          id: localizedArrayPost.id,
          collection: arrayCollectionSlug,
          locale: 'all',
        })

        expect(resultAllLocales.items.en[0].text).toEqual('localized array item')
        expect(resultAllLocales.items.es).toEqual(undefined)

        const resultSpanishLocale: any = await payload.findByID({
          id: localizedArrayPost.id,
          collection: arrayCollectionSlug,
          locale: spanishLocale,
        })

        expect(resultSpanishLocale.items[0].text).toEqual('localized array item')
      })

      it('should fallback to spanish translation when empty and locale-specific fallback is provided', async () => {
        const localizedFallback: any = await payload.findByID({
          id: postWithLocalizedData.id,
          collection,
          locale: portugueseLocale,
        })

        expect(localizedFallback.title).toEqual(spanishTitle)
      })

      it('should respect fallback none', async () => {
        const localizedFallback: any = await payload.findByID({
          id: postWithLocalizedData.id,
          collection,
          locale: portugueseLocale,
          fallbackLocale: 'none',
        })

        expect(localizedFallback.title).not.toBeDefined()
      })

      describe('fallback locales', () => {
        let englishData
        let spanishData
        let localizedDoc

        beforeAll(async () => {
          englishData = {
            localizedCheckbox: false,
          }
          spanishData = {
            localizedCheckbox: true,
            title: 'spanish title',
          }

          localizedDoc = await payload.create({
            collection: localizedPostsSlug,
            data: englishData,
            locale: englishLocale,
          })

          await payload.update({
            id: localizedDoc.id,
            collection: localizedPostsSlug,
            data: spanishData,
            locale: spanishLocale,
          })
          await payload.update({
            id: localizedDoc.id,
            collection: localizedPostsSlug,
            data: { localizedCheckbox: true },
            locale: portugueseLocale,
          })
        })

        it('should return localized fields using fallbackLocale specified in the requested locale config', async () => {
          const portugueseDoc = await payload.findByID({
            id: localizedDoc.id,
            collection: localizedPostsSlug,
            locale: portugueseLocale,
          })

          expect(portugueseDoc.title).toStrictEqual(spanishData.title)
          expect(portugueseDoc.localizedCheckbox).toStrictEqual(true)
        })
      })

      describe('querying', () => {
        let localizedPost: LocalizedPost
        beforeEach(async () => {
          const { id } = await payload.create({
            collection,
            data: {
              title: englishTitle,
            },
          })

          localizedPost = await payload.update({
            id,
            collection,
            data: {
              title: spanishTitle,
            },
            locale: spanishLocale,
          })
        })

        it('unspecified locale returns default', async () => {
          const localized = await payload.findByID({
            id: localizedPost.id,
            collection,
          })

          expect(localized.title).toEqual(englishTitle)
        })

        it('specific locale - same as default', async () => {
          const localized = await payload.findByID({
            id: localizedPost.id,
            collection,
            locale: defaultLocale,
          })

          expect(localized.title).toEqual(englishTitle)
        })

        it('specific locale - not default', async () => {
          const localized = await payload.findByID({
            id: localizedPost.id,
            collection,
            locale: spanishLocale,
          })

          expect(localized.title).toEqual(spanishTitle)
        })

        it('all locales', async () => {
          const localized: any = await payload.findByID({
            id: localizedPost.id,
            collection,
            locale: 'all',
          })

          expect(localized.title.en).toEqual(englishTitle)
          expect(localized.title.es).toEqual(spanishTitle)
        })

        it('rest all locales with all', async () => {
          const response = await restClient.GET(`/${collection}/${localizedPost.id}`, {
            query: {
              locale: 'all',
            },
          })

          expect(response.status).toBe(200)
          const localized = await response.json()

          expect(localized.title.en).toEqual(englishTitle)
          expect(localized.title.es).toEqual(spanishTitle)
        })

        it('rest all locales with asterisk', async () => {
          const response = await restClient.GET(`/${collection}/${localizedPost.id}`, {
            query: {
              locale: '*',
            },
          })

          expect(response.status).toBe(200)
          const localized = await response.json()

          expect(localized.title.en).toEqual(englishTitle)
          expect(localized.title.es).toEqual(spanishTitle)
        })

        it('by localized field value - default locale', async () => {
          const result = await payload.find({
            collection,
            where: {
              title: {
                equals: englishTitle,
              },
            },
          })

          expect(result.docs.map(({ id }) => id)).toContain(localizedPost.id)
        })

        it('by localized field value - alternate locale', async () => {
          const result = await payload.find({
            collection,
            locale: spanishLocale,
            where: {
              title: {
                equals: spanishTitle,
              },
            },
          })

          expect(result.docs.map(({ id }) => id)).toContain(localizedPost.id)
        })

        it('by localized field value - opposite locale???', async () => {
          const result = await payload.find({
            collection,
            locale: 'all',
            where: {
              'title.es': {
                equals: spanishTitle,
              },
            },
          })

          expect(result.docs.map(({ id }) => id)).toContain(localizedPost.id)
        })

        it('by localized field value with sorting', async () => {
          const doc_1 = await payload.create({ collection, data: { title: 'word_b' } })
          const doc_2 = await payload.create({ collection, data: { title: 'word_a' } })
          const doc_3 = await payload.create({ collection, data: { title: 'word_c' } })

          await payload.create({ collection, data: { title: 'others_c' } })

          const { docs } = await payload.find({
            collection,
            sort: 'title',
            where: {
              title: {
                like: 'word',
              },
            },
          })

          expect(docs).toHaveLength(3)
          expect(docs[0].id).toBe(doc_2.id)
          expect(docs[1].id).toBe(doc_1.id)
          expect(docs[2].id).toBe(doc_3.id)
        })

        if (mongooseList.includes(process.env.PAYLOAD_DATABASE)) {
          describe('Localized sorting', () => {
            let localizedAccentPostOne: LocalizedPost
            let localizedAccentPostTwo: LocalizedPost
            beforeEach(async () => {
              localizedAccentPostOne = await payload.create({
                collection,
                data: {
                  title: 'non accent post',
                  localizedDescription: 'something',
                },
                locale: englishLocale,
              })

              localizedAccentPostTwo = await payload.create({
                collection,
                data: {
                  title: 'accent post',
                  localizedDescription: 'veterinarian',
                },
                locale: englishLocale,
              })

              await payload.update({
                id: localizedAccentPostOne.id,
                collection,
                data: {
                  title: 'non accent post',
                  localizedDescription: 'valami',
                },
                locale: hungarianLocale,
              })

              await payload.update({
                id: localizedAccentPostTwo.id,
                collection,
                data: {
                  title: 'accent post',
                  localizedDescription: 'állatorvos',
                },
                locale: hungarianLocale,
              })
            })

            it('should sort alphabetically even with accented letters', async () => {
              const sortByDescriptionQuery = await payload.find({
                collection,
                sort: 'description',
                where: {
                  title: {
                    like: 'accent',
                  },
                },
                locale: hungarianLocale,
              })

              expect(sortByDescriptionQuery.docs[0].id).toEqual(localizedAccentPostTwo.id)
            })
          })
        }
      })
    })

    describe('Localized date', () => {
      it('can create a localized date', async () => {
        const document = await payload.create({
          collection: localizedDateFieldsSlug,
          data: {
            localizedDate: new Date().toISOString(),
            date: new Date().toISOString(),
          },
        })
        expect(document.localizedDate).toBeTruthy()
      })

      it('data is typed as string', async () => {
        const document = await payload.create({
          collection: localizedDateFieldsSlug,
          data: {
            localizedDate: new Date().toISOString(),
            date: new Date().toISOString(),
          },
        })

        expect(typeof document.localizedDate).toBe('string')
        expect(typeof document.date).toBe('string')
      })
    })

    describe('Localized Sort Count', () => {
      const expectedTotalDocs = 5
      const posts: LocalizedSort[] = []
      beforeAll(async () => {
        for (let i = 1; i <= expectedTotalDocs; i++) {
          const post = await payload.create({
            collection: localizedSortSlug,
            data: {
              date: new Date().toISOString(),
              title: `EN ${i}`,
            },
            locale: englishLocale,
          })

          posts.push(post)

          await payload.update({
            id: post.id,
            collection: localizedSortSlug,
            data: {
              date: new Date().toISOString(),
              title: `ES ${i}`,
            },
            locale: spanishLocale,
          })
        }
      })

      it('should have correct totalDocs when unsorted', async () => {
        const simpleQuery = await payload.find({
          collection: localizedSortSlug,
        })
        const sortByIdQuery = await payload.find({
          collection: localizedSortSlug,
          sort: 'id',
        })

        expect(simpleQuery.totalDocs).toEqual(expectedTotalDocs)
        expect(sortByIdQuery.totalDocs).toEqual(expectedTotalDocs)
      })

      // https://github.com/payloadcms/payload/issues/4889
      it('should have correct totalDocs when sorted by localized fields', async () => {
        const sortByTitleQuery = await payload.find({
          collection: localizedSortSlug,
          sort: 'title',
        })
        const sortByDateQuery = await payload.find({
          collection: localizedSortSlug,
          sort: 'date',
        })

        expect(sortByTitleQuery.totalDocs).toEqual(expectedTotalDocs)
        expect(sortByDateQuery.totalDocs).toEqual(expectedTotalDocs)
      })

      it('should return correct order when sorted by localized fields', async () => {
        const { docs: docsAsc } = await payload.find({
          collection: localizedSortSlug,
          sort: 'title',
        })
        docsAsc.forEach((doc, i) => {
          expect(posts[i].id).toBe(doc.id)
        })

        const { docs: docsDesc } = await payload.find({
          collection: localizedSortSlug,
          sort: '-title',
        })
        docsDesc.forEach((doc, i) => {
          expect(posts.at(posts.length - i - 1).id).toBe(doc.id)
        })

        // Test with words
        const randomWords = [
          'sunset',
          'whisper',
          'lighthouse',
          'harmony',
          'crystal',
          'thunder',
          'meadow',
          'voyage',
          'echo',
          'quicksand',
        ]

        const randomWordsSpanish = [
          'atardecer',
          'susurro',
          'faro',
          'armonía',
          'cristal',
          'trueno',
          'pradera',
          'viaje',
          'eco',
          'arenas movedizas',
        ]

        expect(randomWords).toHaveLength(randomWordsSpanish.length)

        const randomWordsPosts: (number | string)[] = []

        for (let i = 0; i < randomWords.length; i++) {
          const en = randomWords[i]
          const post = await payload.create({ collection: 'localized-sort', data: { title: en } })
          const es = randomWordsSpanish[i]
          await payload.update({
            collection: 'localized-sort',
            data: { title: es },
            id: post.id,
            locale: 'es',
          })

          randomWordsPosts.push(post.id)
        }

        const ascSortedWordsEn = randomWords.toSorted((a, b) => a.localeCompare(b))
        const descSortedWordsEn = randomWords.toSorted((a, b) => b.localeCompare(a))

        const q = { id: { in: randomWordsPosts } }

        const { docs: randomWordsEnAsc } = await payload.find({
          collection: localizedSortSlug,
          sort: 'title',
          where: q,
        })
        randomWordsEnAsc.forEach((doc, i) => {
          expect(ascSortedWordsEn[i]).toBe(doc.title)
        })

        const { docs: randomWordsEnDesc } = await payload.find({
          collection: localizedSortSlug,
          sort: '-title',
          where: q,
        })

        randomWordsEnDesc.forEach((doc, i) => {
          expect(descSortedWordsEn[i]).toBe(doc.title)
        })

        // Test sorting for Spanish locale
        const ascSortedWordsEs = randomWordsSpanish.toSorted((a, b) => a.localeCompare(b))
        const descSortedWordsEs = randomWordsSpanish.toSorted((a, b) => b.localeCompare(a))

        // Fetch sorted words in Spanish (ascending)
        const { docs: randomWordsEsAsc } = await payload.find({
          collection: localizedSortSlug,
          sort: 'title',
          where: q,
          locale: 'es',
        })

        randomWordsEsAsc.forEach((doc, i) => {
          expect(ascSortedWordsEs[i]).toBe(doc.title)
        })

        // Fetch sorted words in Spanish (descending)
        const { docs: randomWordsEsDesc } = await payload.find({
          collection: localizedSortSlug,
          sort: '-title',
          where: q,
          locale: 'es',
        })

        randomWordsEsDesc.forEach((doc, i) => {
          expect(descSortedWordsEs[i]).toBe(doc.title)
        })
      })
    })

    describe('Localized Relationship', () => {
      let localizedRelation: LocalizedPost
      let localizedRelation2: LocalizedPost
      let withRelationship: WithLocalizedRelationship

      beforeAll(async () => {
        localizedRelation = await createLocalizedPost({
          title: {
            [defaultLocale]: relationEnglishTitle,
            [spanishLocale]: relationSpanishTitle,
          },
        })
        localizedRelation2 = await createLocalizedPost({
          title: {
            [defaultLocale]: relationEnglishTitle2,
            [spanishLocale]: relationSpanishTitle2,
          },
        })

        withRelationship = await payload.create({
          collection: withLocalizedRelSlug,
          data: {
            localizedRelationHasManyField: [localizedRelation.id, localizedRelation2.id],
            localizedRelationMultiRelationTo: {
              relationTo: localizedPostsSlug,
              value: localizedRelation.id,
            },
            localizedRelationMultiRelationToHasMany: [
              { relationTo: localizedPostsSlug, value: localizedRelation.id },
              { relationTo: localizedPostsSlug, value: localizedRelation2.id },
            ],
            localizedRelationship: localizedRelation.id,
          },
        })
      })

      describe('regular relationship', () => {
        it('can query localized relationship', async () => {
          const result = await payload.find({
            collection: withLocalizedRelSlug,
            where: {
              'localizedRelationship.title': {
                equals: localizedRelation.title,
              },
            },
          })

          expect(result.docs[0].id).toEqual(withRelationship.id)
        })

        it('specific locale', async () => {
          const result = await payload.find({
            collection: withLocalizedRelSlug,
            locale: spanishLocale,
            where: {
              'localizedRelationship.title': {
                equals: relationSpanishTitle,
              },
            },
          })

          expect(result.docs[0].id).toEqual(withRelationship.id)
        })

        it('all locales', async () => {
          const result = await payload.find({
            collection: withLocalizedRelSlug,
            locale: 'all',
            where: {
              'localizedRelationship.title.es': {
                equals: relationSpanishTitle,
              },
            },
          })

          expect(result.docs[0].id).toEqual(withRelationship.id)
        })

        it('populates relationships with all locales', async () => {
          // the relationship fields themselves are localized on this collection
          const result: any = await payload.find({
            collection: relationshipLocalizedSlug,
            depth: 1,
            locale: 'all',
          })

          expect(result.docs[0].relationship.en.id).toBeDefined()
          expect(result.docs[0].relationshipHasMany.en[0].id).toBeDefined()
          expect(result.docs[0].relationMultiRelationTo.en.value.id).toBeDefined()
          expect(result.docs[0].relationMultiRelationToHasMany.en[0].value.id).toBeDefined()
          expect(result.docs[0].arrayField.en[0].nestedRelation.id).toBeDefined()
        })
      })

      describe('relationship - hasMany', () => {
        // An explicit locale must not hide that the path goes into related documents, so a negated
        // operator still matches when any one related document matches.
        it('should match any related document for a negated operator with an explicit locale', async () => {
          const relatedIDs: LocalizedPost['id'][] = []
          let docID: RelationshipLocalized['id'] | undefined

          try {
            for (const title of ['negated-locale-matching', 'negated-locale-other']) {
              const related = await payload.create({
                collection: localizedPostsSlug,
                data: { title },
                overrideAccess: true,
              })

              relatedIDs.push(related.id)
            }

            const doc = await payload.create({
              collection: relationshipLocalizedSlug,
              data: { relationshipHasMany: relatedIDs },
              overrideAccess: true,
            })

            docID = doc.id

            const result = await payload.find({
              collection: relationshipLocalizedSlug,
              overrideAccess: true,
              where: {
                and: [
                  { id: { equals: doc.id } },
                  { 'relationshipHasMany.en.title': { not_equals: 'negated-locale-matching' } },
                ],
              },
            })

            expect(result.docs.map(({ id }) => id)).toEqual([doc.id])
          } finally {
            if (docID !== undefined) {
              await payload.delete({
                id: docID,
                collection: relationshipLocalizedSlug,
                overrideAccess: true,
              })
            }

            for (const id of relatedIDs) {
              await payload.delete({ id, collection: localizedPostsSlug, overrideAccess: true })
            }
          }
        })

        it('default locale', async () => {
          const result = await payload.find({
            collection: withLocalizedRelSlug,
            where: {
              'localizedRelationHasManyField.title': {
                equals: localizedRelation.title,
              },
            },
          })

          expect(result.docs.map(({ id }) => id)).toContain(withRelationship.id)

          // Second relationship
          const result2 = await payload.find({
            collection: withLocalizedRelSlug,
            where: {
              'localizedRelationHasManyField.title': {
                equals: localizedRelation2.title,
              },
            },
          })

          expect(result2.docs.map(({ id }) => id)).toContain(withRelationship.id)
        })

        it('specific locale', async () => {
          const result = await payload.find({
            collection: withLocalizedRelSlug,
            locale: spanishLocale,
            where: {
              'localizedRelationHasManyField.title': {
                equals: relationSpanishTitle,
              },
            },
          })

          expect(result.docs[0].id).toEqual(withRelationship.id)

          // Second relationship
          const result2 = await payload.find({
            collection: withLocalizedRelSlug,
            locale: spanishLocale,
            where: {
              'localizedRelationHasManyField.title': {
                equals: relationSpanishTitle2,
              },
            },
          })

          expect(result2.docs[0].id).toEqual(withRelationship.id)
        })

        it('relationship population uses locale', async () => {
          const result = await payload.findByID({
            id: withRelationship.id,
            collection: withLocalizedRelSlug,
            depth: 1,
            locale: spanishLocale,
          })
          expect((result.localizedRelationship as LocalizedPost).title).toEqual(
            relationSpanishTitle,
          )
        })

        it('all locales', async () => {
          const queryRelation = (where: Where) => {
            return payload.find({
              collection: withLocalizedRelSlug,
              locale: 'all',
              where,
            })
          }

          const result = await queryRelation({
            'localizedRelationHasManyField.title.en': {
              equals: relationEnglishTitle,
            },
          })

          expect(result.docs.map(({ id }) => id)).toContain(withRelationship.id)

          // First relationship - spanish
          const result2 = await queryRelation({
            'localizedRelationHasManyField.title.es': {
              equals: relationSpanishTitle,
            },
          })

          expect(result2.docs.map(({ id }) => id)).toContain(withRelationship.id)

          // Second relationship - english
          const result3 = await queryRelation({
            'localizedRelationHasManyField.title.en': {
              equals: relationEnglishTitle2,
            },
          })

          expect(result3.docs.map(({ id }) => id)).toContain(withRelationship.id)

          // Second relationship - spanish
          const result4 = await queryRelation({
            'localizedRelationHasManyField.title.es': {
              equals: relationSpanishTitle2,
            },
          })

          expect(result4.docs[0].id).toEqual(withRelationship.id)
        })
      })

      describe('relationTo multi', () => {
        it('by id', async () => {
          const result = await payload.find({
            collection: withLocalizedRelSlug,
            where: {
              'localizedRelationMultiRelationTo.value': {
                equals: localizedRelation.id,
              },
            },
          })

          expect(result.docs[0].id).toEqual(withRelationship.id)

          // Second relationship
          const result2 = await payload.find({
            collection: withLocalizedRelSlug,
            locale: spanishLocale,
            where: {
              'localizedRelationMultiRelationTo.value': {
                equals: localizedRelation.id,
              },
            },
          })

          expect(result2.docs[0].id).toEqual(withRelationship.id)
        })
      })

      describe('relationTo multi hasMany', () => {
        it('by id', async () => {
          const result = await payload.find({
            collection: withLocalizedRelSlug,
            where: {
              'localizedRelationMultiRelationToHasMany.value': {
                equals: localizedRelation.id,
              },
            },
          })

          expect(result.docs[0].id).toEqual(withRelationship.id)

          // First relationship - spanish locale
          const result2 = await payload.find({
            collection: withLocalizedRelSlug,
            locale: spanishLocale,
            where: {
              'localizedRelationMultiRelationToHasMany.value': {
                equals: localizedRelation.id,
              },
            },
          })

          expect(result2.docs[0].id).toEqual(withRelationship.id)

          // Second relationship
          const result3 = await payload.find({
            collection: withLocalizedRelSlug,
            where: {
              'localizedRelationMultiRelationToHasMany.value': {
                equals: localizedRelation2.id,
              },
            },
          })

          expect(result3.docs[0].id).toEqual(withRelationship.id)

          // Second relationship - spanish locale
          const result4 = await payload.find({
            collection: withLocalizedRelSlug,
            where: {
              'localizedRelationMultiRelationToHasMany.value': {
                equals: localizedRelation2.id,
              },
            },
          })

          expect(result4.docs[0].id).toEqual(withRelationship.id)
        })
      })
    })

    describe('Localized - arrays with nested localized fields', () => {
      it('should allow moving rows and retain existing row locale data', async () => {
        const globalArray: any = await payload.findGlobal({
          slug: 'global-array',
        })

        const reversedArrayRows = [...globalArray.array].reverse()

        const updatedGlobal = await payload.updateGlobal({
          slug: 'global-array',
          data: {
            array: reversedArrayRows,
          },
          locale: 'all',
        })

        expect(updatedGlobal.array[0].text.en).toStrictEqual('test en 2')
        expect(updatedGlobal.array[0].text.es).toStrictEqual('test es 2')
      })
    })

    describe('Localized - custom validator context', () => {
      const translations = { en: 'English text', es: 'Spanish text' }

      afterEach(async () => {
        await payload.delete({ collection: localeValidationSlug, overrideAccess: true, where: {} })
      })

      test('should validate matching translated siblings and persist every locale', async () => {
        const doc = await payload.create({
          collection: localeValidationSlug,
          data: { confirmation: translations, matchingText: translations } as any,
          // @ts-expect-error locale all writes are supported at runtime
          locale: 'all',
          overrideAccess: true,
        })
        const refetched: any = await payload.findByID({
          collection: localeValidationSlug,
          id: doc.id,
          locale: 'all',
          overrideAccess: true,
        })

        expect(refetched.matchingText).toEqual(translations)
        expect(refetched.confirmation).toEqual(translations)
      })

      test('should reject a mismatched translation and identify its locale', async () => {
        await expect(
          payload.create({
            collection: localeValidationSlug,
            data: {
              confirmation: { ...translations, es: 'Different' },
              matchingText: translations,
            } as any,
            // @ts-expect-error locale all writes are supported at runtime
            locale: 'all',
            overrideAccess: true,
          }),
        ).rejects.toThrow('Matching Text (es)')
      })

      test('should validate a partial update against stored translated siblings', async () => {
        const doc = await payload.create({
          collection: localeValidationSlug,
          data: { confirmation: translations, matchingText: translations } as any,
          // @ts-expect-error locale all writes are supported at runtime
          locale: 'all',
          overrideAccess: true,
        })

        await payload.update({
          collection: localeValidationSlug,
          id: doc.id,
          data: { matchingText: { es: translations.es } } as any,
          // @ts-expect-error locale all writes are supported at runtime
          locale: 'all',
          overrideAccess: true,
        })

        const refetched: any = await payload.findByID({
          collection: localeValidationSlug,
          id: doc.id,
          locale: 'all',
          overrideAccess: true,
        })

        expect(refetched.matchingText).toEqual(translations)
        expect(refetched.confirmation).toEqual(translations)
      })

      test('should project nested arrays inside named tabs for a custom validator', async () => {
        const doc = await payload.create({
          collection: localeValidationSlug,
          data: {
            arrayText: translations,
            settings: { rows: [{ confirmation: translations }] },
          } as any,
          // @ts-expect-error locale all writes are supported at runtime
          locale: 'all',
          overrideAccess: true,
        })
        const refetched: any = await payload.findByID({
          collection: localeValidationSlug,
          id: doc.id,
          locale: 'all',
          overrideAccess: true,
        })

        expect(refetched.arrayText).toEqual(translations)
        expect(refetched.settings.rows[0].confirmation).toEqual(translations)
      })

      test('should project the nearest referenced block context through nested groups', async () => {
        const doc = await payload.create({
          collection: localeValidationSlug,
          data: {
            confirmation: translations,
            layout: [
              {
                blockType: localeValidationBlockSlug,
                confirmation: translations,
                nested: { confirmation: translations, matchingText: translations },
              },
            ],
          } as any,
          // @ts-expect-error locale all writes are supported at runtime
          locale: 'all',
          overrideAccess: true,
        })
        const refetched: any = await payload.findByID({
          collection: localeValidationSlug,
          id: doc.id,
          locale: 'all',
          overrideAccess: true,
        })

        expect(refetched.layout[0].nested.matchingText).toEqual(translations)
        expect(refetched.layout[0].confirmation).toEqual(translations)
      })

      test('should preserve JSON locale-like keys while projecting validation context', async () => {
        const localizedJSON = { en: { en: 'English JSON' }, es: { en: 'Spanish JSON' } }
        const sharedJSON = { en: 'shared JSON' }
        const doc = await payload.create({
          collection: localeValidationSlug,
          data: {
            localizedJSON,
            sharedJSON,
            jsonText: { en: 'English JSON', es: 'Spanish JSON' },
          } as any,
          // @ts-expect-error locale all writes are supported at runtime
          locale: 'all',
          overrideAccess: true,
        })
        const refetched: any = await payload.findByID({
          collection: localeValidationSlug,
          id: doc.id,
          locale: 'all',
          overrideAccess: true,
        })

        expect(refetched.localizedJSON).toEqual(localizedJSON)
        expect(refetched.sharedJSON).toEqual(sharedJSON)
      })

      test('should project global validation context for each locale', async () => {
        await payload.updateGlobal({
          slug: localeValidationGlobalSlug,
          data: { confirmation: translations, matchingText: translations } as any,
          locale: 'all',
          overrideAccess: true,
        })
        const refetched: any = await payload.findGlobal({
          slug: localeValidationGlobalSlug,
          locale: 'all',
          overrideAccess: true,
        })

        expect(refetched.matchingText).toEqual(translations)
        expect(refetched.confirmation).toEqual(translations)
      })

      test('should keep single locale custom validation behavior unchanged', async () => {
        const doc = await payload.create({
          collection: localeValidationSlug,
          data: { confirmation: translations.en, matchingText: translations.en },
          locale: 'en',
          overrideAccess: true,
        })
        const refetched = await payload.findByID({
          collection: localeValidationSlug,
          id: doc.id,
          locale: 'en',
          overrideAccess: true,
        })

        expect(refetched.matchingText).toBe(translations.en)
      })
    })

    describe('Localized - global length validation', () => {
      it('should persist each locale on a global write with locale all', async () => {
        await payload.updateGlobal({
          slug: 'global-text',
          data: {
            localizedTextWithLength: {
              en: 'valid english',
              es: 'valido en es',
            },
          },
          locale: 'all',
        })

        const refetched: any = await payload.findGlobal({ slug: 'global-text', locale: 'all' })

        expect(refetched.localizedTextWithLength.en).toStrictEqual('valid english')
        expect(refetched.localizedTextWithLength.es).toStrictEqual('valido en es')
      })

      it('should reject a global write where one locale violates minLength with locale all', async () => {
        await expect(
          payload.updateGlobal({
            slug: 'global-text',
            data: {
              localizedTextWithLength: {
                en: 'valid english',
                es: 'no',
              },
            },
            locale: 'all',
          }),
        ).rejects.toThrow('Localized Text With Length (es)')
      })
    })

    describe('Localized - nested length validation', () => {
      it('should reject a locale that violates minLength on a localized scalar inside a non-localized group', async () => {
        await expect(
          payload.create({
            collection: allFieldsLocalizedSlug,
            data: {
              text: { en: 'valid text', es: 'valido es' },
              nonLocalizedGroup: {
                localizedText: { en: 'group english', es: 'no' },
                nonLocalizedText: 'shared',
              },
            } as any,
            locale: 'all',
          }),
        ).rejects.toThrow('Localized Text (es)')
      })

      it('should reject a locale that violates minLength on a localized scalar inside a non-localized array', async () => {
        await expect(
          payload.create({
            collection: allFieldsLocalizedSlug,
            data: {
              text: { en: 'valid text', es: 'valido es' },
              nonLocalizedArray: [{ localizedItem: { en: 'array english', es: 'no' } }],
            } as any,
            locale: 'all',
          }),
        ).rejects.toThrow('Localized Item (es)')
      })
    })

    describe('Localized - required', () => {
      it('should update without passing all required fields', async () => {
        const newDoc = await payload.create({
          collection: withRequiredLocalizedFields,
          data: {
            nav: {
              layout: [
                {
                  blockType: 'text',
                  text: 'laiwejfilwaje',
                },
              ],
            },
            title: 'hello',
          },
        })

        await payload.update({
          id: newDoc.id,
          collection: withRequiredLocalizedFields,
          data: {
            nav: {
              layout: [
                {
                  blockType: 'number',
                  number: 12,
                },
              ],
            },
            title: 'en espanol, big bird',
          },
          locale: spanishLocale,
        })

        const updatedDoc = await payload.update({
          id: newDoc.id,
          collection: withRequiredLocalizedFields,
          data: {
            title: 'hello x2',
          },
        })

        expect(updatedDoc.nav.layout[0].blockType).toStrictEqual('text')

        const spanishDoc = await payload.findByID({
          id: newDoc.id,
          collection: withRequiredLocalizedFields,
          locale: spanishLocale,
        })

        expect(spanishDoc.nav.layout[0].blockType).toStrictEqual('number')
      })
    })

    describe('Localized - GraphQL', () => {
      let token
      let client

      it('should allow user to login and retrieve populated localized field', async () => {
        const query = `mutation {
        loginUser(email: "dev@payloadcms.com", password: "test") {
          token
          user {
            relation {
              title
            }
          }
        }
      }`

        const { data } = await restClient
          .GRAPHQL_POST({
            body: JSON.stringify({ query }),
            query: { locale: 'en' },
          })
          .then((res) => res.json())
        const result = data.loginUser

        expect(typeof result.token).toStrictEqual('string')
        expect(typeof result.user.relation.title).toStrictEqual('string')

        token = result.token
      })

      it('should allow retrieval of populated localized fields within meUser', async () => {
        const query = `query {
        meUser {
          user {
            id
            relation {
              title
            }
          }
        }
      }`

        const { data } = await restClient
          .GRAPHQL_POST({
            body: JSON.stringify({ query }),
            headers: {
              Authorization: `JWT ${token}`,
            },
            query: { locale: 'en' },
          })
          .then((res) => res.json())
        const result = data.meUser

        expect(typeof result.user.relation.title).toStrictEqual('string')
      })

      it('should create and update collections', async () => {
        const create = `mutation {
        createLocalizedPost(
          data: {
            title: "${englishTitle}"
          }
          locale: ${defaultLocale}
        ) {
          id
          title
        }
      }`

        const { data } = await restClient
          .GRAPHQL_POST({
            body: JSON.stringify({ query: create }),
            headers: {
              Authorization: `JWT ${token}`,
            },
            query: { locale: 'en' },
          })
          .then((res) => res.json())
        const createResult = data.createLocalizedPost

        const update = `mutation {
        updateLocalizedPost(
          id: ${payload.db.defaultIDType === 'number' ? createResult.id : `"${createResult.id}"`},
          data: {
            title: "${spanishTitle}"
          }
          locale: ${spanishLocale}
        ) {
          title
        }
      }`

        const { data: updateData } = await restClient
          .GRAPHQL_POST({
            body: JSON.stringify({ query: update }),
            headers: {
              Authorization: `JWT ${token}`,
            },
            query: { locale: 'en' },
          })
          .then((res) => res.json())
        const updateResult = updateData.updateLocalizedPost

        const result = await payload.findByID({
          id: createResult.id,
          collection: localizedPostsSlug,
          locale: 'all',
        })

        expect(createResult.title).toStrictEqual(englishTitle)
        expect(updateResult.title).toStrictEqual(spanishTitle)
        expect(result.title[defaultLocale]).toStrictEqual(englishTitle)
        expect(result.title[spanishLocale]).toStrictEqual(spanishTitle)
      })

      it('should query multiple locales', async () => {
        const englishDoc = await payload.create({
          collection: localizedPostsSlug,
          data: {
            title: englishTitle,
          },
          locale: defaultLocale,
        })
        const spanishDoc = await payload.create({
          collection: localizedPostsSlug,
          data: {
            title: spanishTitle,
          },
          locale: spanishLocale,
        })
        const query = `
      {
        es: LocalizedPost(id: ${idToString(spanishDoc.id, payload)}, locale: es) {
          title
        }
        en: LocalizedPost(id: ${idToString(englishDoc.id, payload)}, locale: en) {
          title
        }
      }
      `

        const { data: multipleLocaleData } = await restClient
          .GRAPHQL_POST({
            body: JSON.stringify({ query }),
            headers: {
              Authorization: `JWT ${token}`,
            },
            query: { locale: 'en' },
          })
          .then((res) => res.json())

        const { en, es } = multipleLocaleData

        expect(en.title).toStrictEqual(englishTitle)
        expect(es.title).toStrictEqual(spanishTitle)
      })
    })

    describe('Localized - Arrays', () => {
      let docID

      beforeAll(async () => {
        const englishDoc = await payload.create({
          collection: arrayCollectionSlug,
          data: {
            items: [
              {
                text: englishTitle,
              },
            ],
          },
        })

        docID = englishDoc.id
      })

      it('should use default locale as fallback', async () => {
        const spanishDoc = await payload.findByID({
          id: docID,
          collection: arrayCollectionSlug,
          locale: spanishLocale,
        })

        expect(spanishDoc.items[0].text).toStrictEqual(englishTitle)
      })

      it('should use empty array as value', async () => {
        const updatedSpanishDoc = await payload.update({
          id: docID,
          collection: arrayCollectionSlug,
          data: {
            items: [],
          },
          fallbackLocale: false,
          locale: spanishLocale,
        })

        expect(updatedSpanishDoc.items).toStrictEqual(null)
      })

      it('should allow optional fallback data', async () => {
        const englishDoc = await payload.create({
          collection: arrayCollectionSlug,
          data: {
            items: [
              {
                text: englishTitle,
              },
            ],
          },
          locale: defaultLocale,
        })

        await payload.update({
          id: englishDoc.id,
          collection: arrayCollectionSlug,
          data: {
            items: [],
          },
          locale: spanishLocale,
        })

        const docWithoutFallback = await payload.findByID({
          id: englishDoc.id,
          collection: arrayCollectionSlug,
          locale: spanishLocale,
        })

        if (isMongoose(payload)) {
          // eslint-disable-next-line vitest/no-conditional-expect
          expect(docWithoutFallback.items).toStrictEqual(null)
        } else {
          // TODO: build out compatability with SQL databases
          // Currently SQL databases always fallback since the localized values are joined in.
          // The join only has 2 states, undefined or the localized value of the requested locale.
          // If the localized value is not in the DB, there is no way to know if the value should fallback or not so we fallback if fallbackLocale is truthy.
          // In MongoDB the value can be set to null, which allows us to know that the value should fallback.
          // eslint-disable-next-line vitest/no-conditional-expect
          expect(docWithoutFallback.items).toStrictEqual(englishDoc.items)
        }
      })

      it('should use fallback value if setting null', async () => {
        await payload.update({
          id: docID,
          collection: arrayCollectionSlug,
          data: {
            items: [],
          },
          locale: spanishLocale,
        })

        const updatedSpanishDoc = await payload.update({
          id: docID,
          collection: arrayCollectionSlug,
          data: {
            items: null,
          },
          locale: spanishLocale,
        })

        // should return the value of the fallback locale
        expect(updatedSpanishDoc.items[0].text).toStrictEqual(englishTitle)
      })
    })

    describe('Localized - Field Paths', () => {
      it('should allow querying by non-localized field names ending in a locale', async () => {
        await payload.update({
          id: post1.id,
          collection,
          data: {
            children: post1.id,
            group: {
              children: 'something',
            },
          },
        })

        const { docs: relationshipDocs } = await restClient
          .GET(`/${collection}`, {
            query: {
              where: {
                children: {
                  in: post1.id,
                },
              },
            },
          })
          .then((res) => res.json())

        expect(relationshipDocs.map(({ id }) => id)).toContain(post1.id)

        const { docs: nestedFieldDocs } = await restClient
          .GET(`/${collection}`, {
            query: {
              where: {
                'group.children': {
                  contains: 'some',
                },
              },
            },
          })
          .then((res) => res.json())

        expect(nestedFieldDocs.map(({ id }) => id)).toContain(post1.id)
      })
    })

    describe('Nested To Array And Block', () => {
      it('should be equal to the created document', async () => {
        const { id, blocks } = await payload.create({
          collection: nestedToArrayAndBlockCollectionSlug,
          data: {
            blocks: [
              {
                array: [
                  {
                    text: 'english',
                    textNotLocalized: 'test',
                  },
                ],
                blockType: 'block',
              },
            ],
          },
          locale: defaultLocale,
        })

        await payload.update({
          id,
          collection: nestedToArrayAndBlockCollectionSlug,
          data: {
            blocks: (blocks as { array: { text: string }[] }[]).map((block) => ({
              ...block,
              array: block.array.map((item) => ({ ...item, text: 'spanish' })),
            })),
          },
          locale: spanishLocale,
        })

        const docDefaultLocale = await payload.findByID({
          id,
          collection: nestedToArrayAndBlockCollectionSlug,
          locale: defaultLocale,
        })

        const docSpanishLocale = await payload.findByID({
          id,
          collection: nestedToArrayAndBlockCollectionSlug,
          locale: spanishLocale,
        })

        const rowDefault = docDefaultLocale.blocks[0].array[0]
        const rowSpanish = docSpanishLocale.blocks[0].array[0]

        expect(rowDefault.text).toEqual('english')
        expect(rowDefault.textNotLocalized).toEqual('test')
        expect(rowSpanish.text).toEqual('spanish')
        expect(rowSpanish.textNotLocalized).toEqual('test')
      })
    })

    describe('Duplicate Collection', () => {
      const createdFieldAccessIDs: (number | string)[] = []

      afterEach(async () => {
        for (const id of createdFieldAccessIDs) {
          await payload.delete({ id, collection: localizedFieldAccessSlug })
        }
        createdFieldAccessIDs.length = 0
      })

      it('should not copy any locale of a field denied by read access when duplicating', async () => {
        const source = await payload.create({
          collection: localizedFieldAccessSlug,
          data: {
            notes: 'english notes',
            title: englishTitle,
          },
          locale: defaultLocale,
        })

        createdFieldAccessIDs.push(source.id)

        await payload.update({
          id: source.id,
          collection: localizedFieldAccessSlug,
          data: {
            notes: 'spanish notes',
            title: spanishTitle,
          },
          locale: spanishLocale,
        })

        const duplicate = await payload.duplicate({
          id: source.id,
          collection: localizedFieldAccessSlug,
          locale: defaultLocale,
          overrideAccess: false,
        })

        createdFieldAccessIDs.push(duplicate.id)

        const allLocales = await payload.findByID({
          id: duplicate.id,
          collection: localizedFieldAccessSlug,
          locale: 'all',
        })

        expect.soft(allLocales.title).toStrictEqual({ en: englishTitle, es: spanishTitle })
        expect.soft(allLocales.notes?.en ?? null).toBeNull()
        expect(allLocales.notes?.es ?? null).toBeNull()
      })

      it('should duplicate localized document', async () => {
        const localizedPost = await payload.create({
          collection: localizedPostsSlug,
          data: {
            localizedCheckbox: true,
            title: englishTitle,
          },
          locale: defaultLocale,
        })

        const id = localizedPost.id.toString()

        await payload.update({
          id,
          collection: localizedPostsSlug,
          data: {
            localizedCheckbox: false,
            title: spanishTitle,
          },
          locale: spanishLocale,
        })

        const result = await payload.duplicate({
          id,
          collection: localizedPostsSlug,
          locale: defaultLocale,
        })

        const allLocales = await payload.findByID({
          id: result.id,
          collection: localizedPostsSlug,
          locale: 'all',
        })

        // check fields
        expect(result.title).toStrictEqual(englishTitle)

        expect(allLocales.title.es).toStrictEqual(spanishTitle)

        expect(allLocales.localizedCheckbox.en).toBeTruthy()
        expect(allLocales.localizedCheckbox.es).toBeFalsy()
      })

      it('should duplicate with localized blocks', async () => {
        // This test covers a few things:
        // 1. make sure we can duplicate localized blocks
        //    - in relational DBs, we need to create new block / array IDs
        //    - and this needs to be done recursively for all block / array fields
        // 2. make sure localized arrays / blocks work inside of localized groups / tabs
        //    - this is covered with myTab.group.nestedArray2
        // 3. the field schema for `nav` is within an unnamed tab, which tests that we
        //    properly recursively loop through all field structures / types

        const englishText = 'english'
        const spanishText = 'spanish'
        const doc = await payload.create({
          collection: withRequiredLocalizedFields,
          data: {
            nav: {
              layout: [
                {
                  blockType: 'text',
                  text: englishText,
                  nestedArray: [
                    {
                      text: 'hello',
                      l2: [
                        {
                          l3: [
                            {
                              l4: [
                                {
                                  superNestedText: 'hello',
                                },
                              ],
                            },
                          ],
                        },
                      ],
                    },
                    {
                      text: 'goodbye',
                      l2: [
                        {
                          l3: [
                            {
                              l4: [
                                {
                                  superNestedText: 'goodbye',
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
            },
            myTab: {
              text: 'hello',
              group: {
                nestedText: 'hello',
                nestedArray2: [
                  {
                    nestedText: 'hello',
                  },
                  {
                    nestedText: 'goodbye',
                  },
                ],
              },
            },
            title: 'hello',
          },
          locale: defaultLocale,
        })

        await payload.update({
          id: doc.id,
          collection: withRequiredLocalizedFields,
          data: {
            nav: {
              layout: [
                {
                  blockType: 'text',
                  text: spanishText,
                  nestedArray: [
                    {
                      text: 'hola',
                      l2: [
                        {
                          l3: [
                            {
                              l4: [
                                {
                                  superNestedText: 'hola',
                                },
                              ],
                            },
                          ],
                        },
                      ],
                    },
                    {
                      text: 'adios',
                      l2: [
                        {
                          l3: [
                            {
                              l4: [
                                {
                                  superNestedText: 'adios',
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
            },
            title: 'hello',
            myTab: {
              text: 'hola',
              group: {
                nestedText: 'hola',
                nestedArray2: [
                  {
                    nestedText: 'hola',
                  },
                  {
                    nestedText: 'adios',
                  },
                ],
              },
            },
          },
          locale: spanishLocale,
        })

        const result = await payload.duplicate({
          id: doc.id,
          collection: withRequiredLocalizedFields,
          locale: defaultLocale,
        })

        const allLocales = await payload.findByID({
          id: result.id,
          collection: withRequiredLocalizedFields,
          locale: 'all',
        })

        // check fields
        expect(result.nav.layout[0].text).toStrictEqual(englishText)

        expect(allLocales.nav.layout.en[0].text).toStrictEqual(englishText)
        expect(allLocales.nav.layout.es[0].text).toStrictEqual(spanishText)

        expect(allLocales.myTab.group.en.nestedText).toStrictEqual('hello')
        expect(allLocales.myTab.group.en.nestedArray2[0].nestedText).toStrictEqual('hello')
        expect(allLocales.myTab.group.en.nestedArray2[1].nestedText).toStrictEqual('goodbye')

        expect(allLocales.myTab.group.es.nestedText).toStrictEqual('hola')
        expect(allLocales.myTab.group.es.nestedArray2[0].nestedText).toStrictEqual('hola')
        expect(allLocales.myTab.group.es.nestedArray2[1].nestedText).toStrictEqual('adios')
      })

      it('should retain non-localized fields when duplicating select locales', async () => {
        const post = await payload.create({
          collection,
          data: {
            title: englishTitle,
            description: 'keep me',
          },
        })

        await payload.update({
          id: post.id,
          collection,
          data: {
            title: spanishTitle,
          },
          locale: spanishLocale,
        })

        const duplicated = await payload.duplicate({
          id: post.id,
          collection,
          selectedLocales: [spanishLocale],
        })

        const allLocales = await payload.findByID({
          id: duplicated.id,
          collection,
          locale: 'all',
        })

        expect(allLocales?.title?.en).toBe(undefined)
        expect(allLocales?.title?.es).toBe(spanishTitle)
        expect(allLocales?.description).toBe('keep me')
      })
    })

    describe('Localized group and tabs', () => {
      it('should properly create/update/read localized group field', async () => {
        const result = await payload.create({
          collection: groupSlug,
          data: {
            groupLocalized: {
              title: 'hello en',
            },
          },
          locale: englishLocale,
        })

        expect(result.groupLocalized?.title).toBe('hello en')

        await payload.update({
          collection: groupSlug,
          locale: spanishLocale,
          id: result.id,
          data: {
            groupLocalized: {
              title: 'hello es',
            },
          },
        })

        const docEn = await payload.findByID({
          collection: groupSlug,
          locale: englishLocale,
          id: result.id,
        })
        const docEs = await payload.findByID({
          collection: groupSlug,
          locale: spanishLocale,
          id: result.id,
        })

        expect(docEn.groupLocalized.title).toBe('hello en')
        expect(docEs.groupLocalized.title).toBe('hello es')
      })

      it('should properly create/update/read localized field inside of group', async () => {
        const result = await payload.create({
          collection: groupSlug,
          locale: englishLocale,
          data: {
            group: {
              title: 'hello en',
            },
          },
        })

        expect(result.group.title).toBe('hello en')

        await payload.update({
          collection: groupSlug,
          locale: spanishLocale,
          id: result.id,
          data: {
            group: {
              title: 'hello es',
            },
          },
        })

        const docEn = await payload.findByID({
          collection: groupSlug,
          locale: englishLocale,
          id: result.id,
        })
        const docEs = await payload.findByID({
          collection: groupSlug,
          locale: spanishLocale,
          id: result.id,
        })

        expect(docEn.group.title).toBe('hello en')
        expect(docEs.group.title).toBe('hello es')
      })

      it('should properly create/update/read deep localized field inside of group', async () => {
        const result = await payload.create({
          collection: groupSlug,
          locale: englishLocale,
          data: {
            deep: {
              blocks: [
                {
                  blockType: 'first',
                  title: 'hello en',
                },
              ],
              array: [{ title: 'hello en' }],
            },
          },
        })

        expect(result.deep.array[0].title).toBe('hello en')

        await payload.update({
          collection: groupSlug,
          locale: spanishLocale,
          id: result.id,
          data: {
            deep: {
              blocks: [
                {
                  blockType: 'first',
                  title: 'hello es',
                  id: result.deep.blocks[0].id,
                },
              ],
              array: [
                {
                  id: result.deep.array[0].id,
                  title: 'hello es',
                },
              ],
            },
          },
        })

        const docEn = await payload.findByID({
          collection: groupSlug,
          locale: englishLocale,
          id: result.id,
        })
        const docEs = await payload.findByID({
          collection: groupSlug,
          locale: spanishLocale,
          id: result.id,
        })

        expect(docEn.deep.array[0].title).toBe('hello en')
        expect(docEn.deep.blocks[0].title).toBe('hello en')
        expect(docEs.deep.array[0].title).toBe('hello es')
        expect(docEs.deep.blocks[0].title).toBe('hello es')
      })

      it('should create/updated/read localized group with row field', async () => {
        const doc = await payload.create({
          collection: 'groups',
          data: {
            groupLocalizedRow: {
              text: 'hello world',
            },
          },
          locale: 'en',
        })

        expect(doc.groupLocalizedRow.text).toBe('hello world')

        const docES = await payload.update({
          collection: 'groups',
          data: {
            groupLocalizedRow: {
              text: 'hola world or something',
            },
          },
          locale: 'es',
          id: doc.id,
        })

        expect(docES.groupLocalizedRow.text).toBe('hola world or something')

        // check if docES didnt break EN
        const docEN = await payload.findByID({ collection: 'groups', id: doc.id, locale: 'en' })
        expect(docEN.groupLocalizedRow.text).toBe('hello world')

        const all = await payload.findByID({ collection: 'groups', id: doc.id, locale: 'all' })

        expect(all.groupLocalizedRow.en.text).toBe('hello world')
        expect(all.groupLocalizedRow.es.text).toBe('hola world or something')
      })

      it('should not crash on empty localized tab', async () => {
        const result = await payload.create({
          collection: tabSlug,
          locale: englishLocale,
          data: {
            tabLocalized: {},
          },
        })

        expect(result).toBeTruthy()
      })

      it('should properly create/update/read array field inside localized tab field', async () => {
        const result = await payload.create({
          collection: tabSlug,
          locale: englishLocale,
          data: {
            tabLocalized: {
              title: 'hello en',
            },
          },
        })

        expect(result.tabLocalized?.title).toBe('hello en')

        await payload.update({
          collection: tabSlug,
          locale: spanishLocale,
          id: result.id,
          data: {
            tabLocalized: {
              title: 'hello es',
            },
          },
        })

        const docEn = await payload.findByID({
          collection: tabSlug,
          locale: englishLocale,
          id: result.id,
        })

        const docEs = await payload.findByID({
          collection: tabSlug,
          locale: spanishLocale,
          id: result.id,
        })

        expect(docEn.tabLocalized.title).toBe('hello en')
        expect(docEs.tabLocalized.title).toBe('hello es')
      })

      it('should properly create/update/read localized tab field', async () => {
        const result = await payload.create({
          collection: tabSlug,
          locale: englishLocale,
          data: {
            tabLocalized: {
              array: [
                {
                  title: 'hello en',
                },
              ],
            },
          },
        })

        expect(result.tabLocalized.array[0].title).toBe('hello en')

        await payload.update({
          collection: tabSlug,
          locale: spanishLocale,
          id: result.id,
          data: {
            tabLocalized: {
              array: [{ title: 'hello es' }],
            },
          },
        })

        const docEn = await payload.findByID({
          collection: tabSlug,
          locale: englishLocale,
          id: result.id,
        })

        const docEs = await payload.findByID({
          collection: tabSlug,
          locale: spanishLocale,
          id: result.id,
        })

        expect(docEn.tabLocalized.array[0].title).toBe('hello en')
        expect(docEs.tabLocalized.array[0].title).toBe('hello es')
      })

      it('should properly create/update/read localized field inside of tab', async () => {
        const result = await payload.create({
          collection: tabSlug,
          locale: englishLocale,
          data: {
            tab: {
              title: 'hello en',
            },
          },
        })

        expect(result.tab.title).toBe('hello en')

        await payload.update({
          collection: tabSlug,
          locale: spanishLocale,
          id: result.id,
          data: {
            tab: {
              title: 'hello es',
            },
          },
        })

        const docEn = await payload.findByID({
          collection: tabSlug,
          locale: englishLocale,
          id: result.id,
        })
        const docEs = await payload.findByID({
          collection: tabSlug,
          locale: spanishLocale,
          id: result.id,
        })

        expect(docEn.tab.title).toBe('hello en')
        expect(docEs.tab.title).toBe('hello es')
      })

      it('should properly create/update/read deep localized field inside of tab', async () => {
        const result = await payload.create({
          collection: tabSlug,
          locale: englishLocale,
          data: {
            deep: {
              blocks: [
                {
                  blockType: 'first',
                  title: 'hello en',
                },
              ],
              array: [{ title: 'hello en' }],
            },
          },
        })

        expect(result.deep.array[0].title).toBe('hello en')

        await payload.update({
          collection: tabSlug,
          locale: spanishLocale,
          id: result.id,
          data: {
            deep: {
              blocks: [
                {
                  blockType: 'first',
                  title: 'hello es',
                  id: result.deep.blocks[0].id,
                },
              ],
              array: [
                {
                  id: result.deep.array[0].id,
                  title: 'hello es',
                },
              ],
            },
          },
        })

        const docEn = await payload.findByID({
          collection: tabSlug,
          locale: englishLocale,
          id: result.id,
        })
        const docEs = await payload.findByID({
          collection: tabSlug,
          locale: spanishLocale,
          id: result.id,
        })

        expect(docEn.deep.array[0].title).toBe('hello en')
        expect(docEn.deep.blocks[0].title).toBe('hello en')
        expect(docEs.deep.array[0].title).toBe('hello es')
        expect(docEs.deep.blocks[0].title).toBe('hello es')
      })

      it('should properly isolate locales for a group inside a localized tab', async () => {
        const docEs = await payload.create({
          collection: tabSlug,
          locale: spanishLocale,
          data: {
            tabLocalized: {
              group: {
                heading: 'Spanish heading',
              },
            },
          },
        })

        await payload.update({
          collection: tabSlug,
          locale: englishLocale,
          id: docEs.id,
          data: {
            tabLocalized: {
              group: {
                heading: 'English heading',
              },
            },
          },
        })

        const readEn = await payload.findByID({
          collection: tabSlug,
          locale: englishLocale,
          id: docEs.id,
        })

        const readEs = await payload.findByID({
          collection: tabSlug,
          locale: spanishLocale,
          id: docEs.id,
        })

        expect(readEn.tabLocalized.group.heading).toBe('English heading')
        expect(readEs.tabLocalized.group.heading).toBe('Spanish heading')
      })
    })

    // Nested localized fields do no longer have their localized property stripped in
    // this monorepo, as this is handled at runtime.
    describe('nested localized field sanitization', () => {
      it('ensure nested localized fields keep localized property in monorepo', () => {
        const collection = payload.collections['localized-within-localized'].config

        expect(collection.fields[0].tabs[0].fields[0].localized).toBeDefined()
        expect(collection.fields[1].fields[0].localized).toBeDefined()
        expect(collection.fields[2].blocks[0].fields[0].localized).toBeDefined()
        expect(collection.fields[3].fields[0].localized).toBeDefined()
      })
    })

    describe('nested blocks', () => {
      let id
      it('should allow creating nested blocks per locale', async () => {
        const doc = await payload.create({
          collection: 'blocks-fields',
          data: {
            content: [
              {
                blockType: 'blockInsideBlock',
                array: [
                  {
                    link: {
                      label: 'English 1',
                    },
                  },
                  {
                    link: {
                      label: 'English 2',
                    },
                  },
                ],
                content: [
                  {
                    blockType: 'textBlock',
                    text: 'hello',
                  },
                ],
              },
            ],
          },
        })

        id = doc.id

        const retrievedInEN = await payload.findByID({
          collection: 'blocks-fields',
          id,
        })

        await payload.update({
          collection: 'blocks-fields',
          id,
          locale: 'es',
          data: {
            content: [
              {
                blockType: 'blockInsideBlock',
                array: [
                  {
                    link: {
                      label: 'Spanish 1',
                    },
                  },
                  {
                    link: {
                      label: 'Spanish 2',
                    },
                  },
                ],
                content: [
                  {
                    blockType: 'textBlock',
                    text: 'hola',
                  },
                ],
              },
            ],
          },
        })

        const retrieved = await payload.findByID({
          collection: 'blocks-fields',
          id,
          locale: 'all',
        })

        expect(retrieved.content.en[0].content).toHaveLength(1)
        expect(retrieved.content.es[0].content).toHaveLength(1)

        expect(retrieved.content.en[0].array[0].link.label).toStrictEqual('English 1')
        expect(retrieved.content.en[0].array[1].link.label).toStrictEqual('English 2')

        expect(retrieved.content.es[0].array[0].link.label).toStrictEqual('Spanish 1')
        expect(retrieved.content.es[0].array[1].link.label).toStrictEqual('Spanish 2')
      })
    })

    describe('nested arrays', () => {
      it('should not duplicate block rows for blocks within localized array fields', async () => {
        const randomDoc = (
          await payload.find({
            collection: 'localized-posts',
            depth: 0,
          })
        ).docs[0]

        const randomDoc2 = (
          await payload.find({
            collection: 'localized-posts',
            depth: 0,
          })
        ).docs[1]

        const blocksWithinArrayEN = [
          {
            blockName: '1',
            blockType: 'someBlock',
            relationWithinBlock: randomDoc.id,
            myGroup: {
              text: 'hello in english 1',
            },
          },
          {
            blockName: '2',
            blockType: 'someBlock',
            relationWithinBlock: randomDoc.id,
            myGroup: {
              text: 'hello in english 2',
            },
          },
          {
            blockName: '3',
            blockType: 'someBlock',
            relationWithinBlock: randomDoc.id,
            myGroup: {
              text: 'hello in english 3',
            },
          },
        ]

        const blocksWithinArrayES = [
          {
            blockName: '1',
            blockType: 'someBlock',
            relationWithinBlock: randomDoc2.id,
            myGroup: {
              text: 'hello in spanish 1',
            },
          },
          {
            blockName: '2',
            blockType: 'someBlock',
            relationWithinBlock: randomDoc2.id,
            myGroup: {
              text: 'hello in spanish 2',
            },
          },
          {
            blockName: '3',
            blockType: 'someBlock',
            relationWithinBlock: randomDoc2.id,
            myGroup: {
              text: 'hello in spanish 3',
            },
          },
        ]

        const createdEnDoc = await payload.create({
          collection: 'nested-arrays',
          locale: 'en',
          depth: 0,
          data: {
            arrayWithBlocks: [
              {
                blocksWithinArray: blocksWithinArrayEN as any,
              },
            ],
          },
        })

        const updatedEsDoc = await payload.update({
          collection: 'nested-arrays',
          id: createdEnDoc.id,
          depth: 0,
          locale: 'es',
          data: {
            arrayWithBlocks: [
              {
                blocksWithinArray: blocksWithinArrayES as any,
              },
            ],
          },
        })

        const esArrayBlocks = updatedEsDoc.arrayWithBlocks[0].blocksWithinArray
        // recursively remove any id field within esArrayRow
        const removeId = (obj) => {
          if (obj instanceof Object) {
            delete obj.id
            Object.values(obj).forEach(removeId)
          }
        }
        removeId(esArrayBlocks)
        removeId(createdEnDoc.arrayWithBlocks[0].blocksWithinArray)

        expect(esArrayBlocks).toEqual(blocksWithinArrayES)
        expect(createdEnDoc.arrayWithBlocks[0].blocksWithinArray).toEqual(blocksWithinArrayEN)

        // pull enDoc again and make sure the update of esDoc did not mess with the data of enDoc
        const enDoc2 = await payload.findByID({
          id: createdEnDoc.id,
          collection: 'nested-arrays',
          locale: 'en',
          depth: 0,
        })
        removeId(enDoc2.arrayWithBlocks[0].blocksWithinArray)
        expect(enDoc2.arrayWithBlocks[0].blocksWithinArray).toEqual(blocksWithinArrayEN)
      })

      it('should update localized relation within unLocalized array', async () => {
        const randomTextDoc = (
          await payload.find({
            collection: 'localized-posts',
            depth: 0,
          })
        ).docs[0]
        const randomTextDoc2 = (
          await payload.find({
            collection: 'localized-posts',
            depth: 0,
          })
        ).docs[1]

        const createdEnDoc = await payload.create({
          collection: 'nested-arrays',
          locale: 'en',
          depth: 0,
          data: {
            arrayWithLocalizedRelation: [
              {
                localizedRelation: randomTextDoc.id,
              },
            ],
          },
        })

        const updatedEsDoc = await payload.update({
          collection: 'nested-arrays',
          id: createdEnDoc.id,
          depth: 0,
          locale: 'es',
          data: {
            arrayWithLocalizedRelation: [
              {
                id: createdEnDoc.arrayWithLocalizedRelation[0].id,
                localizedRelation: randomTextDoc2.id,
              },
            ],
          },
        })

        expect(updatedEsDoc.arrayWithLocalizedRelation).toHaveLength(1)
        expect(updatedEsDoc.arrayWithLocalizedRelation[0].localizedRelation).toBe(randomTextDoc2.id)

        expect(createdEnDoc.arrayWithLocalizedRelation).toHaveLength(1)
        expect(createdEnDoc.arrayWithLocalizedRelation[0].localizedRelation).toBe(randomTextDoc.id)

        // pull enDoc again and make sure the update of esDoc did not mess with the data of enDoc
        const enDoc2 = await payload.findByID({
          id: createdEnDoc.id,
          collection: 'nested-arrays',
          locale: 'en',
          depth: 0,
        })
        expect(enDoc2.arrayWithLocalizedRelation).toHaveLength(1)
        expect(enDoc2.arrayWithLocalizedRelation[0].localizedRelation).toBe(randomTextDoc.id)
      })
    })

    describe('nested fields', () => {
      it('should update localized block', async () => {
        const doc = await payload.create({
          collection: 'blocks-fields',
          locale: 'en',
          data: {
            content: [
              {
                blockType: 'blockInsideBlock',
                content: [
                  {
                    blockType: 'textBlock',
                    text: 'some-text',
                  },
                ],
              },
            ],
          },
        })

        const updated = await payload.update({
          id: doc.id,
          collection: 'blocks-fields',
          data: {
            id: doc.id,
            content: [
              {
                // This can't be added in Postgres because you'd get a duplicate ID error
                // since the parent is localized, and the primary key in the block table
                // consists only of the ID. That's why it's removed in `copyToLocale`.
                // id: doc.content?.[0]?.id,
                blockName: null,
                array: [],
                blockType: 'blockInsideBlock',
                content: [
                  {
                    // Same as above.
                    // id: doc.content?.[0]?.content?.[0]?.id,
                    text: 'some-text',
                    blockName: null,
                    blockType: 'textBlock',
                  },
                ],
              },
            ],
          },
          locale: 'es',
        })

        console.dir(updated, { depth: null })

        expect(updated.content?.[0]?.content?.[0]?.text).toBe('some-text')
      })

      it('update specific locale should not erease the others in blocks and arrays', async () => {
        const doc = await payload.create({
          collection: 'nested',
          locale: 'en',
          data: {
            blocks: [
              {
                blockType: 'block',
                someText: 'some-block-text-en',
              },
            ],
            topLevelArray: [
              {
                localizedText: 'some-localized-text',
                notLocalizedText: 'some-not-localized-text',
              },
            ],
          },
        })

        expect(doc.blocks?.[0]?.someText).toBe('some-block-text-en')
        expect(doc.topLevelArray?.[0]?.localizedText).toBe('some-localized-text')
        expect(doc.topLevelArray?.[0]?.notLocalizedText).toBe('some-not-localized-text')
        expect(doc.topLevelArray).toHaveLength(1)

        const findAllLocales = await payload.findByID({
          id: doc.id,
          collection: 'nested',
          locale: 'all',
        })

        expect(findAllLocales.blocks?.[0]?.someText).toStrictEqual({
          en: 'some-block-text-en',
        })
        expect(findAllLocales.topLevelArray?.[0]?.localizedText).toStrictEqual({
          en: 'some-localized-text',
        })

        const updatedDoc = await payload.update({
          id: doc.id,
          collection: 'nested',
          locale: 'es',
          data: {
            blocks: [
              {
                id: doc.blocks?.[0]?.id,
                blockType: 'block',
                someText: 'some-block-text-es',
              },
            ],
            topLevelArray: [
              {
                id: doc.topLevelArray?.[0]?.id,
                localizedText: 'some-localized-text-es',
                notLocalizedText: 'some-not-localized-text-es',
              },
            ],
          },
        })

        expect(updatedDoc.blocks?.[0]?.someText).toBe('some-block-text-es')
        expect(updatedDoc.topLevelArray?.[0]?.localizedText).toBe('some-localized-text-es')
        expect(updatedDoc.topLevelArray?.[0]?.notLocalizedText).toBe('some-not-localized-text-es')

        const refreshedDoc = await payload.findByID({
          id: doc.id,
          collection: 'nested',
          locale: 'all',
        })

        expect(refreshedDoc.blocks?.[0]?.someText).toStrictEqual({
          en: 'some-block-text-en',
          es: 'some-block-text-es',
        })
        expect(refreshedDoc.topLevelArray?.[0]?.localizedText).toStrictEqual({
          en: 'some-localized-text',
          es: 'some-localized-text-es',
        })
      })

      it('update specific locale should not erease the others in simple fields', async () => {
        const doc = await payload.create({
          collection: 'localized-posts',
          locale: 'en',
          data: {
            title: 'some-localized-title',
            description: 'some-not-localized-description',
            localizedDescription: 'some-localized-description',
          },
        })

        expect(doc.title).toBe('some-localized-title')
        expect(doc.localizedDescription).toBe('some-localized-description')

        const findAllLocales = await payload.findByID({
          id: doc.id,
          collection: 'localized-posts',
          locale: 'all',
        })

        expect(findAllLocales.title).toStrictEqual({
          en: 'some-localized-title',
        })
        expect(findAllLocales.localizedDescription).toStrictEqual({
          en: 'some-localized-description',
        })

        const updatedDoc = await payload.update({
          id: doc.id,
          collection: 'localized-posts',
          locale: 'es',
          data: {
            title: 'some-localized-title-es',
            description: 'some-not-localized-description-es',
            localizedDescription: 'some-localized-description-es',
          },
        })

        expect(updatedDoc.title).toBe('some-localized-title-es')
        expect(updatedDoc.localizedDescription).toBe('some-localized-description-es')

        const refreshedDoc = await payload.findByID({
          id: doc.id,
          collection: 'localized-posts',
          locale: 'all',
        })

        expect(refreshedDoc.title).toStrictEqual({
          en: 'some-localized-title',
          es: 'some-localized-title-es',
        })
        expect(refreshedDoc.localizedDescription).toStrictEqual({
          en: 'some-localized-description',
          es: 'some-localized-description-es',
        })
      })
      it('should allow for fields which could contain new tables within localized arrays to be stored', async () => {
        const randomDoc = (
          await payload.find({
            collection: 'localized-posts',
            depth: 0,
          })
        ).docs[0]
        const randomDoc2 = (
          await payload.find({
            collection: 'localized-posts',
            depth: 0,
          })
        ).docs[1]

        const newDoc = await payload.create({
          collection: 'nested-field-tables',
          data: {
            array: [
              {
                relation: {
                  value: randomDoc.id,
                  relationTo: 'localized-posts',
                },
                hasManyRelation: [randomDoc.id, randomDoc2.id],
                hasManyPolyRelation: [
                  {
                    relationTo: 'localized-posts',
                    value: randomDoc.id,
                  },
                  {
                    relationTo: 'localized-posts',
                    value: randomDoc2.id,
                  },
                ],
                number: [1, 2],
                text: ['hello', 'goodbye'],
                select: ['one'],
              },
            ],
          },
        })

        await payload.update({
          collection: 'nested-field-tables',
          id: newDoc.id,
          locale: 'es',
          data: {
            array: [
              {
                relation: {
                  value: randomDoc2.id,
                  relationTo: 'localized-posts',
                },
                hasManyRelation: [randomDoc2.id, randomDoc.id],
                hasManyPolyRelation: [
                  {
                    relationTo: 'localized-posts',
                    value: randomDoc2.id,
                  },
                  {
                    relationTo: 'localized-posts',
                    value: randomDoc.id,
                  },
                ],
                select: ['two', 'three'],
                text: ['hola', 'adios'],
                number: [3, 4],
              },
            ],
          },
        })

        const retrieved = await payload.findByID({
          collection: 'nested-field-tables',
          id: newDoc.id,
          depth: 0,
          locale: 'all',
        })

        expect(retrieved.array.en[0].relation.value).toStrictEqual(randomDoc.id)
        expect(retrieved.array.es[0].relation.value).toStrictEqual(randomDoc2.id)

        expect(retrieved.array.en[0].hasManyRelation).toEqual([randomDoc.id, randomDoc2.id])
        expect(retrieved.array.es[0].hasManyRelation).toEqual([randomDoc2.id, randomDoc.id])

        expect(retrieved.array.en[0].hasManyPolyRelation).toEqual([
          { value: randomDoc.id, relationTo: 'localized-posts' },
          { value: randomDoc2.id, relationTo: 'localized-posts' },
        ])
        expect(retrieved.array.es[0].hasManyPolyRelation).toEqual([
          { value: randomDoc2.id, relationTo: 'localized-posts' },
          { value: randomDoc.id, relationTo: 'localized-posts' },
        ])

        expect(retrieved.array.en[0].number).toEqual([1, 2])
        expect(retrieved.array.es[0].number).toEqual([3, 4])

        expect(retrieved.array.en[0].select).toEqual(['one'])
        expect(retrieved.array.es[0].select).toEqual(['two', 'three'])

        expect(retrieved.array.en[0].text).toEqual(['hello', 'goodbye'])
        expect(retrieved.array.es[0].text).toEqual(['hola', 'adios'])
      })

      it('should allow for relationship in new tables within blocks inside of localized blocks to be stored', async () => {
        const randomDoc = (
          await payload.find({
            collection: 'localized-posts',
            depth: 0,
          })
        ).docs[0]
        const randomDoc2 = (
          await payload.find({
            collection: 'localized-posts',
            depth: 0,
          })
        ).docs[1]

        const docEn = await payload.create({
          collection: 'nested-field-tables',
          depth: 0,
          data: {
            blocks: [
              {
                blockType: 'block',
                nestedBlocks: [
                  {
                    blockType: 'content',
                    relation: {
                      relationTo: 'localized-posts',
                      value: randomDoc.id,
                    },
                  },
                ],
              },
              {
                blockType: 'block',
                nestedBlocks: [
                  {
                    blockType: 'content',
                    relation: {
                      relationTo: 'localized-posts',
                      value: randomDoc.id,
                    },
                  },
                ],
              },
              {
                blockType: 'block',
                nestedBlocks: [
                  {
                    blockType: 'content',
                    relation: {
                      relationTo: 'localized-posts',
                      value: randomDoc.id,
                    },
                  },
                ],
              },
            ],
          },
        })

        expect(docEn.blocks[0].nestedBlocks[0].relation.value).toBe(randomDoc.id)
        expect(docEn.blocks[1].nestedBlocks[0].relation.value).toBe(randomDoc.id)
        expect(docEn.blocks[2].nestedBlocks[0].relation.value).toBe(randomDoc.id)

        const docEs = await payload.update({
          id: docEn.id,
          depth: 0,
          locale: 'es',
          collection: 'nested-field-tables',
          data: {
            blocks: [
              {
                blockType: 'block',
                nestedBlocks: [
                  {
                    blockType: 'content',
                    relation: {
                      relationTo: 'localized-posts',
                      value: randomDoc2.id,
                    },
                  },
                ],
              },
              {
                blockType: 'block',
                nestedBlocks: [
                  {
                    blockType: 'content',
                    relation: {
                      relationTo: 'localized-posts',
                      value: randomDoc2.id,
                    },
                  },
                ],
              },
              {
                blockType: 'block',
                nestedBlocks: [
                  {
                    blockType: 'content',
                    relation: {
                      relationTo: 'localized-posts',
                      value: randomDoc2.id,
                    },
                  },
                ],
              },
            ],
          },
        })

        expect(docEs.blocks[0].nestedBlocks[0].relation.value).toBe(randomDoc2.id)
        expect(docEs.blocks[1].nestedBlocks[0].relation.value).toBe(randomDoc2.id)
        expect(docEs.blocks[2].nestedBlocks[0].relation.value).toBe(randomDoc2.id)

        const docAll = await payload.findByID({
          collection: 'nested-field-tables',
          id: docEn.id,
          locale: 'all',
          depth: 0,
        })

        expect(docAll.blocks.en[0].nestedBlocks[0].relation.value).toBe(randomDoc.id)
        expect(docAll.blocks.en[1].nestedBlocks[0].relation.value).toBe(randomDoc.id)
        expect(docAll.blocks.en[2].nestedBlocks[0].relation.value).toBe(randomDoc.id)

        expect(docAll.blocks.es[0].nestedBlocks[0].relation.value).toBe(randomDoc2.id)
        expect(docAll.blocks.es[1].nestedBlocks[0].relation.value).toBe(randomDoc2.id)
        expect(docAll.blocks.es[2].nestedBlocks[0].relation.value).toBe(randomDoc2.id)
      })

      it('should allow for relationship in new tables within arrays inside of localized blocks to be stored', async () => {
        const randomDoc = (
          await payload.find({
            collection: 'localized-posts',
            depth: 0,
          })
        ).docs[0]
        const randomDoc2 = (
          await payload.find({
            collection: 'localized-posts',
            depth: 0,
          })
        ).docs[1]

        const docEn = await payload.create({
          collection: 'nested-field-tables',
          depth: 0,
          data: {
            blocks: [
              {
                blockType: 'block',
                array: [
                  {
                    relation: {
                      relationTo: 'localized-posts',
                      value: randomDoc.id,
                    },
                  },
                ],
              },
              {
                blockType: 'block',
                array: [
                  {
                    relation: {
                      relationTo: 'localized-posts',
                      value: randomDoc.id,
                    },
                  },
                ],
              },
              {
                blockType: 'block',
                array: [
                  {
                    relation: {
                      relationTo: 'localized-posts',
                      value: randomDoc.id,
                    },
                  },
                ],
              },
            ],
          },
        })

        expect(docEn.blocks[0].array[0].relation.value).toBe(randomDoc.id)
        expect(docEn.blocks[1].array[0].relation.value).toBe(randomDoc.id)
        expect(docEn.blocks[2].array[0].relation.value).toBe(randomDoc.id)

        const docEs = await payload.update({
          id: docEn.id,
          depth: 0,
          locale: 'es',
          collection: 'nested-field-tables',
          data: {
            blocks: [
              {
                blockType: 'block',
                array: [
                  {
                    relation: {
                      relationTo: 'localized-posts',
                      value: randomDoc2.id,
                    },
                  },
                ],
              },
              {
                blockType: 'block',
                array: [
                  {
                    relation: {
                      relationTo: 'localized-posts',
                      value: randomDoc2.id,
                    },
                  },
                ],
              },
              {
                blockType: 'block',
                array: [
                  {
                    relation: {
                      relationTo: 'localized-posts',
                      value: randomDoc2.id,
                    },
                  },
                ],
              },
            ],
          },
        })

        expect(docEs.blocks[0].array[0].relation.value).toBe(randomDoc2.id)
        expect(docEs.blocks[1].array[0].relation.value).toBe(randomDoc2.id)
        expect(docEs.blocks[2].array[0].relation.value).toBe(randomDoc2.id)

        const docAll = await payload.findByID({
          collection: 'nested-field-tables',
          id: docEn.id,
          locale: 'all',
          depth: 0,
        })

        expect(docAll.blocks.en[0].array[0].relation.value).toBe(randomDoc.id)
        expect(docAll.blocks.en[1].array[0].relation.value).toBe(randomDoc.id)
        expect(docAll.blocks.en[2].array[0].relation.value).toBe(randomDoc.id)

        expect(docAll.blocks.es[0].array[0].relation.value).toBe(randomDoc2.id)
        expect(docAll.blocks.es[1].array[0].relation.value).toBe(randomDoc2.id)
        expect(docAll.blocks.es[2].array[0].relation.value).toBe(randomDoc2.id)
      })
    })

    describe('localized with unique', () => {
      it('localized with unique should work for each locale', async () => {
        await payload.create({
          collection: 'localized-posts',
          locale: 'ar',
          data: {
            unique: 'text',
          },
        })

        await payload.create({
          collection: 'localized-posts',
          locale: 'en',
          data: {
            unique: 'text',
          },
        })

        await payload.create({
          collection: 'localized-posts',
          locale: 'es',
          data: {
            unique: 'text',
          },
        })

        await expect(
          payload.create({
            collection: 'localized-posts',
            locale: 'en',
            data: {
              unique: 'text',
            },
          }),
        ).rejects.toBeTruthy()
      })

      it('should return correct error path without locale suffix for top-level localized unique field', async () => {
        const uniqueValue = `unique-path-test-${Date.now()}`

        await payload.create({
          collection: localizedPostsSlug,
          locale: 'en',
          data: {
            unique: uniqueValue,
          },
        })

        try {
          await payload.create({
            collection: localizedPostsSlug,
            locale: 'en',
            data: {
              unique: uniqueValue,
            },
          })
          expect.unreachable('Should have thrown a ValidationError')
        } catch (error: any) {
          // eslint-disable-next-line vitest/no-conditional-expect
          expect(error.name).toBe('ValidationError')
          const fieldError = error.data.errors[0]

          // eslint-disable-next-line vitest/no-conditional-expect
          expect(fieldError.message).toContain('unique')
          // The path should be the field name without locale suffix
          // eslint-disable-next-line vitest/no-conditional-expect
          expect(fieldError.path).toBe('unique')
        }
      })

      it('should return correct error path without locale suffix for localized unique field inside tabs', async () => {
        const uniqueValue = `seo-unique-test-${Date.now()}`

        const blockData = [{ blockType: 'text', text: 'test' }]

        await payload.create({
          collection: withRequiredLocalizedFields,
          locale: 'en',
          data: {
            title: 'Test title 1',
            seoTitle: uniqueValue,
            nav: {
              layout: blockData,
            },
          },
        })

        try {
          await payload.create({
            collection: withRequiredLocalizedFields,
            locale: 'en',
            data: {
              title: 'Test title 2',
              seoTitle: uniqueValue,
              nav: {
                layout: blockData,
              },
            },
          })
          expect.unreachable('Should have thrown a ValidationError')
        } catch (error: any) {
          // eslint-disable-next-line vitest/no-conditional-expect
          expect(error.name).toBe('ValidationError')
          const fieldError = error.data.errors[0]

          // eslint-disable-next-line vitest/no-conditional-expect
          expect(fieldError.message).toContain('unique')
          // The path should be the field name without locale suffix (not "seoTitle.en")
          // eslint-disable-next-line vitest/no-conditional-expect
          expect(fieldError.path).toBe('seoTitle')
        }
      })
    })

    describe('Copying To Locale', () => {
      let user: User
      const createdDocs: { collection: string; id: number | string }[] = []

      beforeAll(async () => {
        user = (
          await payload.find({
            collection: 'users',
            where: {
              email: {
                equals: devUser.email,
              },
            },
          })
        ).docs[0] as unknown as User

        user['collection'] = 'users'
      })

      afterEach(async () => {
        for (const { collection, id } of createdDocs) {
          await payload.delete({ id, collection })
        }
        createdDocs.length = 0
      })

      it('should copy to locale', async () => {
        const doc = await payload.create({
          collection: 'localized-posts',
          data: {
            title: 'Hello',
            group: {
              children: 'Children',
            },
            unique: 'unique-field',
            localizedCheckbox: true,
          },
        })

        const req = await createLocalReq({ user }, payload)

        const res = (await copyDataFromLocaleHandler({
          fromLocale: 'en',
          req,
          toLocale: 'es',
          docID: doc.id,
          collectionSlug: 'localized-posts',
        })) as LocalizedPost

        expect(res.title).toBe('Hello')
        expect(res.group.children).toBe('Children')
        expect(res.unique).toBe('unique-field')
        expect(res.localizedCheckbox).toBe(true)
      })

      it('should copy block to locale', async () => {
        // This was previously an e2e test but it was migrated to int
        // because at the moment only int tests run in Postgres in CI,
        // and that's where the bug occurs.
        const doc = await payload.create({
          collection: 'blocks-fields',
          locale: 'en',
          data: {
            content: [
              {
                blockType: 'blockInsideBlock',
                content: [
                  {
                    blockType: 'textBlock',
                    text: 'some-text',
                  },
                ],
              },
            ],
          },
        })

        const req = await createLocalReq({ user }, payload)

        const res = (await copyDataFromLocaleHandler({
          fromLocale: 'en',
          req,
          toLocale: 'es',
          docID: doc.id,
          collectionSlug: 'blocks-fields',
        })) as BlocksField

        expect(res.content?.[0]?.content?.[0]?.text).toBe('some-text')
      })

      it('should copy block inside tab to locale', async () => {
        // This was previously an e2e test but it was migrated to int
        // because at the moment only int tests run in Postgres in CI,
        // and that's where the bug occurs.
        const doc = await payload.create({
          collection: 'blocks-fields',
          locale: 'en',
          data: {
            tabContent: [
              {
                blockType: 'blockInsideTab',
                text: 'some-text',
              },
            ],
          },
        })

        const req = await createLocalReq({ user }, payload)
        const res = (await copyDataFromLocaleHandler({
          fromLocale: 'en',
          req,
          toLocale: 'pt',
          docID: doc.id,
          collectionSlug: 'blocks-fields',
        })) as BlocksField

        expect(res.tabContent?.[0]?.text).toBe('some-text')
      })

      it('should copy localized nested to arrays', async () => {
        const doc = await payload.create({
          collection: 'nested',
          locale: 'en',
          data: {
            topLevelArray: [
              {
                localizedText: 'some-localized-text',
                notLocalizedText: 'some-not-localized-text',
              },
            ],
          },
        })

        const req = await createLocalReq({ user }, payload)

        const res = (await copyDataFromLocaleHandler({
          fromLocale: 'en',
          req,
          toLocale: 'es',
          docID: doc.id,
          collectionSlug: 'nested',
        })) as Nested

        expect(res.topLevelArray?.[0]?.localizedText).toBe('some-localized-text')
        expect(res.topLevelArray?.[0]?.notLocalizedText).toBe('some-not-localized-text')

        const refreshedDoc = await payload.findByID({
          id: doc.id,
          collection: 'nested',
        })

        // The source data should remain unchanged
        expect(refreshedDoc.topLevelArray?.[0]?.localizedText).toBe('some-localized-text')
        expect(refreshedDoc.topLevelArray?.[0]?.notLocalizedText).toBe('some-not-localized-text')
        expect(refreshedDoc.topLevelArray).toHaveLength(1)
      })

      it('should copy localized arrays', async () => {
        const doc = await payload.create({
          collection: 'nested',
          locale: 'en',
          data: {
            topLevelArrayLocalized: [
              {
                text: 'some-text',
              },
            ],
          },
        })

        const req = await createLocalReq({ user }, payload)

        const res = (await copyDataFromLocaleHandler({
          fromLocale: 'en',
          req,
          toLocale: 'es',
          docID: doc.id,
          collectionSlug: 'nested',
        })) as Nested

        expect(res.topLevelArrayLocalized?.[0]?.text).toBe('some-text')

        const refreshedDoc = await payload.findByID({
          id: doc.id,
          collection: 'nested',
        })

        // The source data should remain unchanged
        expect(refreshedDoc.topLevelArrayLocalized?.[0]?.text).toBe('some-text')
      })

      it('should copy nested arrays through tabs within localized arrays', async () => {
        const doc = await payload.create({
          collection: arrayCollectionSlug,
          data: {
            items: [
              {
                nestedItems: [
                  {
                    text: 'nested text',
                  },
                ],
              },
            ],
          },
          locale: 'en',
        })
        createdDocs.push({ collection: arrayCollectionSlug, id: doc.id })

        const req = await createLocalReq({ user }, payload)

        const res = (await copyDataFromLocaleHandler({
          collectionSlug: arrayCollectionSlug,
          docID: doc.id,
          fromLocale: 'en',
          req,
          toLocale: 'es',
        })) as ArrayField

        expect(res.items?.[0]?.nestedItems?.[0]?.text).toBe('nested text')
      })

      it('should copy to locale without losing data when autosave and drafts are enabled', async () => {
        // The blocks-fields collection has versions.drafts.autosave: true
        // This test verifies that copyToLocale doesn't cause data loss
        // when operating on a collection with autosave enabled

        // Create a document with content in en locale
        const doc = await payload.create({
          collection: 'blocks-fields',
          locale: 'en',
          data: {
            title: 'English Title',
            content: [
              {
                blockType: 'blockInsideBlock',
                text: 'English block text',
                content: [
                  {
                    blockType: 'textBlock',
                    text: 'Nested English text',
                  },
                ],
              },
            ],
          },
        })

        // Add content to Spanish locale separately
        await payload.update({
          collection: 'blocks-fields',
          id: doc.id,
          locale: 'es',
          data: {
            title: 'Spanish Title',
            content: [
              {
                blockType: 'blockInsideBlock',
                text: 'Spanish block text',
              },
            ],
          },
        })

        // Verify initial state - English data should exist
        const enDocBefore = await payload.findByID({
          id: doc.id,
          collection: 'blocks-fields',
          locale: 'en',
        })

        expect(enDocBefore.title).toBe('English Title')
        expect(enDocBefore.content?.[0]?.text).toBe('English block text')

        // Copy data from en to es
        const req = await createLocalReq({ user }, payload)

        await copyDataFromLocaleHandler({
          fromLocale: 'en',
          req,
          toLocale: 'es',
          docID: doc.id,
          collectionSlug: 'blocks-fields',
          overrideData: true,
        })

        // CRITICAL: Verify English data is NOT lost after copy operation
        const enDocAfter = await payload.findByID({
          id: doc.id,
          collection: 'blocks-fields',
          locale: 'en',
        })

        expect(enDocAfter.title).toBe('English Title')
        expect(enDocAfter.content?.[0]?.text).toBe('English block text')
        expect(enDocAfter.content?.[0]?.content?.[0]?.text).toBe('Nested English text')

        // Verify Spanish locale received the copied data (as a draft)
        const esDocAfter = await payload.findByID({
          id: doc.id,
          collection: 'blocks-fields',
          locale: 'es',
          draft: true,
        })

        expect(esDocAfter.title).toBe('English Title')
        expect(esDocAfter.content?.[0]?.text).toBe('English block text')
      })

      it('should copy to locale without losing draft data when autosave is enabled', async () => {
        // Create a document with draft content
        const doc = await payload.create({
          collection: 'blocks-fields',
          locale: 'en',
          draft: true,
          data: {
            title: 'Draft English Title',
            content: [
              {
                blockType: 'blockInsideBlock',
                text: 'Draft block text',
              },
            ],
          },
        })

        // Verify draft exists
        const draftBefore = await payload.findByID({
          id: doc.id,
          collection: 'blocks-fields',
          locale: 'en',
          draft: true,
        })

        expect(draftBefore.title).toBe('Draft English Title')

        // Copy draft data to another locale
        const req = await createLocalReq({ user }, payload)

        await copyDataFromLocaleHandler({
          fromLocale: 'en',
          req,
          toLocale: 'es',
          docID: doc.id,
          collectionSlug: 'blocks-fields',
        })

        // Verify the source draft is not lost
        const draftAfter = await payload.findByID({
          id: doc.id,
          collection: 'blocks-fields',
          locale: 'en',
          draft: true,
        })

        expect(draftAfter.title).toBe('Draft English Title')
        expect(draftAfter.content?.[0]?.text).toBe('Draft block text')
      })

      it('should not overwrite published content when source has both published and draft versions', async () => {
        // Create published doc in en
        const doc = await payload.create({
          collection: 'blocks-fields',
          locale: 'en',
          data: {
            title: 'Published EN',
          },
        })

        // Create draft with different content
        await payload.update({
          collection: 'blocks-fields',
          id: doc.id,
          locale: 'en',
          draft: true,
          data: {
            title: 'Draft EN',
          },
        })

        // Verify both published and draft exist with different content
        const enPublishedBefore = await payload.findByID({
          id: doc.id,
          collection: 'blocks-fields',
          locale: 'en',
          draft: false,
        })
        const enDraftBefore = await payload.findByID({
          id: doc.id,
          collection: 'blocks-fields',
          locale: 'en',
          draft: true,
        })

        expect(enPublishedBefore.title).toBe('Published EN')
        expect(enDraftBefore.title).toBe('Draft EN')

        // Copy to another locale using the actual handler
        const req = await createLocalReq({ user }, payload)

        await copyDataFromLocaleHandler({
          fromLocale: 'en',
          req,
          toLocale: 'es',
          docID: doc.id,
          collectionSlug: 'blocks-fields',
          overrideData: true,
        })

        // Verify published content in source locale is NOT overwritten
        const enPublishedAfter = await payload.findByID({
          id: doc.id,
          collection: 'blocks-fields',
          locale: 'en',
          draft: false,
        })

        expect(enPublishedAfter.title).toBe('Published EN')
      })
    })

    describe('Multiple fallback locales', () => {
      describe('Local API', () => {
        describe('Collections', () => {
          it('should allow fallback locale to be an array', async () => {
            const result = await payload.findByID({
              id: postWithLocalizedData.id,
              collection,
              locale: portugueseLocale,
              fallbackLocale: [spanishLocale, englishLocale],
            })

            expect(result).toBeDefined()
            expect((result as any).title).toBe(spanishTitle)
          })

          it('should pass over fallback locales until it finds one that exists', async () => {
            const result = await payload.findByID({
              id: postWithLocalizedData.id,
              collection,
              locale: portugueseLocale,
              fallbackLocale: ['hu', 'ar', spanishLocale],
            })

            expect(result).toBeDefined()
            expect((result as any).title).toBe(spanishTitle)
          })

          it('should return undefined if no fallback locales exist', async () => {
            const result = await payload.findByID({
              id: postWithLocalizedData.id,
              collection,
              locale: portugueseLocale,
              fallbackLocale: ['hu', 'ar'],
            })

            expect(result).toBeDefined()
            expect((result as any).title).not.toBeDefined()
          })
        })

        describe('Globals', () => {
          it('should allow fallback locale to be an array', async () => {
            const result = await payload.findGlobal({
              slug: global,
              locale: portugueseLocale,
              fallbackLocale: [spanishLocale, englishLocale],
            })

            expect(result).toBeDefined()
            expect(result.text).toBe(spanishTitle)
          })

          it('should pass over fallback locales until it finds one that exists', async () => {
            const result = await payload.findGlobal({
              slug: global,
              locale: portugueseLocale,
              fallbackLocale: ['hu', spanishLocale],
            })
            expect(result).toBeDefined()
            expect(result.text).toBe(spanishTitle)
          })

          it('should return undefined if no fallback locales exist', async () => {
            const result = await payload.findGlobal({
              slug: global,
              locale: portugueseLocale,
              fallbackLocale: ['hu', 'ar'],
            })

            expect(result).toBeDefined()
            expect(result.text).not.toBeDefined()
          })
        })
      })

      describe('REST API', () => {
        describe('Collections', () => {
          it('should allow fallback locale to be an array', async () => {
            const response = await restClient.GET(
              `/${collection}/${postWithLocalizedData.id}?locale=pt&fallbackLocale[]=es&fallbackLocale[]=en`,
            )

            expect(response.status).toBe(200)
            const result = await response.json()

            expect(result.title).toEqual(spanishTitle)
          })

          it('should pass over fallback locales until it finds one that exists', async () => {
            const response = await restClient.GET(
              `/${collection}/${postWithLocalizedData.id}?locale=pt&fallbackLocale[]=hu&fallbackLocale[]=ar&fallbackLocale[]=es`,
            )

            expect(response.status).toBe(200)
            const result = await response.json()

            expect(result.title).toEqual(spanishTitle)
          })

          it('should return undefined if no fallback locales exist', async () => {
            const response = await restClient.GET(
              `/${collection}/${postWithLocalizedData.id}?locale=pt&fallbackLocale[]=hu&fallbackLocale[]=ar`,
            )

            expect(response.status).toBe(200)
            const result = await response.json()

            expect(result.title).not.toBeDefined()
          })
        })

        describe('Globals', () => {
          it('should allow fallback locale to be an array', async () => {
            const response = await restClient.GET(
              `/globals/${global}?locale=pt&fallbackLocale[]=es&fallbackLocale[]=en`,
            )

            expect(response.status).toBe(200)
            const result = await response.json()
            expect(result.text).toBe(spanishTitle)
          })

          it('should pass over fallback locales until it finds one that exists', async () => {
            const response = await restClient.GET(
              `/globals/${global}?locale=pt&fallbackLocale[]=hu&fallbackLocale[]=ar&fallbackLocale[]=es`,
            )

            expect(response.status).toBe(200)
            const result = await response.json()

            expect(result.text).toBe(spanishTitle)
          })

          it('should return undefined if no fallback locales exist', async () => {
            const response = await restClient.GET(
              `/globals/${global}?locale=pt&fallbackLocale[]=hu&fallbackLocale[]=ar`,
            )

            expect(response.status).toBe(200)
            const result = await response.json()

            expect(result.title).not.toBeDefined()
          })
        })
      })

      describe('GraphQL', () => {
        describe('Collections', () => {
          it('should allow fallback locale to be an array', async () => {
            const query = `
      {
        LocalizedPost(id: ${idToString(postWithLocalizedData.id, payload)}, locale: pt) {
          title
        }
      }
      `

            const { data } = await restClient
              .GRAPHQL_POST({
                body: JSON.stringify({ query }),
                query: { locale: 'pt', fallbackLocale: ['es', 'en'] },
              })
              .then((res) => res.json())
            console.log(data)

            expect(data.LocalizedPost.title).toStrictEqual(spanishTitle)
          })

          it('should pass over fallback locales until it finds one that exists', async () => {
            const query = `
      {
        LocalizedPost(id: ${idToString(postWithLocalizedData.id, payload)}, locale: pt) {
          title
        }
      }
      `

            const { data: queryResult } = await restClient
              .GRAPHQL_POST({
                body: JSON.stringify({ query }),
                query: { locale: 'pt', fallbackLocale: ['hu', 'ar', 'es'] },
              })
              .then((res) => res.json())

            expect(queryResult.LocalizedPost.title).toBe(spanishTitle)
          })

          it('should return null if no fallback locales exist', async () => {
            const query = `
      {
        LocalizedPost(id: ${idToString(postWithLocalizedData.id, payload)}, locale: pt) {
          title
        }
      }
      `

            const { data: queryResult } = await restClient
              .GRAPHQL_POST({
                body: JSON.stringify({ query }),
                query: { locale: 'pt', fallbackLocale: ['hu', 'ar'] },
              })
              .then((res) => res.json())

            expect(queryResult.LocalizedPost.title).toBeNull()
          })
        })

        describe('Globals', () => {
          it('should allow fallback locale to be an array', async () => {
            const query = `query {
              GlobalText {
                text
              }
            }`

            const { data: queryResult } = await restClient
              .GRAPHQL_POST({
                body: JSON.stringify({ query }),
                query: { locale: 'pt', fallbackLocale: ['es', 'en'] },
              })
              .then((res) => res.json())

            expect(queryResult.GlobalText.text).toBe(spanishTitle)
          })

          it('should pass over fallback locales until it finds one that exists', async () => {
            const query = `query {
              GlobalText {
                text
              }
            }`

            const { data: queryResult } = await restClient
              .GRAPHQL_POST({
                body: JSON.stringify({ query }),
                query: { locale: 'pt', fallbackLocale: ['hu', 'ar', 'es'] },
              })
              .then((res) => res.json())

            expect(queryResult.GlobalText.text).toBe(spanishTitle)
          })

          it('should return null if no fallback locales exist', async () => {
            const query = `query {
              GlobalText {
                text
              }
            }`

            const { data: queryResult } = await restClient
              .GRAPHQL_POST({
                body: JSON.stringify({ query }),
                query: { locale: 'pt', fallbackLocale: ['hu', 'ar'] },
              })
              .then((res) => res.json())

            expect(queryResult.GlobalText.text).toBeNull()
          })
        })
      })
    })
  })

  describe('Localization with fallback false', () => {
    let post1: LocalizedPost
    let postWithLocalizedData: LocalizedPost

    beforeAll(async () => {
      if (payload.config.localization) {
        payload.config.localization.fallback = false
      }

      post1 = await payload.create({
        collection,
        data: {
          title: englishTitle,
        },
      })

      postWithLocalizedData = await payload.create({
        collection,
        data: {
          title: englishTitle,
        },
      })

      await payload.update({
        id: postWithLocalizedData.id,
        collection,
        data: {
          title: spanishTitle,
        },
        locale: spanishLocale,
      })
    })

    describe('fallback locale', () => {
      it('create english', async () => {
        const allDocs = await payload.find({
          collection,
          where: {
            title: { equals: post1.title },
          },
        })
        expect(allDocs.docs).toContainEqual(expect.objectContaining(post1))
      })

      it('add spanish translation', async () => {
        const updated = await payload.update({
          id: post1.id,
          collection,
          data: {
            title: spanishTitle,
          },
          locale: spanishLocale,
        })

        expect(updated.title).toEqual(spanishTitle)

        const localized: any = await payload.findByID({
          id: post1.id,
          collection,
          locale: 'all',
        })

        expect(localized.title.en).toEqual(englishTitle)
        expect(localized.title.es).toEqual(spanishTitle)
      })

      it('should not fallback to english', async () => {
        const retrievedDoc = await payload.findByID({
          id: post1.id,
          collection,
          locale: portugueseLocale,
        })

        expect(retrievedDoc.title).not.toBeDefined()
      })

      it('should fallback to english with explicit fallbackLocale', async () => {
        const fallbackDoc = await payload.findByID({
          id: post1.id,
          collection,
          locale: portugueseLocale,
          fallbackLocale: englishLocale,
        })

        expect(fallbackDoc.title).toBe(englishTitle)
      })

      it('should not fallback to spanish translation and no explicit fallback is provided', async () => {
        const localizedFallback: any = await payload.findByID({
          id: postWithLocalizedData.id,
          collection,
          locale: portugueseLocale,
        })

        expect(localizedFallback.title).not.toBeDefined()
      })

      it('should respect fallback none', async () => {
        const localizedFallback: any = await payload.findByID({
          id: postWithLocalizedData.id,
          collection,
          locale: portugueseLocale,
          fallbackLocale: false,
        })

        expect(localizedFallback.title).not.toBeDefined()
      })

      it('should respect fallback: false on relationship values', async () => {
        const originalPost = await payload.create({
          collection: allFieldsLocalizedSlug,
          data: {
            text: 'Post EN',
          },
          locale: 'en',
        })

        await payload.update({
          collection: allFieldsLocalizedSlug,
          id: originalPost.id,
          data: {
            selfRelation: originalPost.id,
          },
          locale: 'en',
        })

        const spanishPostWithEnglishFallback = await payload.findByID({
          collection: allFieldsLocalizedSlug,
          id: originalPost.id,
          locale: 'es',
          fallbackLocale: 'en',
        })

        expect(spanishPostWithEnglishFallback.text).toBe('Post EN')

        const spanishPostWithNoFallback = await payload.findByID({
          collection: allFieldsLocalizedSlug,
          id: originalPost.id,
          locale: 'es',
          fallbackLocale: false,
        })

        expect(spanishPostWithNoFallback?.selfRelation?.text).toBeUndefined()
      })
    })

    afterAll(() => {
      if (payload.config.localization) {
        payload.config.localization.fallback = true
      }
    })
  })

  describe('Localized data shape', () => {
    beforeEach(async () => {
      await payload.delete({
        collection: allFieldsLocalizedSlug,
        where: {
          id: {
            exists: true,
          },
        },
      })
    })
    it('should only nest the top level localized field values under locale keys', async () => {
      const doc = await payload.create({
        collection: allFieldsLocalizedSlug,
        data: {
          t1: {
            t2: {
              text: 'EN Deep Text',
            },
          },
          g1: {
            g2: {
              g2a1: [{ text: 'EN Deep 1' }, { text: 'EN Deep 2' }],
            },
          },
          localizedArray: [{ item: 'EN Item 1' }, { item: 'EN Item 2' }],
          localizedBlocks: [
            { blockType: 'localizedTextBlock', text: 'EN Text' },
            { blockType: 'nestedBlock', nestedArray: [{ item: 'EN Nested' }] },
          ],
          localizedGroup: {
            description: 'EN Description',
            title: 'EN Title',
          },
          localizedTab: {
            tabText: 'EN Tab Text',
          },
          nonLocalizedArray: [{ localizedItem: 'EN Item 1' }, { localizedItem: 'EN Item 2' }],
          nonLocalizedGroup: {
            localizedText: 'EN Localized',
            nonLocalizedText: 'Shared Text',
          },
          number: 100,
          select: 'option1',
          text: 'English text',
          _status: 'draft',
        },
        locale: 'en',
      })

      const allLocalesDoc = await payload.findByID({
        collection: allFieldsLocalizedSlug,
        id: doc.id,
        locale: 'all',
      })

      // Verify simple localized fields have locale keys at top level
      expect((allLocalesDoc.text as any).en).toBe('English text')
      expect((allLocalesDoc.text as any).es).toBeUndefined()
      expect((allLocalesDoc.number as any).en).toBe(100)
      expect((allLocalesDoc.select as any).en).toBe('option1')

      // Verify localized group has locale keys at top level, children do not
      expect((allLocalesDoc.localizedGroup as any).en).toBeDefined()
      expect((allLocalesDoc.localizedGroup as any).en.title).toBe('EN Title')
      expect((allLocalesDoc.localizedGroup as any).en.description).toBe('EN Description')
      expect((allLocalesDoc.localizedGroup as any).es).toBeUndefined()

      // Verify non-localized group with localized children
      expect(allLocalesDoc.nonLocalizedGroup!.nonLocalizedText).toBe('Shared Text')
      expect((allLocalesDoc.nonLocalizedGroup!.localizedText as any).en).toBe('EN Localized')
      expect((allLocalesDoc.nonLocalizedGroup!.localizedText as any).es).toBeUndefined()

      // Verify localized array has locale keys at top level, items do not
      expect((allLocalesDoc.localizedArray as any).en).toHaveLength(2)
      expect((allLocalesDoc.localizedArray as any).en[0].item).toBe('EN Item 1')
      expect((allLocalesDoc.localizedArray as any).en[1].item).toBe('EN Item 2')
      expect((allLocalesDoc.localizedArray as any).es).toBeUndefined()

      // Verify non-localized array with localized children
      expect(allLocalesDoc.nonLocalizedArray).toHaveLength(2)
      expect((allLocalesDoc.nonLocalizedArray?.[0]!.localizedItem as any).en).toBe('EN Item 1')
      expect((allLocalesDoc.nonLocalizedArray?.[0]!.localizedItem as any).es).toBeUndefined()

      // Verify localized blocks have locale keys at top level, nested fields do not
      expect((allLocalesDoc.localizedBlocks as any).en).toHaveLength(2)
      expect((allLocalesDoc.localizedBlocks as any).en[0].text).toBe('EN Text')
      expect((allLocalesDoc.localizedBlocks as any).en[1].nestedArray[0].item).toBe('EN Nested')
      expect((allLocalesDoc.localizedBlocks as any).es).toBeUndefined()

      // Verify localized named tabs have locale keys at top level
      expect((allLocalesDoc.localizedTab as any).en).toBeDefined()
      expect((allLocalesDoc.localizedTab as any).en.tabText).toBe('EN Tab Text')
      expect((allLocalesDoc.localizedTab as any).es).toBeUndefined()

      // Verify deeply nested localization has locale keys only at topmost localized field
      expect((allLocalesDoc.g1 as any).en).toBeDefined()
      expect((allLocalesDoc.g1 as any).g2).toBeUndefined()
      expect((allLocalesDoc.g1 as any).en.g2.g2a1).toHaveLength(2)
      expect((allLocalesDoc.g1 as any).en.g2.g2a1[0].text).toBe('EN Deep 1')
      expect((allLocalesDoc.g1 as any).es).toBeUndefined()

      // Verify deeply nested localization in tab has locale keys only at topmost localized field
      expect((allLocalesDoc.t1 as any).en).toBeDefined()
      expect((allLocalesDoc.t1 as any).t2).toBeUndefined()
      expect((allLocalesDoc.t1 as any).en.t2.text).toBe('EN Deep Text')
      expect((allLocalesDoc.t1 as any).es).toBeUndefined()
    })
  })

  describe('Localization like fields', () => {
    it('should not localize fields that merely resemble localization fields', async () => {
      const doc = await payload.create({
        collection: noLocalizedFieldsCollectionSlug,
        data: {
          text: 'title',
          group: {
            en: {
              text: 'some text',
            },
          },
        },
      })

      const queriedDoc = await payload.find({
        collection: noLocalizedFieldsCollectionSlug,
        where: {
          'group.en.text': { equals: 'some text' },
        },
      })

      expect(queriedDoc.docs).toHaveLength(1)
      expect(queriedDoc.docs[0]!.id).toBe(doc.id)
    })
  })

  describe('localize status', () => {
    describe('publication authorization', () => {
      const createdDocuments: Array<{ collection: string; id: number | string }> = []

      afterEach(async () => {
        for (const { collection, id } of createdDocuments) {
          await payload.delete({ collection: collection as any, id })
        }
        createdDocuments.length = 0
      })

      it('should authorize publishAllLocales during collection create', async () => {
        await expect(
          payload.create({
            collection: publicationAccessSlug as any,
            data: { title: 'unauthorized publication' },
            locale: defaultLocale,
            overrideAccess: false,
            publishAllLocales: true,
          }),
        ).rejects.toThrow()
      })

      it('should expose publishAllLocales intent to collection create beforeOperation hooks', async () => {
        await expect(
          payload.create({
            collection: publicationBeforeOperationSlug as any,
            data: { title: 'unauthorized publication' },
            publishAllLocales: true,
          }),
        ).rejects.toThrow('Publication is not allowed in beforeOperation')
      })

      it('should authorize publishAllLocales during collection update by ID', async () => {
        const doc = await payload.create({
          collection: publicationAccessSlug as any,
          data: { _status: 'draft', title: 'draft' },
          locale: defaultLocale,
          publishAllLocales: false,
        })
        createdDocuments.push({ collection: publicationAccessSlug, id: doc.id })

        await expect(
          payload.update({
            id: doc.id,
            collection: publicationAccessSlug as any,
            data: {},
            locale: defaultLocale,
            overrideAccess: false,
            publishAllLocales: true,
          }),
        ).rejects.toThrow()
      })

      it('should authorize unpublishAllLocales during collection update by ID', async () => {
        const doc = await payload.create({
          collection: publicationAccessSlug as any,
          data: { _status: 'published', title: 'published' },
          locale: defaultLocale,
          publishAllLocales: true,
        })
        createdDocuments.push({ collection: publicationAccessSlug, id: doc.id })

        await expect(
          payload.update({
            id: doc.id,
            collection: publicationAccessSlug as any,
            data: {},
            locale: defaultLocale,
            overrideAccess: false,
            unpublishAllLocales: true,
          }),
        ).rejects.toThrow()
      })

      it('should expose publishAllLocales intent to collection update beforeOperation hooks', async () => {
        const doc = await payload.create({
          collection: publicationBeforeOperationSlug as any,
          data: { _status: 'draft', title: 'draft' },
          publishAllLocales: false,
        })
        createdDocuments.push({ collection: publicationBeforeOperationSlug, id: doc.id })

        await expect(
          payload.update({
            id: doc.id,
            collection: publicationBeforeOperationSlug as any,
            data: {},
            publishAllLocales: true,
          }),
        ).rejects.toThrow('Publication is not allowed in beforeOperation')
      })

      it('should pass publication data to collection bulk update access', async () => {
        const doc = await payload.create({
          collection: publicationAccessSlug as any,
          data: { _status: 'draft', title: 'bulk draft' },
          locale: defaultLocale,
          publishAllLocales: false,
        })
        createdDocuments.push({ collection: publicationAccessSlug, id: doc.id })

        await expect(
          payload.update({
            collection: publicationAccessSlug as any,
            data: { _status: 'published' },
            overrideAccess: false,
            where: { id: { equals: doc.id } },
          }),
        ).rejects.toThrow()
      })

      it('should authorize publishAllLocales during collection bulk update', async () => {
        const doc = await payload.create({
          collection: publicationAccessSlug as any,
          data: { _status: 'draft', title: 'bulk draft' },
          locale: defaultLocale,
          publishAllLocales: false,
        })
        createdDocuments.push({ collection: publicationAccessSlug, id: doc.id })

        await expect(
          payload.update({
            collection: publicationAccessSlug as any,
            data: {},
            locale: defaultLocale,
            overrideAccess: false,
            publishAllLocales: true,
            where: { id: { equals: doc.id } },
          }),
        ).rejects.toThrow()
      })

      it('should expose publishAllLocales intent to collection bulk beforeOperation hooks', async () => {
        const doc = await payload.create({
          collection: publicationBeforeOperationSlug as any,
          data: { _status: 'draft', title: 'bulk draft' },
          publishAllLocales: false,
        })
        createdDocuments.push({ collection: publicationBeforeOperationSlug, id: doc.id })

        await expect(
          payload.update({
            collection: publicationBeforeOperationSlug as any,
            data: {},
            publishAllLocales: true,
            where: { id: { equals: doc.id } },
          }),
        ).rejects.toThrow('Publication is not allowed in beforeOperation')
      })

      it('should authorize publishAllLocales during global update', async () => {
        await payload.updateGlobal({
          slug: publicationAccessGlobalSlug as any,
          data: { _status: 'draft', title: 'draft' },
          locale: defaultLocale,
          publishAllLocales: false,
        })

        await expect(
          payload.updateGlobal({
            slug: publicationAccessGlobalSlug as any,
            data: {},
            locale: defaultLocale,
            overrideAccess: false,
            publishAllLocales: true,
          }),
        ).rejects.toThrow()
      })

      it('should expose publishAllLocales intent to global beforeOperation hooks', async () => {
        await payload.updateGlobal({
          slug: publicationBeforeOperationGlobalSlug as any,
          data: { _status: 'draft', title: 'draft' },
          publishAllLocales: false,
        })

        await expect(
          payload.updateGlobal({
            slug: publicationBeforeOperationGlobalSlug as any,
            data: {},
            publishAllLocales: true,
          }),
        ).rejects.toThrow('Publication is not allowed in beforeOperation')
      })

      it('should preserve global beforeOperation sanitization of publishAllLocales', async () => {
        await payload.updateGlobal({
          slug: publicationBeforeOperationSanitizeGlobalSlug as any,
          data: { _status: 'published', title: 'published' },
          publishAllLocales: true,
        })
        await payload.updateGlobal({
          slug: publicationBeforeOperationSanitizeGlobalSlug as any,
          data: { _status: 'draft' },
          draft: true,
          locale: spanishLocale,
        })

        await payload.updateGlobal({
          slug: publicationBeforeOperationSanitizeGlobalSlug as any,
          context: { sanitizePublicationIntent: true },
          data: {},
          locale: defaultLocale,
          publishAllLocales: true,
        })

        const unchanged = await payload.findGlobal({
          slug: publicationBeforeOperationSanitizeGlobalSlug as any,
          draft: true,
          locale: 'all',
        })
        expect(unchanged._status[defaultLocale]).toBe('published')
        expect(unchanged._status[spanishLocale]).toBe('draft')
      })

      it('should preserve async sibling field hook removal of publishAllLocales intent', async () => {
        const doc = await payload.create({
          collection: publicationAsyncFieldHookSlug as any,
          data: { _status: 'published', title: 'published' },
          publishAllLocales: true,
        })
        createdDocuments.push({ collection: publicationAsyncFieldHookSlug, id: doc.id })
        await payload.update({
          id: doc.id,
          collection: publicationAsyncFieldHookSlug as any,
          data: { _status: 'draft' },
          draft: true,
          locale: spanishLocale,
        })

        await payload.update({
          id: doc.id,
          collection: publicationAsyncFieldHookSlug as any,
          context: { removePublicationIntent: true },
          data: {},
          locale: defaultLocale,
          publishAllLocales: true,
        })

        const unchanged = await payload.findByID({
          id: doc.id,
          collection: publicationAsyncFieldHookSlug as any,
          draft: true,
          locale: 'all',
        })
        expect(unchanged._status[defaultLocale]).toBe('published')
        expect(unchanged._status[spanishLocale]).toBe('draft')
      })

      it('should remove synthesized status when beforeOperation changes the update to a draft', async () => {
        const doc = await payload.create({
          collection: publicationAsyncFieldHookSlug as any,
          data: { _status: 'draft', title: 'draft' },
          publishAllLocales: false,
        })
        createdDocuments.push({ collection: publicationAsyncFieldHookSlug, id: doc.id })

        await payload.update({
          id: doc.id,
          collection: publicationAsyncFieldHookSlug as any,
          context: { saveAsDraft: true },
          data: {},
          publishAllLocales: true,
        })

        const unchanged = await payload.findByID({
          id: doc.id,
          collection: publicationAsyncFieldHookSlug as any,
          draft: true,
          locale: 'all',
        })
        expect(unchanged._status[defaultLocale]).toBe('draft')
        expect(unchanged._status[spanishLocale]).not.toBe('published')
      })

      it('should restore an explicit status when beforeOperation neutralizes the publish flag', async () => {
        const doc = await payload.create({
          collection: publicationAsyncFieldHookSlug as any,
          data: { _status: 'published', title: 'published' },
          publishAllLocales: true,
        })
        createdDocuments.push({ collection: publicationAsyncFieldHookSlug, id: doc.id })

        // The caller sends an explicit `_status: 'draft'` alongside `publishAllLocales: true`.
        // The synthesized 'published' overwrites it before beforeOperation, then the saveAsDraft
        // hook clears the publish flag. The explicit 'draft' must be restored (hadStatus branch),
        // and the neutralized publish intent must not leak to the other locale.
        await payload.update({
          id: doc.id,
          collection: publicationAsyncFieldHookSlug as any,
          context: { saveAsDraft: true },
          data: { _status: 'draft' },
          locale: defaultLocale,
          publishAllLocales: true,
        })

        const unchanged = await payload.findByID({
          id: doc.id,
          collection: publicationAsyncFieldHookSlug as any,
          draft: true,
          locale: 'all',
        })
        expect(unchanged._status[defaultLocale]).toBe('draft')
        expect(unchanged._status[spanishLocale]).toBe('published')
      })

      it('should respect _status field access when unpublishing all locales', async () => {
        const doc = await payload.create({
          collection: publicationFieldAccessSlug as any,
          data: { _status: 'published', title: 'published' },
          locale: defaultLocale,
          publishAllLocales: true,
        })
        createdDocuments.push({ collection: publicationFieldAccessSlug, id: doc.id })

        await payload.update({
          id: doc.id,
          collection: publicationFieldAccessSlug as any,
          data: {},
          locale: defaultLocale,
          overrideAccess: false,
          unpublishAllLocales: true,
        })

        const unchanged = await payload.findByID({
          id: doc.id,
          collection: publicationFieldAccessSlug as any,
          draft: false,
          locale: 'all',
        })
        expect(unchanged._status[defaultLocale]).toBe('published')
        expect(unchanged._status[spanishLocale]).toBe('published')
      })

      it('should not infer field access from an already-published active locale', async () => {
        const doc = await payload.create({
          collection: publicationFieldAccessSlug as any,
          data: { _status: 'published', title: 'published' },
          publishAllLocales: true,
        })
        createdDocuments.push({ collection: publicationFieldAccessSlug, id: doc.id })

        await payload.update({
          id: doc.id,
          collection: publicationFieldAccessSlug as any,
          data: { _status: 'draft' },
          draft: true,
          locale: spanishLocale,
        })

        await payload.update({
          id: doc.id,
          collection: publicationFieldAccessSlug as any,
          context: { comparePublicationStatus: true },
          data: {},
          locale: defaultLocale,
          overrideAccess: false,
          publishAllLocales: true,
        })

        const unchanged = await payload.findByID({
          id: doc.id,
          collection: publicationFieldAccessSlug as any,
          draft: true,
          locale: 'all',
        })
        expect(unchanged._status[defaultLocale]).toBe('published')
        expect(unchanged._status[spanishLocale]).toBe('draft')
      })

      it('should not infer field access from an already-draft active locale', async () => {
        const doc = await payload.create({
          collection: publicationFieldAccessSlug as any,
          data: { _status: 'published', title: 'published' },
          publishAllLocales: true,
        })
        createdDocuments.push({ collection: publicationFieldAccessSlug, id: doc.id })

        await payload.update({
          id: doc.id,
          collection: publicationFieldAccessSlug as any,
          data: { _status: 'draft' },
          draft: true,
          locale: defaultLocale,
        })

        await payload.update({
          id: doc.id,
          collection: publicationFieldAccessSlug as any,
          data: {},
          locale: defaultLocale,
          overrideAccess: false,
          unpublishAllLocales: true,
        })

        const unchanged = await payload.findByID({
          id: doc.id,
          collection: publicationFieldAccessSlug as any,
          draft: true,
          locale: 'all',
        })
        expect(unchanged._status[defaultLocale]).toBe('draft')
        expect(unchanged._status[spanishLocale]).toBe('published')
      })

      it('should expose differing locale status to field beforeValidate hooks', async () => {
        const doc = await payload.create({
          collection: publicationFieldAccessSlug as any,
          data: { _status: 'published', title: 'published' },
          publishAllLocales: true,
        })
        createdDocuments.push({ collection: publicationFieldAccessSlug, id: doc.id })
        await payload.update({
          id: doc.id,
          collection: publicationFieldAccessSlug as any,
          data: { _status: 'draft' },
          draft: true,
          locale: spanishLocale,
        })

        await expect(
          payload.update({
            id: doc.id,
            collection: publicationFieldAccessSlug as any,
            context: { validatePublicationStatus: true },
            data: {},
            locale: defaultLocale,
            publishAllLocales: true,
          }),
        ).rejects.toThrow('Publication status validation is not allowed')
      })

      it('should not infer create field access from duplicated publication status', async () => {
        const original = await payload.create({
          collection: publicationFieldAccessSlug as any,
          data: { _status: 'published', title: 'published' },
          publishAllLocales: true,
        })
        createdDocuments.push({ collection: publicationFieldAccessSlug, id: original.id })

        const duplicate = await payload.create({
          collection: publicationFieldAccessSlug as any,
          data: { title: 'duplicate' },
          duplicateFromID: original.id,
          locale: defaultLocale,
          overrideAccess: false,
          publishAllLocales: true,
        })
        createdDocuments.push({ collection: publicationFieldAccessSlug, id: duplicate.id })

        const unchanged = await payload.findByID({
          id: duplicate.id,
          collection: publicationFieldAccessSlug as any,
          draft: true,
          locale: 'all',
        })
        expect(unchanged._status[defaultLocale]).toBe('draft')
        expect(unchanged._status[spanishLocale]).toBe('draft')
      })

      it('should not infer global field access from an already-published active locale', async () => {
        await payload.updateGlobal({
          slug: publicationFieldAccessGlobalSlug as any,
          data: { _status: 'published', title: 'published' },
          publishAllLocales: true,
        })
        await payload.updateGlobal({
          slug: publicationFieldAccessGlobalSlug as any,
          data: { _status: 'draft' },
          draft: true,
          locale: spanishLocale,
        })

        await payload.updateGlobal({
          slug: publicationFieldAccessGlobalSlug as any,
          context: { comparePublicationStatus: true },
          data: {},
          locale: defaultLocale,
          overrideAccess: false,
          publishAllLocales: true,
        })

        const unchanged = await payload.findGlobal({
          slug: publicationFieldAccessGlobalSlug as any,
          draft: true,
          locale: 'all',
        })
        expect(unchanged._status[defaultLocale]).toBe('published')
        expect(unchanged._status[spanishLocale]).toBe('draft')
      })

      it('should expose differing global status to field beforeValidate hooks', async () => {
        await payload.updateGlobal({
          slug: publicationFieldAccessGlobalSlug as any,
          data: { _status: 'published', title: 'published' },
          publishAllLocales: true,
        })
        await payload.updateGlobal({
          slug: publicationFieldAccessGlobalSlug as any,
          data: { _status: 'draft' },
          draft: true,
          locale: spanishLocale,
        })

        await expect(
          payload.updateGlobal({
            slug: publicationFieldAccessGlobalSlug as any,
            context: { validatePublicationStatus: true },
            data: {},
            locale: defaultLocale,
            publishAllLocales: true,
          }),
        ).rejects.toThrow('Publication status validation is not allowed')
      })

      it('should publish accessible collection locales when locale is all', async () => {
        const doc = await payload.create({
          collection: publicationAccessSlug as any,
          data: { _status: 'draft', title: 'draft' },
          publishAllLocales: false,
        })
        createdDocuments.push({ collection: publicationAccessSlug, id: doc.id })

        await payload.update({
          id: doc.id,
          collection: publicationAccessSlug as any,
          data: {},
          locale: 'all',
          publishAllLocales: true,
        })

        const published = await payload.findByID({
          id: doc.id,
          collection: publicationAccessSlug as any,
          draft: false,
          locale: 'all',
        })
        expect(published._status[defaultLocale]).toBe('published')
        expect(published._status[spanishLocale]).toBe('published')
        expect(published._status.xx).not.toBe('published')
      })

      it('should publish accessible global locales when locale is all', async () => {
        await payload.updateGlobal({
          slug: globalWithDraftsSlug,
          data: { _status: 'draft', text: 'draft' },
          publishAllLocales: false,
        })

        await payload.updateGlobal({
          slug: globalWithDraftsSlug,
          data: {},
          locale: 'all',
          publishAllLocales: true,
        })

        const published = await payload.findGlobal({
          slug: globalWithDraftsSlug,
          draft: false,
          locale: 'all',
        })
        expect(published._status[defaultLocale]).toBe('published')
        expect(published._status[spanishLocale]).toBe('published')
        expect(published._status.xx).not.toBe('published')
      })

      it('should preserve inaccessible collection locales when unpublishing with locale all', async () => {
        const doc = await payload.create({
          collection: publicationAccessSlug as any,
          data: { _status: 'published', title: 'filtered published' },
          locale: 'xx',
          publishAllLocales: false,
        })
        createdDocuments.push({ id: doc.id, collection: publicationAccessSlug })

        const updated = await payload.update({
          id: doc.id,
          collection: publicationAccessSlug as any,
          data: {},
          locale: 'all',
          unpublishAllLocales: true,
        })
        expect(updated._status.xx).toBe('published')

        const unpublished = await payload.findByID({
          id: doc.id,
          collection: publicationAccessSlug as any,
          draft: false,
          locale: 'all',
        })
        expect(unpublished._status[defaultLocale]).toBe('draft')
        expect(unpublished._status[spanishLocale]).toBe('draft')
        expect(unpublished._status.xx).toBe('published')
      })

      it('should preserve inaccessible global locales when unpublishing with locale all', async () => {
        await payload.updateGlobal({
          slug: globalWithDraftsSlug,
          data: { _status: 'published', text: 'filtered published' },
          locale: 'xx',
          publishAllLocales: false,
        })

        const updated = await payload.updateGlobal({
          slug: globalWithDraftsSlug,
          data: {},
          locale: 'all',
          unpublishAllLocales: true,
        })
        expect(updated._status.xx).toBe('published')

        const unpublished = await payload.findGlobal({
          slug: globalWithDraftsSlug,
          draft: false,
          locale: 'all',
        })
        expect(unpublished._status[defaultLocale]).toBe('draft')
        expect(unpublished._status[spanishLocale]).toBe('draft')
        expect(unpublished._status.xx).toBe('published')
      })

      it('should preserve inaccessible collection locales during an all-locale draft save', async () => {
        const doc = await payload.create({
          collection: publicationAccessSlug as any,
          data: { _status: 'published', title: 'filtered published' },
          locale: 'xx',
          publishAllLocales: false,
        })
        createdDocuments.push({ id: doc.id, collection: publicationAccessSlug })

        await payload.update({
          id: doc.id,
          collection: publicationAccessSlug as any,
          data: {},
          locale: 'all',
          publishAllLocales: true,
        })

        const updated = await payload.update({
          id: doc.id,
          collection: publicationAccessSlug as any,
          data: { _status: 'draft' },
          draft: true,
          locale: 'all',
        })

        expect(updated._status[defaultLocale]).toBe('draft')
        expect(updated._status[spanishLocale]).toBe('draft')
        expect(updated._status.xx).toBe('published')
      })

      it('should preserve inaccessible global locales during an all-locale draft save', async () => {
        await payload.updateGlobal({
          slug: globalWithDraftsSlug,
          data: { _status: 'published', text: 'filtered published' },
          locale: 'xx',
          publishAllLocales: false,
        })

        await payload.updateGlobal({
          slug: globalWithDraftsSlug,
          data: {},
          locale: 'all',
          publishAllLocales: true,
        })

        const updated = await payload.updateGlobal({
          slug: globalWithDraftsSlug,
          data: { _status: 'draft' },
          draft: true,
          locale: 'all',
        })

        expect(updated._status[defaultLocale]).toBe('draft')
        expect(updated._status[spanishLocale]).toBe('draft')
        expect(updated._status.xx).toBe('published')
      })

      it('should expose publishAllLocales intent to collection hooks', async () => {
        const doc = await payload.create({
          collection: publicationHookSlug as any,
          data: { _status: 'draft', title: 'draft' },
          locale: defaultLocale,
          publishAllLocales: false,
        })
        createdDocuments.push({ collection: publicationHookSlug, id: doc.id })

        await expect(
          payload.update({
            id: doc.id,
            collection: publicationHookSlug as any,
            data: {},
            locale: defaultLocale,
            publishAllLocales: true,
          }),
        ).rejects.toThrow('Publication status changes are not allowed')
      })

      it('should expose differing locale status to collection hooks', async () => {
        const doc = await payload.create({
          collection: publicationHookSlug as any,
          data: { _status: 'published', title: 'published' },
          publishAllLocales: true,
        })
        createdDocuments.push({ collection: publicationHookSlug, id: doc.id })
        await payload.update({
          id: doc.id,
          collection: publicationHookSlug as any,
          context: { seedPublicationStatus: true },
          data: { _status: 'draft' },
          draft: true,
          locale: spanishLocale,
        })

        await expect(
          payload.update({
            id: doc.id,
            collection: publicationHookSlug as any,
            data: {},
            locale: defaultLocale,
            publishAllLocales: true,
          }),
        ).rejects.toThrow('Publication status changes are not allowed')
      })

      it('should expose differing locale status to global hooks', async () => {
        await payload.updateGlobal({
          slug: publicationHookGlobalSlug as any,
          context: { seedPublicationStatus: true },
          data: { _status: 'published', title: 'published' },
          publishAllLocales: true,
        })
        await payload.updateGlobal({
          slug: publicationHookGlobalSlug as any,
          context: { seedPublicationStatus: true },
          data: { _status: 'draft' },
          draft: true,
          locale: spanishLocale,
        })

        await expect(
          payload.updateGlobal({
            slug: publicationHookGlobalSlug as any,
            data: {},
            locale: defaultLocale,
            publishAllLocales: true,
          }),
        ).rejects.toThrow('Publication status changes are not allowed')
      })

      it('should reject contradictory all-locale publication flags', async () => {
        const doc = await payload.create({
          collection: publicationAccessSlug as any,
          data: { _status: 'draft', title: 'draft' },
          locale: defaultLocale,
          publishAllLocales: false,
        })
        createdDocuments.push({ collection: publicationAccessSlug, id: doc.id })

        await expect(
          payload.update({
            id: doc.id,
            collection: publicationAccessSlug as any,
            data: {},
            publishAllLocales: true,
            unpublishAllLocales: true,
          }),
        ).rejects.toThrow()
      })
    })

    describe('collections', () => {
      describe('on create', () => {
        it('should set other locales to draft upon creation', async () => {
          // Only MongoDB initializes all locales to draft on create
          // SQL databases do not do this otherwise all fields get initialized to null
          if (!mongooseList.includes(process.env.PAYLOAD_DATABASE || '')) {
            return
          }

          const doc = await payload.create({
            collection: allFieldsLocalizedSlug,
            data: {
              text: 'Localized Metadata EN',
              _status: 'published',
            },
            locale: defaultLocale,
          })

          const esDoc = await payload.findByID({
            locale: spanishLocale,
            id: doc.id,
            collection: allFieldsLocalizedSlug,
          })

          expect(esDoc._status).toContain('draft')
        })

        it('should allow publishing of all locales upon creation', async () => {
          const doc = await payload.create({
            collection: allFieldsLocalizedSlug,
            data: {
              text: 'Localized Metadata EN',
              _status: 'published',
            },
            locale: defaultLocale,
            publishAllLocales: true,
          })

          const esDoc = await payload.findByID({
            locale: spanishLocale,
            id: doc.id,
            collection: allFieldsLocalizedSlug,
          })
          const allLocalesDoc = await payload.findByID({
            locale: 'all',
            id: doc.id,
            collection: allFieldsLocalizedSlug,
          })

          expect(esDoc._status).toContain('published')
          expect(allLocalesDoc._status.xx).not.toBe('published')
        })
      })

      describe('querying', () => {
        it('should return correct data based on draft arg', async () => {
          // NOTE: passes in MongoDB, fails in PG
          // -> fails to query on version._status.[localeCode] in `replaceWithDraftIfAvailable` when locale = 'all'

          // create english draft 1
          const doc = await payload.create({
            collection: allFieldsLocalizedSlug,
            data: {
              text: 'english draft 1',
              _status: 'draft',
            },
            draft: true,
            locale: defaultLocale,
          })
          // update english published 1
          await payload.update({
            collection: allFieldsLocalizedSlug,
            id: doc.id,
            data: {
              text: 'english published 1',
              _status: 'published',
            },
            locale: defaultLocale,
          })

          // create spanish draft 1
          await payload.update({
            collection: allFieldsLocalizedSlug,
            id: doc.id,
            data: {
              text: 'spanish draft 1',
              _status: 'draft',
            },
            draft: true,
            locale: spanishLocale,
          })
          // update spanish published 1
          await payload.update({
            collection: allFieldsLocalizedSlug,
            id: doc.id,
            data: {
              text: 'spanish published 1',
              _status: 'published',
            },
            locale: spanishLocale,
          })
          // update spanish draft 2
          await payload.update({
            collection: allFieldsLocalizedSlug,
            id: doc.id,
            data: {
              text: 'spanish draft 2',
              _status: 'draft',
            },
            draft: true,
            locale: spanishLocale,
          })

          const publishedDoc = await payload.findByID({
            collection: allFieldsLocalizedSlug,
            id: doc.id,
            locale: 'all',
            draft: false,
          })

          expect(publishedDoc._status!.en).toBe('published')
          expect(publishedDoc.text!.en).toBe('english published 1')
          expect(publishedDoc._status!.es).toBe('published')
          expect(publishedDoc.text!.es).toBe('spanish published 1')

          const latestVersionDoc = await payload.findByID({
            collection: allFieldsLocalizedSlug,
            id: doc.id,
            draft: true,
            locale: 'all',
          })

          expect(latestVersionDoc._status!.en).toBe('published')
          expect(latestVersionDoc.text!.en).toBe('english published 1')
          expect(latestVersionDoc._status!.es).toBe('draft')
          expect(latestVersionDoc.text!.es).toBe('spanish draft 2')
        })

        it('should mark all locales as draft when a draft save changes a non-localized field', async () => {
          const doc = await publishSharedCollectionLocales({ payload })

          await payload.update({
            collection: allFieldsLocalizedSlug,
            id: doc.id,
            data: {
              nonLocalizedGroup: {
                nonLocalizedText: 'shared draft',
              },
              text: 'english draft',
              _status: 'draft',
            },
            draft: true,
            locale: defaultLocale,
          })

          const allLocalesDraft = await payload.findByID({
            collection: allFieldsLocalizedSlug,
            id: doc.id,
            draft: true,
            locale: 'all',
          })

          expect(allLocalesDraft._status!.en).toBe('draft')
          expect(allLocalesDraft._status!.es).toBe('draft')
          expect(allLocalesDraft.text!.en).toBe('english draft')
          expect(allLocalesDraft.text!.es).toBe('spanish published')
          expect(allLocalesDraft.nonLocalizedGroup?.nonLocalizedText).toBe('shared draft')

          const spanishView = await payload.findByID({
            collection: allFieldsLocalizedSlug,
            id: doc.id,
            draft: true,
            locale: spanishLocale,
          })

          expect(spanishView._status).toBe('draft')
          expect(spanishView.text).toBe('spanish published')
          expect(spanishView.nonLocalizedGroup?.nonLocalizedText).toBe('shared draft')
        })

        it('should preserve non-localized draft changes when another locale saves a localized draft', async () => {
          const doc = await publishSharedCollectionLocales({ payload })

          await payload.update({
            collection: allFieldsLocalizedSlug,
            id: doc.id,
            data: {
              nonLocalizedGroup: {
                nonLocalizedText: 'shared draft from english',
              },
              text: 'english draft before second locale draft',
              _status: 'draft',
            },
            draft: true,
            locale: defaultLocale,
          })

          await payload.update({
            collection: allFieldsLocalizedSlug,
            id: doc.id,
            data: {
              text: 'spanish draft after shared english draft',
              _status: 'draft',
            },
            draft: true,
            locale: spanishLocale,
          })

          const englishDraft = await payload.findByID({
            collection: allFieldsLocalizedSlug,
            id: doc.id,
            draft: true,
            locale: defaultLocale,
          })

          expect(englishDraft._status).toBe('draft')
          expect(englishDraft.nonLocalizedGroup?.nonLocalizedText).toBe('shared draft from english')

          const allLocalesDraft = await payload.findByID({
            collection: allFieldsLocalizedSlug,
            id: doc.id,
            draft: true,
            locale: 'all',
          })

          expect(allLocalesDraft._status!.en).toBe('draft')
          expect(allLocalesDraft._status!.es).toBe('draft')
          expect(allLocalesDraft.nonLocalizedGroup?.nonLocalizedText).toBe(
            'shared draft from english',
          )
        })

        it('should keep published locales published when a draft save changes only localized fields', async () => {
          const doc = await publishSharedCollectionLocales({ payload })

          await payload.update({
            collection: allFieldsLocalizedSlug,
            id: doc.id,
            data: {
              text: 'english draft localized-only test',
              _status: 'draft',
            },
            draft: true,
            locale: defaultLocale,
          })

          const allLocalesDraft = await payload.findByID({
            collection: allFieldsLocalizedSlug,
            id: doc.id,
            draft: true,
            locale: 'all',
          })

          expect(allLocalesDraft._status!.en).toBe('draft')
          expect(allLocalesDraft._status!.es).toBe('published')
          expect(allLocalesDraft.text!.en).toBe('english draft localized-only test')
          expect(allLocalesDraft.text!.es).toBe('spanish published')
          expect(allLocalesDraft.nonLocalizedGroup?.nonLocalizedText).toBe('shared published')
        })

        it('should mark all locales as draft when saving a draft with locale all', async () => {
          const doc = await payload.create({
            collection: publicationAccessSlug as any,
            data: {
              title: 'english published all-locale draft',
              _status: 'published',
            },
            locale: defaultLocale,
          })

          await payload.update({
            collection: publicationAccessSlug as any,
            id: doc.id,
            data: {
              title: 'spanish published all-locale draft',
              _status: 'published',
            },
            locale: spanishLocale,
          })

          await payload.update({
            collection: publicationAccessSlug as any,
            id: doc.id,
            data: {
              title: {
                en: 'english draft all-locale draft',
                es: 'spanish draft all-locale draft',
              },
              _status: 'draft',
            },
            draft: true,
            locale: 'all',
          })

          const allLocalesDraft = await payload.findByID({
            collection: publicationAccessSlug as any,
            id: doc.id,
            draft: true,
            locale: 'all',
          })

          expect(allLocalesDraft._status!.en).toBe('draft')
          expect(allLocalesDraft._status!.es).toBe('draft')
        })

        it('should allow querying metadata per locale', async () => {
          const doc = await payload.create({
            collection: allFieldsLocalizedSlug,
            data: {
              text: 'Localized Metadata EN',
              _status: 'published',
            },
            locale: defaultLocale,
          })
          await payload.update({
            collection: allFieldsLocalizedSlug,
            id: doc.id,
            data: {
              text: 'Localized Metadata ES',
              _status: 'draft',
            },
            draft: true,
            locale: spanishLocale,
          })

          const esPublished = await payload.find({
            locale: spanishLocale,
            collection: allFieldsLocalizedSlug,
            where: {
              and: [
                {
                  id: {
                    equals: doc.id,
                  },
                },
                {
                  _status: {
                    equals: 'published',
                  },
                },
              ],
            },
          })
          expect(esPublished.totalDocs).toBe(0)

          const esDraft = await payload.find({
            locale: spanishLocale,
            collection: allFieldsLocalizedSlug,
            draft: true,
            where: {
              and: [
                {
                  id: {
                    equals: doc.id,
                  },
                },
                {
                  _status: {
                    equals: 'draft',
                  },
                },
              ],
            },
          })

          expect(esDraft.totalDocs).toBe(1)
          expect(esDraft.docs[0]!.text).toBe('Localized Metadata ES')

          const enPublished = await payload.find({
            locale: defaultLocale,
            collection: allFieldsLocalizedSlug,
            draft: true,
            where: {
              and: [
                {
                  id: {
                    equals: doc.id,
                  },
                },
                {
                  _status: {
                    equals: 'published',
                  },
                },
              ],
            },
          })
          expect(enPublished.totalDocs).toBe(1)
          expect(enPublished.docs[0]!.text).toBe('Localized Metadata EN')
        })
      })

      describe('on update', () => {
        it('should publish and unpublish single locales', async () => {
          const doc = await payload.create({
            collection: allFieldsLocalizedSlug,
            data: {
              text: 'en published',
              _status: 'published',
            },
            locale: defaultLocale,
          })

          await payload.update({
            collection: allFieldsLocalizedSlug,
            id: doc.id,
            data: {
              text: 'en draft',
              _status: 'draft',
            },
            draft: true,
            locale: defaultLocale,
          })

          await payload.update({
            collection: allFieldsLocalizedSlug,
            id: doc.id,
            data: {
              text: 'es published',
              _status: 'published',
            },
            locale: spanishLocale,
          })

          const mainDocument = await payload.findByID({
            locale: 'all',
            id: doc.id,
            collection: allFieldsLocalizedSlug,
            draft: false,
          })

          expect(mainDocument._status!.es).toBe('published')
          expect(mainDocument.text!.es).toBe('es published')
          expect(mainDocument._status!.en).toBe('published')
          expect(mainDocument.text!.en).toBe('en published')

          const latestVersion = await payload.findByID({
            locale: 'all',
            id: doc.id,
            collection: allFieldsLocalizedSlug,
            draft: true,
          })

          expect(latestVersion._status!.es).toBe('published')
          expect(latestVersion.text!.es).toBe('es published')
          expect(latestVersion._status!.en).toBe('draft')
          expect(latestVersion.text!.en).toBe('en draft')
        })

        it('should publish and unpublish all', async () => {
          const doc = await payload.create({
            collection: allFieldsLocalizedSlug,
            data: {
              text: 'en draft',
              _status: 'draft',
            },
            locale: defaultLocale,
          })

          await payload.update({
            collection: allFieldsLocalizedSlug,
            id: doc.id,
            data: {
              text: 'es draft',
              _status: 'draft',
            },
            locale: spanishLocale,
          })

          await payload.update({
            collection: allFieldsLocalizedSlug,
            id: doc.id,
            data: {
              text: 'en published',
              _status: 'published',
            },
            locale: 'en',
            publishAllLocales: true,
          })

          const mainDocument = await payload.findByID({
            locale: 'all',
            id: doc.id,
            collection: allFieldsLocalizedSlug,
            draft: false,
          })

          expect(mainDocument._status!.en).toBe('published')
          expect(mainDocument.text!.en).toBe('en published')
          expect(mainDocument._status!.es).toBe('published')
          expect(mainDocument.text!.es).toBe('es draft')

          await payload.update({
            collection: allFieldsLocalizedSlug,
            id: doc.id,
            unpublishAllLocales: true,
            data: {},
          })

          const unpublishedDocument = await payload.findByID({
            locale: 'all',
            id: doc.id,
            collection: allFieldsLocalizedSlug,
            draft: false,
          })

          expect(unpublishedDocument._status!.en).toBe('draft')
          expect(unpublishedDocument._status!.es).toBe('draft')
        })

        it('should mark all locales as draft when a global draft save changes a non-localized field', async () => {
          await publishSharedGlobalLocales({ payload })

          await payload.updateGlobal({
            slug: localizedStatusSharedGlobalSlug,
            data: {
              sharedText: 'english global draft',
              _status: 'draft',
            },
            draft: true,
            locale: defaultLocale,
          })

          const allLocalesDraft = await payload.findGlobal({
            slug: localizedStatusSharedGlobalSlug,
            draft: true,
            locale: 'all',
          })

          expect(allLocalesDraft._status!.en).toBe('draft')
          expect(allLocalesDraft._status!.es).toBe('draft')
        })

        it('should keep published locales published when a global draft save changes only localized fields', async () => {
          await publishSharedGlobalLocales({ payload })

          await payload.updateGlobal({
            slug: localizedStatusSharedGlobalSlug,
            data: {
              localizedText: 'english global draft localized-only',
              _status: 'draft',
            },
            draft: true,
            locale: defaultLocale,
          })

          const allLocalesDraft = await payload.findGlobal({
            slug: localizedStatusSharedGlobalSlug,
            draft: true,
            locale: 'all',
          })

          expect(allLocalesDraft._status!.en).toBe('draft')
          expect(allLocalesDraft._status!.es).toBe('published')
          expect(allLocalesDraft.localizedText!.en).toBe('english global draft localized-only')
          expect(allLocalesDraft.localizedText!.es).toBe(spanishTitle)
          expect(allLocalesDraft.sharedText).toBe('shared published')
        })

        it('should mark all locales as draft when saving a global draft with locale all', async () => {
          await publishSharedGlobalLocales({ payload })

          await payload.updateGlobal({
            slug: localizedStatusSharedGlobalSlug,
            data: {
              localizedText: {
                en: 'english global draft all-locale draft',
                es: 'spanish global draft all-locale draft',
              },
              _status: 'draft',
            },
            draft: true,
            locale: 'all',
          })

          const allLocalesDraft = await payload.findGlobal({
            slug: localizedStatusSharedGlobalSlug,
            draft: true,
            locale: 'all',
          })

          expect(allLocalesDraft._status!.en).toBe('draft')
          expect(allLocalesDraft._status!.es).toBe('draft')
        })
      })
    })

    describe('globals', () => {
      describe('querying', () => {
        it('should return correct data based on draft arg', async () => {
          // NOTE: passes in MongoDB, fails in PG
          // -> fails to query on version._status.[localeCode] in `replaceWithDraftIfAvailable` when locale = 'all'

          // create english draft 1
          await payload.updateGlobal({
            slug: globalWithDraftsSlug,
            data: {
              text: 'english draft 1',
              _status: 'draft',
            },
            draft: true,
            locale: defaultLocale,
          })
          // update english published 1
          await payload.updateGlobal({
            slug: globalWithDraftsSlug,
            data: {
              text: 'english published 1',
              _status: 'published',
            },
            locale: defaultLocale,
          })

          // create spanish draft 1
          await payload.updateGlobal({
            slug: globalWithDraftsSlug,
            data: {
              text: 'spanish draft 1',
              _status: 'draft',
            },
            draft: true,
            locale: spanishLocale,
          })
          // update spanish published 1
          await payload.updateGlobal({
            slug: globalWithDraftsSlug,
            data: {
              text: 'spanish published 1',
              _status: 'published',
            },
            locale: spanishLocale,
          })
          // update spanish draft 2
          await payload.updateGlobal({
            slug: globalWithDraftsSlug,
            data: {
              text: 'spanish draft 2',
              _status: 'draft',
            },
            draft: true,
            locale: spanishLocale,
          })

          const publishedDoc = await payload.findGlobal({
            slug: globalWithDraftsSlug,
            locale: 'all',
            draft: false,
          })

          expect(publishedDoc._status!.en).toBe('published')
          expect(publishedDoc.text!.en).toBe('english published 1')
          expect(publishedDoc._status!.es).toBe('published')
          expect(publishedDoc.text!.es).toBe('spanish published 1')

          const latestVersionDoc = await payload.findGlobal({
            slug: globalWithDraftsSlug,
            draft: true,
            locale: 'all',
          })

          expect(latestVersionDoc._status!.en).toBe('published')
          expect(latestVersionDoc.text!.en).toBe('english published 1')
          expect(latestVersionDoc._status!.es).toBe('draft')
          expect(latestVersionDoc.text!.es).toBe('spanish draft 2')
        })
      })

      describe('on update', () => {
        it('should publish and unpublish single locales', async () => {
          const doc = await payload.updateGlobal({
            slug: globalWithDraftsSlug,
            data: {
              text: 'en published',
              _status: 'published',
            },
            locale: defaultLocale,
          })

          await payload.updateGlobal({
            slug: globalWithDraftsSlug,
            data: {
              text: 'en draft',
              _status: 'draft',
            },
            draft: true,
            locale: defaultLocale,
          })

          await payload.updateGlobal({
            slug: globalWithDraftsSlug,
            data: {
              text: 'es published',
              _status: 'published',
            },
            locale: spanishLocale,
          })

          const mainDocument = await payload.findGlobal({
            slug: globalWithDraftsSlug,
            locale: 'all',
            draft: false,
          })

          expect(mainDocument._status!.es).toBe('published')
          expect(mainDocument.text!.es).toBe('es published')
          expect(mainDocument._status!.en).toBe('published')
          expect(mainDocument.text!.en).toBe('en published')

          const latestVersion = await payload.findGlobal({
            slug: globalWithDraftsSlug,
            locale: 'all',
            draft: true,
          })

          expect(latestVersion._status!.es).toBe('published')
          expect(latestVersion.text!.es).toBe('es published')
          expect(latestVersion._status!.en).toBe('draft')
          expect(latestVersion.text!.en).toBe('en draft')
        })

        it('should publish and unpublish all', async () => {
          const doc = await payload.updateGlobal({
            slug: globalWithDraftsSlug,
            data: {
              text: 'en draft',
              _status: 'draft',
            },
            locale: defaultLocale,
          })

          await payload.updateGlobal({
            slug: globalWithDraftsSlug,
            data: {
              text: 'es draft',
              _status: 'draft',
            },
            locale: spanishLocale,
          })

          await payload.updateGlobal({
            slug: globalWithDraftsSlug,
            data: {
              text: 'en published',
              _status: 'published',
            },
            locale: defaultLocale,
            publishAllLocales: true,
          })

          const mainDocument = await payload.findGlobal({
            slug: globalWithDraftsSlug,
            locale: 'all',
            draft: false,
          })

          expect(mainDocument._status!.en).toBe('published')
          expect(mainDocument.text!.en).toBe('en published')
          expect(mainDocument._status!.es).toBe('published')
          expect(mainDocument.text!.es).toBe('es draft')

          await payload.updateGlobal({
            slug: globalWithDraftsSlug,
            unpublishAllLocales: true,
            data: {},
          })

          const unpublishedDocument = await payload.findGlobal({
            slug: globalWithDraftsSlug,
            locale: 'all',
            draft: false,
          })

          expect(unpublishedDocument._status!.en).toBe('draft')
          expect(unpublishedDocument._status!.es).toBe('draft')
        })
      })
    })

    describe('fallback behavior', () => {
      let allFieldsPostWithLocalizedData: any

      beforeAll(async () => {
        allFieldsPostWithLocalizedData = await payload.create({
          collection: allFieldsLocalizedSlug,
          data: {
            text: englishTitle,
          },
          locale: englishLocale,
        })

        await payload.update({
          id: allFieldsPostWithLocalizedData.id,
          collection: allFieldsLocalizedSlug,
          data: {
            text: spanishTitle,
          },
          locale: spanishLocale,
        })
      })

      it('should fallback to english translation when empty', async () => {
        await payload.update({
          id: allFieldsPostWithLocalizedData.id,
          collection: allFieldsLocalizedSlug,
          data: {
            text: '',
          },
          locale: spanishLocale,
        })

        const localizedFallback: any = await payload.findByID({
          id: allFieldsPostWithLocalizedData.id,
          collection: allFieldsLocalizedSlug,
          locale: 'all',
        })

        expect(localizedFallback.text.en).toEqual(englishTitle)
        expect(localizedFallback.text.es).toEqual('')

        const retrievedInSpanish = await payload.findByID({
          id: allFieldsPostWithLocalizedData.id,
          collection: allFieldsLocalizedSlug,
          locale: spanishLocale,
        })

        expect(retrievedInSpanish.text).toEqual(englishTitle)
      })

      it('should respect fallback none', async () => {
        const localizedFallback: any = await payload.findByID({
          id: allFieldsPostWithLocalizedData.id,
          collection: allFieldsLocalizedSlug,
          locale: portugueseLocale,
          fallbackLocale: 'none',
        })

        expect(localizedFallback.text).not.toBeDefined()
      })
    })
  })

  describe('localized queries', () => {
    it('should count versions with query on localized field', async () => {
      await payload.create({
        collection: localizedDraftsSlug,
        data: {
          title: 'Localized Drafts EN',
        },
        locale: defaultLocale,
      })

      const result2 = await payload.countVersions({
        collection: localizedDraftsSlug,
        where: {
          'version.title': {
            equals: 'Localized Drafts EN',
          },
        },
      })
      expect(result2.totalDocs).toBe(1)
    })

    it('should count global versions with query on localized field respecting locale', async () => {
      await payload.updateGlobal({
        slug: globalWithDraftsSlug,
        data: { text: 'global count en', _status: 'published' },
        locale: defaultLocale,
      })

      await payload.updateGlobal({
        slug: globalWithDraftsSlug,
        data: { text: 'global count es', _status: 'published' },
        locale: spanishLocale,
      })

      const englishWhere = { 'version.text': { equals: 'global count en' } }

      const inEnglish = await payload.countGlobalVersions({
        global: globalWithDraftsSlug,
        locale: defaultLocale,
        where: englishWhere,
      })

      const inSpanish = await payload.countGlobalVersions({
        global: globalWithDraftsSlug,
        locale: spanishLocale,
        where: englishWhere,
      })

      expect(inEnglish.totalDocs).toBeGreaterThan(0)
      expect(inSpanish.totalDocs).toBe(0)
    })
  })

  describe('scheduled publish with localized status', () => {
    const runDueJobs = () => payload.jobs.run({ overrideAccess: true })

    const createDraftInBothLocales = async () => {
      const doc = await payload.create({
        collection: scheduledLocalizedStatusSlug,
        data: { title: 'English draft' },
        draft: true,
        locale: defaultLocale,
      })

      await payload.update({
        id: doc.id,
        collection: scheduledLocalizedStatusSlug,
        data: { title: 'Spanish draft' },
        draft: true,
        locale: spanishLocale,
      })

      return doc
    }

    const statusByLocale = async (id: number | string) => {
      const doc = await payload.findByID({
        id,
        collection: scheduledLocalizedStatusSlug,
        locale: 'all',
      })

      return {
        [defaultLocale]: (doc._status as unknown as Record<string, string>)[defaultLocale],
        [spanishLocale]: (doc._status as unknown as Record<string, string>)[spanishLocale],
      }
    }

    const queue = (input: Record<string, unknown>) =>
      payload.jobs.queue({ input: input as any, task: 'schedulePublish' })

    afterEach(async () => {
      await payload.delete({ collection: scheduledLocalizedStatusSlug, where: {} })
      await payload.delete({ collection: 'payload-jobs', where: {} })
    })

    it('should publish only the requested locale', async () => {
      const doc = await createDraftInBothLocales()

      await queue({
        type: 'publish',
        doc: { relationTo: scheduledLocalizedStatusSlug, value: String(doc.id) },
        locale: spanishLocale,
      })
      await runDueJobs()

      expect(await statusByLocale(doc.id)).toStrictEqual({
        [defaultLocale]: 'draft',
        [spanishLocale]: 'published',
      })
    })

    it('should publish every locale when no locale is given', async () => {
      const doc = await createDraftInBothLocales()

      await queue({
        type: 'publish',
        doc: { relationTo: scheduledLocalizedStatusSlug, value: String(doc.id) },
      })
      await runDueJobs()

      expect(await statusByLocale(doc.id)).toStrictEqual({
        [defaultLocale]: 'published',
        [spanishLocale]: 'published',
      })
    })

    it('should unpublish every locale when no locale is given', async () => {
      const doc = await createDraftInBothLocales()

      await payload.update({
        id: doc.id,
        collection: scheduledLocalizedStatusSlug,
        data: { _status: 'published' },
        publishAllLocales: true,
      })

      await queue({
        type: 'unpublish',
        doc: { relationTo: scheduledLocalizedStatusSlug, value: String(doc.id) },
      })
      await runDueJobs()

      expect(await statusByLocale(doc.id)).toStrictEqual({
        [defaultLocale]: 'draft',
        [spanishLocale]: 'draft',
      })
    })

    it('should unpublish only the requested locale', async () => {
      const doc = await createDraftInBothLocales()

      await payload.update({
        id: doc.id,
        collection: scheduledLocalizedStatusSlug,
        data: { _status: 'published' },
        publishAllLocales: true,
      })

      await queue({
        type: 'unpublish',
        doc: { relationTo: scheduledLocalizedStatusSlug, value: String(doc.id) },
        locale: spanishLocale,
      })
      await runDueJobs()

      expect(await statusByLocale(doc.id)).toStrictEqual({
        [defaultLocale]: 'published',
        [spanishLocale]: 'draft',
      })
    })

    it('should publish and unpublish every locale of a global when no locale is given', async () => {
      await payload.updateGlobal({
        slug: scheduledLocalizedStatusGlobalSlug,
        data: { title: 'English draft' },
        draft: true,
        locale: defaultLocale,
      })

      await payload.updateGlobal({
        slug: scheduledLocalizedStatusGlobalSlug,
        data: { title: 'Spanish draft' },
        draft: true,
        locale: spanishLocale,
      })

      const globalStatus = async () => {
        const doc = await payload.findGlobal({
          slug: scheduledLocalizedStatusGlobalSlug,
          locale: 'all',
        })
        const status = doc._status as unknown as Record<string, string>

        return { [defaultLocale]: status[defaultLocale], [spanishLocale]: status[spanishLocale] }
      }

      await queue({ type: 'publish', global: scheduledLocalizedStatusGlobalSlug })
      await runDueJobs()

      expect(await globalStatus()).toStrictEqual({
        [defaultLocale]: 'published',
        [spanishLocale]: 'published',
      })

      await queue({ type: 'unpublish', global: scheduledLocalizedStatusGlobalSlug })
      await runDueJobs()

      expect(await globalStatus()).toStrictEqual({
        [defaultLocale]: 'draft',
        [spanishLocale]: 'draft',
      })
    })
  })
})

async function createLocalizedPost(data: {
  title: {
    [defaultLocale]: string
    [spanishLocale]: string
  }
}): Promise<LocalizedPost> {
  const localizedRelation: any = await payload.create({
    collection,
    data: {
      title: data.title.en,
    },
  })

  await payload.update({
    id: localizedRelation.id,
    collection,
    data: {
      title: data.title.es,
    },
    locale: spanishLocale,
  })

  return localizedRelation
}
