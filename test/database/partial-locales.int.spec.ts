import type { Payload } from 'payload'

import { expect } from 'vitest'

import { test } from '../__helpers/int/vitest.js'
import { customSchemaSlug, relationASlug } from './shared.js'

test.suite(
  'Partial localized child-table updates',
  { config: './config.ts', db: 'drizzle' },
  () => {
    test('should replace only the supplied locales and paths on the selected parent', async ({
      payload,
    }) => {
      const { id, english, spanish } = await createDocument({ payload })
      const other = await createDocument({ payload })

      const updated = await payload.db.updateOne({
        id,
        collection: customSchemaSlug,
        data: {
          localizedNumbers: { en: [3] },
          localizedRelationship: { en: [] },
          localizedSelect: { en: [] },
          localizedTexts: { en: ['Updated English text'] },
          metadata: { es: { related: [english] } },
        },
      })

      expect(updated.localizedRelationship).toEqual({ es: [spanish] })
      expect(updated.localizedTexts).toEqual({ en: ['Updated English text'], es: ['Spanish text'] })
      expect(updated.localizedNumbers).toEqual({ en: [3], es: [2] })
      expect(updated.localizedSelect).toEqual({ es: ['b'] })
      expect(updated.metadata).toMatchObject({
        en: { related: [english] },
        es: { related: [english] },
      })

      const untouched = await payload.db.findOne({
        collection: customSchemaSlug,
        where: { id: { equals: other.id } },
      })

      expect(untouched).toMatchObject(other.document)
    })

    test.for([{ value: null }, { value: [] }])(
      'should clear only the supplied locale with $value',
      async ({ value }, { payload }) => {
        const { id, spanish } = await createDocument({ payload })

        const updated = await payload.db.updateOne({
          id,
          collection: customSchemaSlug,
          data: {
            localizedNumbers: { en: value },
            localizedRelationship: { en: value },
            localizedSelect: { en: value },
            localizedTexts: { en: value },
          },
        })

        expect(updated.localizedNumbers).toEqual({ es: [2] })
        expect(updated.localizedRelationship).toEqual({ es: [spanish] })
        expect(updated.localizedSelect).toEqual({ es: ['b'] })
        expect(updated.localizedTexts).toEqual({ es: ['Spanish text'] })
      },
    )

    test('should leave omitted fields intact when replacing a localized select', async ({
      payload,
    }) => {
      const { id, document } = await createDocument({ payload })

      const updated = await payload.db.updateOne({
        id,
        collection: customSchemaSlug,
        data: { localizedSelect: { en: ['c'] } },
      })

      expect(updated).toMatchObject({ ...document, localizedSelect: { en: ['c'], es: ['b'] } })
    })

    test('should apply different relationship operations per locale in a single update', async ({
      payload,
    }) => {
      const { id, english, spanish } = await createDocument({ payload })

      const updated = await payload.db.updateOne({
        id,
        collection: customSchemaSlug,
        data: {
          localizedRelationship: {
            en: { $push: spanish },
            es: { $remove: spanish },
          },
        },
      })

      expect(updated.localizedRelationship).toEqual({ en: [english, spanish] })
    })

    test('should scope relationship pushes and removals to the inherited locale', async ({
      payload,
    }) => {
      const { id, english, spanish } = await createDocument({ payload })

      const pushed = await payload.db.updateOne({
        id,
        collection: customSchemaSlug,
        data: { metadata: { en: { related: { $push: spanish } } } },
      })

      expect(pushed.metadata).toMatchObject({
        en: { related: [english, spanish] },
        es: { related: [spanish] },
      })

      const removed = await payload.db.updateOne({
        id,
        collection: customSchemaSlug,
        data: { metadata: { en: { related: { $remove: spanish } } } },
      })

      expect(removed.metadata).toMatchObject({
        en: { related: [english] },
        es: { related: [spanish] },
      })
    })
  },
)

async function createDocument({ payload }: { payload: Payload }) {
  const { id: english } = await payload.db.create({
    collection: relationASlug,
    data: { title: 'English relationship' },
  })
  const { id: spanish } = await payload.db.create({
    collection: relationASlug,
    data: { title: 'Spanish relationship' },
  })
  const document = {
    localizedNumbers: { en: [1], es: [2] },
    localizedRelationship: { en: [english], es: [spanish] },
    localizedSelect: { en: ['a'], es: ['b'] },
    localizedTexts: { en: ['English text'], es: ['Spanish text'] },
    metadata: { en: { related: [english] }, es: { related: [spanish] } },
  }
  const { id } = await payload.db.create({ collection: customSchemaSlug, data: document })

  return { id, document, english, spanish }
}
