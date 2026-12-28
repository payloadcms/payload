import type { MongooseAdapter } from '@payloadcms/db-mongodb'
import type { IndexDirection, IndexOptions } from 'mongoose'
import type { FlattenedField, Payload, ValidationError, Where } from 'payload'

import path from 'path'
import { reload } from 'payload'
import { getDateOnlyComparison } from 'payload/shared'
import { fileURLToPath } from 'url'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect } from 'vitest'

import type { NextRESTClient } from '../__helpers/shared/NextRESTClient.js'
import type { BlockField, GroupField } from './payload-types.js'

import { it } from '../__helpers/int/vitest.js'
import { initPayloadInt } from '../__helpers/shared/initPayloadInt.js'
import { isMongoose, mongooseList } from '../__helpers/shared/isMongoose.js'
import { devUser } from '../credentials.js'
import { arrayDefaultValue } from './collections/Array/index.js'
import { blockFieldHookCalls } from './collections/Blocks/hookCalls.js'
import { blocksDoc } from './collections/Blocks/shared.js'
import { dateDoc } from './collections/Date/shared.js'
import { groupDefaultChild, groupDefaultValue } from './collections/Group/index.js'
import { namedGroupDoc } from './collections/Group/shared.js'
import { defaultNumber } from './collections/Number/index.js'
import { numberDoc } from './collections/Number/shared.js'
import { pointDoc } from './collections/Point/shared.js'
import { slugFieldAutosaveSlug } from './collections/SlugFieldAutosave/shared.js'
import {
  localizedTextValue,
  namedTabDefaultValue,
  namedTabText,
} from './collections/Tabs/constants.js'
import { tabsDoc } from './collections/Tabs/shared.js'
import { defaultText } from './collections/Text/shared.js'
import { clearAndSeedEverything } from './seed.js'
import {
  arrayFieldsSlug,
  blockFieldsSlug,
  checkboxFieldsSlug,
  collapsibleFieldsSlug,
  customIDNestedSlug,
  dateFieldsSlug,
  duplicateFieldsSlug,
  groupFieldsSlug,
  jsonFieldsSlug,
  numberFieldsSlug,
  relationshipFieldsSlug,
  selectVersionsFieldsSlug,
  slugFieldsSlug,
  tabsFieldsSlug,
  textFieldsSlug,
} from './slugs.js'
let restClient: NextRESTClient
let user: any
let payload: Payload

const filename = fileURLToPath(import.meta.url)
const dirname = path.dirname(filename)

const drizzleIt = mongooseList.includes(process.env.PAYLOAD_DATABASE || '') ? it.skip : it
describe('Fields', () => {
  beforeAll(async () => {
    process.env.SEED_IN_CONFIG_ONINIT = 'false' // Makes it so the payload config onInit seed is not run. Otherwise, the seed would be run unnecessarily twice for the initial test run - once for beforeEach and once for onInit
    ;({ payload, restClient } = await initPayloadInt(dirname))

    // Seed ONCE for all tests
    await clearAndSeedEverything(payload)

    await restClient.login({
      slug: 'users',
      credentials: devUser,
    })
    user = await payload.login({
      collection: 'users',
      data: {
        email: devUser.email,
        password: devUser.password,
      },
    })
  })

  afterAll(async () => {
    await payload.destroy()
  })

  describe('text', () => {
    const createdDuplicateIDs: (number | string)[] = []
    const createdTextIDs: (number | string)[] = []
    let doc
    const text = 'text field'

    beforeEach(async () => {
      doc = await payload.create({
        collection: 'text-fields',
        data: { text },
      })
    })

    afterEach(async () => {
      for (const id of createdDuplicateIDs) {
        await payload.delete({ collection: duplicateFieldsSlug, id })
      }
      createdDuplicateIDs.length = 0

      for (const id of createdTextIDs) {
        await payload.delete({ collection: textFieldsSlug, id })
      }
      createdTextIDs.length = 0
    })

    it('should use the default for a field disabled during duplication', async () => {
      const source = await payload.create({
        collection: duplicateFieldsSlug,
        data: {
          disabledText: 'source-value',
          text,
        },
      })
      createdDuplicateIDs.push(source.id)

      const duplicate = await payload.duplicate({
        collection: duplicateFieldsSlug,
        id: source.id,
      })
      createdDuplicateIDs.push(duplicate.id)

      expect(duplicate.disabledText).toBe('duplicate-disabled-default')
    })

    it('should apply nested defaults when a group is disabled during duplication', async () => {
      const source = await payload.create({
        collection: duplicateFieldsSlug,
        data: {
          disabledGroup: {
            value: 'source-value',
          },
          text,
        },
      })
      createdDuplicateIDs.push(source.id)

      const duplicate = await payload.duplicate({
        collection: duplicateFieldsSlug,
        id: source.id,
      })
      createdDuplicateIDs.push(duplicate.id)

      expect(duplicate.disabledGroup).toEqual({
        value: 'duplicate-disabled-group-default',
      })
    })

    it('should apply nested defaults when an array is disabled during duplication', async () => {
      const source = await payload.create({
        collection: duplicateFieldsSlug,
        data: {
          disabledArray: [
            {
              value: 'source-value',
            },
          ],
          text,
        },
      })
      createdDuplicateIDs.push(source.id)

      const duplicate = await payload.duplicate({
        collection: duplicateFieldsSlug,
        id: source.id,
      })
      createdDuplicateIDs.push(duplicate.id)

      expect(duplicate.disabledArray).toHaveLength(1)
      expect(duplicate.disabledArray?.[0]?.value).toBe('duplicate-disabled-array-default')
    })

    it('should apply nested defaults when blocks are disabled during duplication', async () => {
      const source = await payload.create({
        collection: duplicateFieldsSlug,
        data: {
          disabledBlocks: [
            {
              blockType: 'disabledBlock',
              value: 'source-value',
            },
          ],
          text,
        },
      })
      createdDuplicateIDs.push(source.id)

      const duplicate = await payload.duplicate({
        collection: duplicateFieldsSlug,
        id: source.id,
      })
      createdDuplicateIDs.push(duplicate.id)

      expect(duplicate.disabledBlocks).toHaveLength(1)
      expect(duplicate.disabledBlocks?.[0]?.value).toBe('duplicate-disabled-block-default')
    })

    it('should apply a nested field default without discarding its array row', async () => {
      const source = await payload.create({
        collection: duplicateFieldsSlug,
        data: {
          childDisabledArray: [
            {
              preserved: 'preserved-source-value',
              reset: 'reset-source-value',
            },
          ],
          text,
        },
      })
      createdDuplicateIDs.push(source.id)

      const duplicate = await payload.duplicate({
        collection: duplicateFieldsSlug,
        context: {
          shouldThrowDisabledDuplicateDescendantHook: true,
        },
        id: source.id,
      })
      createdDuplicateIDs.push(duplicate.id)

      expect(duplicate.childDisabledArray).toHaveLength(1)
      expect(duplicate.childDisabledArray?.[0]).toMatchObject({
        preserved: 'preserved-source-value',
        reset: 'duplicate-disabled-child-default',
      })
    })

    it('should accept request data for a field disabled during duplication', async () => {
      const source = await payload.create({
        collection: duplicateFieldsSlug,
        data: {
          disabledText: 'source-value',
          text,
        },
      })
      createdDuplicateIDs.push(source.id)

      const duplicate = await payload.duplicate({
        collection: duplicateFieldsSlug,
        data: {
          disabledText: 'request-value',
        },
        id: source.id,
      })
      createdDuplicateIDs.push(duplicate.id)

      expect(duplicate.disabledText).toBe('request-value')
    })

    it('should skip beforeDuplicate hooks for a field disabled during duplication', async () => {
      const source = await payload.create({
        collection: duplicateFieldsSlug,
        data: {
          disabledHookText: 'source-value',
          text,
        },
      })
      createdDuplicateIDs.push(source.id)

      const duplicate = await payload.duplicate({
        collection: duplicateFieldsSlug,
        context: {
          shouldThrowDisabledDuplicateHook: true,
        },
        id: source.id,
      })
      createdDuplicateIDs.push(duplicate.id)

      expect(duplicate.disabledHookText).toBe('duplicate-disabled-hook-default')
    })

    it('should use the localized default for a localized field disabled during duplication', async () => {
      const source = await payload.create({
        collection: duplicateFieldsSlug,
        data: {
          disabledLocalizedText: 'localized-source-value',
          text,
        },
        locale: 'en',
      })
      createdDuplicateIDs.push(source.id)

      const duplicate = await payload.duplicate({
        collection: duplicateFieldsSlug,
        id: source.id,
        locale: 'en',
      })
      createdDuplicateIDs.push(duplicate.id)

      expect(duplicate.disabledLocalizedText).toBe('duplicate-disabled-localized-default')
    })

    it('creates with default values', () => {
      expect(doc.text).toStrictEqual(text)
      expect(doc.defaultString).toStrictEqual(defaultText)
      expect(doc.defaultEmptyString).toStrictEqual('')
      expect(doc.defaultFunction).toStrictEqual(defaultText)
      expect(doc.defaultAsync).toStrictEqual(defaultText)
    })

    it('should populate default values in beforeValidate hook', async () => {
      const { dependentOnFieldWithDefaultValue, fieldWithDefaultValue } = await payload.create({
        collection: 'text-fields',
        data: { text },
      })

      expect(fieldWithDefaultValue).toEqual(dependentOnFieldWithDefaultValue)
    })

    it('should populate function default values from req', async () => {
      const text = await payload.create({
        req: {
          context: {
            defaultValue: 'from-context',
          },
        },
        collection: 'text-fields',
        data: { text: 'required' },
      })

      expect(text.defaultValueFromReq).toBe('from-context')
    })

    it('should localize an array of strings using hasMany', async () => {
      const localizedHasMany = ['hello', 'world']
      const { id } = await payload.create({
        collection: 'text-fields',
        data: {
          localizedHasMany,
          text,
        },
        locale: 'en',
      })
      const localizedDoc = await payload.findByID({
        id,
        collection: 'text-fields',
        locale: 'all',
      })

      // @ts-expect-error
      expect(localizedDoc.localizedHasMany.en).toEqual(localizedHasMany)
    })

    it('should validate localized required text field with locale all', async () => {
      const doc = await payload.create({
        collection: 'text-fields',
        data: {
          text: 'required',
          // @ts-expect-error locale 'all' accepts object values for localized fields
          localizedRequiredText: {
            en: 'English text',
            es: 'Spanish text',
          },
        },
        locale: 'all',
      })

      const allLocales = await payload.findByID({
        id: doc.id,
        collection: 'text-fields',
        locale: 'all',
      })

      // @ts-expect-error
      expect(allLocales.localizedRequiredText.en).toEqual('English text')
      // @ts-expect-error
      expect(allLocales.localizedRequiredText.es).toEqual('Spanish text')

      await payload.delete({ collection: 'text-fields', id: doc.id })
    })

    it('should enforce localized text length validation with locale all', async () => {
      await expect(
        payload.create({
          collection: 'text-fields',
          data: {
            text: 'required',
            // @ts-expect-error locale 'all' accepts object values for localized fields
            localizedRequiredText: {
              en: 'English text',
              es: 'no',
            },
          },
          locale: 'all',
        }),
      ).rejects.toThrow('The following field is invalid: Localized Required Text')
    })

    it('should skip validation for locales omitted from a locale all write', async () => {
      const doc = await payload.create({
        collection: 'text-fields',
        data: {
          text: 'required',
          // @ts-expect-error locale 'all' accepts object values for localized fields
          localizedRequiredText: {
            en: 'English text',
          },
        },
        locale: 'all',
      })

      const allLocales = await payload.findByID({
        id: doc.id,
        collection: 'text-fields',
        locale: 'all',
      })

      // @ts-expect-error
      expect(allLocales.localizedRequiredText.en).toEqual('English text')

      await payload.delete({ collection: 'text-fields', id: doc.id })
    })

    it('should enforce maxLength per locale and name the failing locale with locale all', async () => {
      await expect(
        payload.create({
          collection: 'text-fields',
          data: {
            text: 'required',
            // @ts-expect-error locale 'all' accepts object values for localized fields
            localizedRequiredText: {
              en: 'English text',
              es: 'this value is definitely longer than twenty characters',
            },
          },
          locale: 'all',
        }),
      ).rejects.toThrow('Localized Required Text (es)')
    })

    it('should treat an empty locale map as missing for a required field with locale all', async () => {
      await expect(
        payload.create({
          collection: 'text-fields',
          data: {
            text: 'required',
            // @ts-expect-error locale 'all' accepts object values for localized fields
            localizedRequiredText: {},
          },
          locale: 'all',
        }),
      ).rejects.toThrow('The following field is invalid: Localized Required Text')
    })

    it('should enforce localized length validation on update with locale all', async () => {
      const doc = await payload.create({
        collection: 'text-fields',
        data: {
          text: 'required',
          // @ts-expect-error locale 'all' accepts object values for localized fields
          localizedRequiredText: {
            en: 'English text',
            es: 'Spanish text',
          },
        },
        locale: 'all',
      })

      await expect(
        // @ts-expect-error locale 'all' accepts object values for localized fields
        payload.update({
          id: doc.id,
          collection: 'text-fields',
          data: {
            localizedRequiredText: {
              en: 'English text',
              es: 'no',
            },
          },
          locale: 'all',
        }),
      ).rejects.toThrow('The following field is invalid: Localized Required Text')

      await payload.delete({ collection: 'text-fields', id: doc.id })
    })

    it('should persist updated values on a locale all update', async () => {
      const doc = await payload.create({
        collection: 'text-fields',
        data: {
          text: 'required',
          // @ts-expect-error locale all
          localizedRequiredText: { en: 'English one', es: 'Spanish one' },
        },
        locale: 'all',
      })

      // @ts-expect-error locale all
      await payload.update({
        id: doc.id,
        collection: 'text-fields',
        data: {
          localizedRequiredText: { en: 'English two', es: 'Spanish two' },
        },
        locale: 'all',
      })

      const refetched: any = await payload.findByID({
        id: doc.id,
        collection: 'text-fields',
        locale: 'all',
      })

      expect(refetched.localizedRequiredText.en).toStrictEqual('English two')
      expect(refetched.localizedRequiredText.es).toStrictEqual('Spanish two')

      await payload.delete({ collection: 'text-fields', id: doc.id })
    })

    it('should only update submitted locales on a partial locale all update', async () => {
      const doc = await payload.create({
        collection: 'text-fields',
        data: {
          text: 'required',
          // @ts-expect-error locale all
          localizedRequiredText: { en: 'English one', es: 'Spanish one' },
        },
        locale: 'all',
      })

      // @ts-expect-error locale all
      await payload.update({
        id: doc.id,
        collection: 'text-fields',
        data: {
          localizedRequiredText: { en: 'English two' },
        },
        locale: 'all',
      })

      const refetched: any = await payload.findByID({
        id: doc.id,
        collection: 'text-fields',
        locale: 'all',
      })

      expect(refetched.localizedRequiredText.en).toStrictEqual('English two')
      expect(refetched.localizedRequiredText.es).toStrictEqual('Spanish one')

      await payload.delete({ collection: 'text-fields', id: doc.id })
    })

    it('should scope req.locale per locale for a custom validator with locale all', async () => {
      // Same sentinel in both locales; the validator only rejects it for `es`. If `req.locale` leaked as
      // `'all'` (or `'en'`), neither would reject - so a rejection attributed to `(es)` proves the scoping.
      await expect(
        payload.create({
          collection: 'text-fields',
          data: {
            text: 'required',
            // @ts-expect-error locale all
            localizedRequiredText: { en: 'English text', es: 'Spanish text' },
            // @ts-expect-error locale all
            localizedCustomValidate: { en: 'reject-es', es: 'reject-es' },
          },
          locale: 'all',
        }),
      ).rejects.toThrow('Localized Custom Validate (es)')
    })

    it('should pass the locale previousValue to a custom validator on a locale all update', async () => {
      const doc = await payload.create({
        collection: 'text-fields',
        data: {
          text: 'required',
          // @ts-expect-error locale all
          localizedRequiredText: { en: 'English text', es: 'Spanish text' },
          // @ts-expect-error locale all
          localizedCustomValidate: { en: 'prev-en', es: 'prev-es' },
        },
        locale: 'all',
      })

      // The validator asserts the en previousValue is 'prev-en' (the locale's own prior value, not the
      // whole `{ en, es }` object). A wrong previousValue returns an error naming the received value.
      // @ts-expect-error locale all
      const updated: any = await payload.update({
        id: doc.id,
        collection: 'text-fields',
        data: {
          localizedCustomValidate: { en: 'assert-previous', es: 'prev-es' },
        },
        locale: 'all',
      })

      expect(updated.localizedCustomValidate.en).toStrictEqual('assert-previous')
      expect(updated.localizedCustomValidate.es).toStrictEqual('prev-es')

      await payload.delete({ collection: 'text-fields', id: doc.id })
    })

    it('should query hasMany in', async () => {
      const hit = await payload.create({
        collection: 'text-fields',
        data: {
          hasMany: ['one', 'five'],
          text: 'required',
        },
      })

      const miss = await payload.create({
        collection: 'text-fields',
        data: {
          hasMany: ['two'],
          text: 'required',
        },
      })

      const { docs } = await payload.find({
        collection: 'text-fields',
        where: {
          hasMany: {
            in: ['one'],
          },
        },
      })

      const hitResult = docs.find(({ id: findID }) => hit.id === findID)
      const missResult = docs.find(({ id: findID }) => miss.id === findID)

      expect(hitResult).toBeDefined()
      expect(missResult).toBeFalsy()
    })

    it('should query hasMany fields with all operator', async () => {
      // Each hasMany field type stores its values as rows in its own table.
      const cases = [
        {
          all: ['all-a', 'all-b'],
          collection: 'text-fields',
          field: 'hasMany',
          hit: { hasMany: ['all-a', 'all-b', 'all-c'], text: 'required' },
          miss: { hasMany: ['all-a', 'all-c'], text: 'required' },
        },
        {
          // A comma-delimited string, as a query string sends it
          all: 'all-a,all-b',
          collection: 'text-fields',
          field: 'hasMany',
          hit: { hasMany: ['all-a', 'all-b'], text: 'required' },
          miss: { hasMany: ['all-a'], text: 'required' },
        },
        {
          all: [5, 10],
          collection: 'number-fields',
          field: 'hasMany',
          hit: { hasMany: [5, 10, 15] },
          miss: { hasMany: [5, 15] },
        },
        {
          all: ['one', 'two'],
          collection: 'select-fields',
          field: 'selectHasMany',
          hit: { selectHasMany: ['one', 'two', 'three'] },
          miss: { selectHasMany: ['one', 'three'] },
        },
      ] satisfies {
        all: unknown
        collection: 'number-fields' | 'select-fields' | 'text-fields'
        field: string
        hit: Record<string, unknown>
        miss: Record<string, unknown>
      }[]

      for (const { all, collection, field, hit, miss } of cases) {
        const [hitDoc, missDoc] = await Promise.all(
          [hit, miss].map((data) => payload.create({ collection, data })),
        )

        const { docs } = await payload.find({
          collection,
          pagination: false,
          where: { [field]: { all } },
        })

        expect(docs.map(({ id }) => id)).toContain(hitDoc.id)
        expect(docs.map(({ id }) => id)).not.toContain(missDoc.id)

        await payload.delete({ id: hitDoc.id, collection })
        await payload.delete({ id: missDoc.id, collection })
      }
    })

    it('should query with all operator on a field storing a single value', async () => {
      const doc = await payload.create({
        collection: 'text-fields',
        data: { text: 'single value' },
      })

      const findIDs = async (all: string[]) => {
        const { docs } = await payload.find({
          collection: 'text-fields',
          where: { text: { all } },
        })

        return docs.map(({ id }) => id)
      }

      expect(await findIDs(['single value'])).toContain(doc.id)
      expect(await findIDs(['single value', 'another value'])).not.toContain(doc.id)
      // MongoDB's `$all` matches no documents when given an empty list.
      expect(await findIDs([])).toHaveLength(0)

      await payload.delete({ id: doc.id, collection: 'text-fields' })
    })

    it('should query hasMany text inside array rows with all operator', async () => {
      const acrossRows = await payload.create({
        collection: 'text-fields',
        data: {
          array: [{ texts: ['all-row-one'] }, { texts: ['all-row-two'] }],
          text: 'required',
        },
      })

      const miss = await payload.create({
        collection: 'text-fields',
        data: {
          array: [{ texts: ['all-row-one'] }],
          text: 'required',
        },
      })

      const { docs } = await payload.find({
        collection: 'text-fields',
        where: {
          'array.texts': {
            all: ['all-row-one', 'all-row-two'],
          },
        },
      })

      expect(docs.map(({ id }) => id)).toEqual([acrossRows.id])

      await payload.delete({ id: acrossRows.id, collection: 'text-fields' })
      await payload.delete({ id: miss.id, collection: 'text-fields' })
    })

    // MongoDB rejects a value it cannot cast instead.
    drizzleIt('should match no documents with an all value the field cannot hold', async () => {
      // `equals` would compare 'not-a-number' as `NULL`, which matches this document.
      const doc = await payload.create({
        collection: 'number-fields',
        data: {},
      })

      const { totalDocs } = await payload.find({
        collection: 'number-fields',
        where: {
          number: {
            all: ['not-a-number'],
          },
        },
      })

      // A number is not a UUID, which Postgres would reject for a UUID ID column.
      const numberID = await payload.find({
        collection: 'number-fields',
        where: {
          id: {
            all: [2147483647],
          },
        },
      })

      expect(totalDocs).toBe(0)
      expect(numberID.totalDocs).toBe(0)

      await payload.delete({ id: doc.id, collection: 'number-fields' })
    })

    it('should reject an all value that is not a list', async () => {
      await expect(
        payload.find({
          collection: 'text-fields',
          where: {
            hasMany: {
              all: { value: 'apple' },
            },
          },
        }),
        // Every adapter names the path in its error. An adapter without `all` support throws a
        // `TypeError` that doesn't.
      ).rejects.toThrow(/hasMany/)
    })

    // MongoDB's `$all` accepts `null`, so only the SQL adapters reject it.
    drizzleIt('should reject null in an all list', async () => {
      await expect(
        payload.find({
          collection: 'text-fields',
          where: {
            hasMany: {
              all: ['apple', null],
            },
          },
        }),
      ).rejects.toThrow(/hasMany\.all/)
    })

    it('should query multiple hasMany fields', async () => {
      await payload.delete({ collection: 'text-fields', where: {} })
      const hit = await payload.create({
        collection: 'text-fields',
        data: {
          hasMany: ['1', '2', '3'],
          hasManySecond: ['4'],
          text: 'required',
        },
      })

      const miss = await payload.create({
        collection: 'text-fields',
        data: {
          hasMany: ['6'],
          hasManySecond: ['4'],
          text: 'required',
        },
      })

      const { docs } = await payload.find({
        collection: 'text-fields',
        where: {
          hasMany: { equals: '3' },
          hasManySecond: {
            equals: '4',
          },
        },
      })

      const hitResult = docs.find(({ id: findID }) => hit.id === findID)
      const missResult = docs.find(({ id: findID }) => miss.id === findID)

      expect(hitResult).toBeDefined()
      expect(missResult).toBeFalsy()
    })

    it('should query hasMany with contains operator - string value', async () => {
      const hit = await payload.create({
        collection: 'text-fields',
        data: {
          hasMany: ['apple pie', 'banana bread', 'cherry tart'],
          text: 'required',
        },
      })

      const miss = await payload.create({
        collection: 'text-fields',
        data: {
          hasMany: ['orange juice', 'grape soda'],
          text: 'required',
        },
      })

      const { docs } = await payload.find({
        collection: 'text-fields',
        where: {
          hasMany: {
            contains: 'banana',
          },
        },
      })

      const hitResult = docs.find(({ id: findID }) => hit.id === findID)
      const missResult = docs.find(({ id: findID }) => miss.id === findID)

      expect(hitResult).toBeDefined()
      expect(missResult).toBeFalsy()

      await payload.delete({ collection: 'text-fields', id: hit.id })
      await payload.delete({ collection: 'text-fields', id: miss.id })
    })

    it('should query hasMany with contains operator - array value', async () => {
      const hit1 = await payload.create({
        collection: 'text-fields',
        data: {
          hasMany: ['apple pie', 'banana bread'],
          text: 'required',
        },
      })

      const hit2 = await payload.create({
        collection: 'text-fields',
        data: {
          hasMany: ['cherry tart', 'grape soda'],
          text: 'required',
        },
      })

      const miss = await payload.create({
        collection: 'text-fields',
        data: {
          hasMany: ['orange juice', 'lemon water'],
          text: 'required',
        },
      })

      const { docs } = await payload.find({
        collection: 'text-fields',
        where: {
          hasMany: {
            contains: ['banana', 'cherry'],
          },
        },
      })

      const hit1Result = docs.find(({ id: findID }) => hit1.id === findID)
      const hit2Result = docs.find(({ id: findID }) => hit2.id === findID)
      const missResult = docs.find(({ id: findID }) => miss.id === findID)

      expect(hit1Result).toBeDefined()
      expect(hit2Result).toBeDefined()
      expect(missResult).toBeFalsy()

      await payload.delete({ collection: 'text-fields', id: hit1.id })
      await payload.delete({ collection: 'text-fields', id: hit2.id })
      await payload.delete({ collection: 'text-fields', id: miss.id })
    })

    it('should query like on value', async () => {
      const miss = await payload.create({
        collection: 'text-fields',
        data: {
          text: 'dog',
        },
      })

      const hit = await payload.create({
        collection: 'text-fields',
        data: {
          text: 'cat',
        },
      })

      const { docs } = await payload.find({
        collection: 'text-fields',
        where: {
          text: {
            like: 'cat',
          },
        },
      })

      const hitResult = docs.find(({ id: findID }) => hit.id === findID)
      const missResult = docs.find(({ id: findID }) => miss.id === findID)

      expect(hitResult).toBeDefined()
      expect(missResult).toBeFalsy()
    })

    it('should query not_like on value', async () => {
      const hit = await payload.create({
        collection: 'text-fields',
        data: {
          text: 'dog-unique-test',
        },
      })

      const miss = await payload.create({
        collection: 'text-fields',
        data: {
          text: 'cat-unique-test',
        },
      })

      const { docs } = await payload.find({
        collection: 'text-fields',
        // `not_like` matches almost every document this suite leaves behind, so `hit` can be
        // past the first page.
        pagination: false,
        where: {
          text: {
            not_like: 'cat-unique-test',
          },
        },
      })

      const hitResult = docs.find(({ id: findID }) => hit.id === findID)
      const missResult = docs.find(({ id: findID }) => miss.id === findID)

      expect(hitResult).toBeDefined()
      expect(missResult).toBeFalsy()
    })

    it('should query hasMany within an array', async () => {
      const docFirst = await payload.create({
        collection: 'text-fields',
        data: {
          text: 'required',
          array: [
            {
              texts: ['text_1', 'text_2'],
            },
          ],
        },
      })

      const docSecond = await payload.create({
        collection: 'text-fields',
        data: {
          text: 'required',
          array: [
            {
              texts: ['text_other', 'text_2'],
            },
          ],
        },
      })

      const resEqualsFull = await payload.find({
        collection: 'text-fields',
        where: {
          'array.texts': {
            equals: 'text_2',
          },
        },
        sort: '-createdAt',
      })

      expect(resEqualsFull.docs.find((res) => res.id === docFirst.id)).toBeDefined()
      expect(resEqualsFull.docs.find((res) => res.id === docSecond.id)).toBeDefined()

      expect(resEqualsFull.totalDocs).toBe(2)

      const resEqualsFirst = await payload.find({
        collection: 'text-fields',
        where: {
          'array.texts': {
            equals: 'text_1',
          },
        },
        sort: '-createdAt',
      })

      expect(resEqualsFirst.docs.find((res) => res.id === docFirst.id)).toBeDefined()
      expect(resEqualsFirst.docs.find((res) => res.id === docSecond.id)).toBeUndefined()

      expect(resEqualsFirst.totalDocs).toBe(1)

      const resContainsSecond = await payload.find({
        collection: 'text-fields',
        where: {
          'array.texts': {
            contains: 'text_other',
          },
        },
        sort: '-createdAt',
      })

      expect(resContainsSecond.docs.find((res) => res.id === docFirst.id)).toBeUndefined()
      expect(resContainsSecond.docs.find((res) => res.id === docSecond.id)).toBeDefined()

      expect(resContainsSecond.totalDocs).toBe(1)

      const resInSecond = await payload.find({
        collection: 'text-fields',
        where: {
          'array.texts': {
            in: ['text_other'],
          },
        },
        sort: '-createdAt',
      })

      expect(resInSecond.docs.find((res) => res.id === docFirst.id)).toBeUndefined()
      expect(resInSecond.docs.find((res) => res.id === docSecond.id)).toBeDefined()

      expect(resInSecond.totalDocs).toBe(1)
    })

    it('should query hasMany within blocks', async () => {
      const docFirst = await payload.create({
        collection: 'text-fields',
        data: {
          text: 'required',
          blocks: [
            {
              blockType: 'blockWithText',
              texts: ['text_1', 'text_2'],
            },
          ],
        },
      })

      const docSecond = await payload.create({
        collection: 'text-fields',
        data: {
          text: 'required',
          blocks: [
            {
              blockType: 'blockWithText',
              texts: ['text_other', 'text_2'],
            },
          ],
        },
      })

      const resEqualsFull = await payload.find({
        collection: 'text-fields',
        where: {
          'blocks.texts': {
            equals: 'text_2',
          },
        },
        sort: '-createdAt',
      })

      expect(resEqualsFull.docs.find((res) => res.id === docFirst.id)).toBeDefined()
      expect(resEqualsFull.docs.find((res) => res.id === docSecond.id)).toBeDefined()

      expect(resEqualsFull.totalDocs).toBe(2)

      const resEqualsFirst = await payload.find({
        collection: 'text-fields',
        where: {
          'blocks.texts': {
            equals: 'text_1',
          },
        },
        sort: '-createdAt',
      })

      expect(resEqualsFirst.docs.find((res) => res.id === docFirst.id)).toBeDefined()
      expect(resEqualsFirst.docs.find((res) => res.id === docSecond.id)).toBeUndefined()

      expect(resEqualsFirst.totalDocs).toBe(1)

      const resContainsSecond = await payload.find({
        collection: 'text-fields',
        where: {
          'blocks.texts': {
            contains: 'text_other',
          },
        },
        sort: '-createdAt',
      })

      expect(resContainsSecond.docs.find((res) => res.id === docFirst.id)).toBeUndefined()
      expect(resContainsSecond.docs.find((res) => res.id === docSecond.id)).toBeDefined()

      expect(resContainsSecond.totalDocs).toBe(1)

      const resInSecond = await payload.find({
        collection: 'text-fields',
        where: {
          'blocks.texts': {
            in: ['text_other'],
          },
        },
        sort: '-createdAt',
      })

      expect(resInSecond.docs.find((res) => res.id === docFirst.id)).toBeUndefined()
      expect(resInSecond.docs.find((res) => res.id === docSecond.id)).toBeDefined()

      expect(resInSecond.totalDocs).toBe(1)
    })

    it('should delete rows when updating hasMany with empty array', async () => {
      const { id: createdDocId } = await payload.create({
        collection: textFieldsSlug,
        data: {
          text: 'hasMany deletion test',
          hasMany: ['one', 'two', 'three'],
        },
      })

      await payload.update({
        collection: textFieldsSlug,
        id: createdDocId,
        data: {
          hasMany: [],
        },
      })

      const resultingDoc = await payload.findByID({
        collection: textFieldsSlug,
        id: createdDocId,
      })

      expect(resultingDoc.hasMany).toHaveLength(0)
    })
  })

  describe('relationship', () => {
    let textDoc
    let otherTextDoc
    let selfReferencing
    let parent
    let child
    let grandChild
    let relationshipInArray
    const textDocText = 'text document'
    const otherTextDocText = 'alt text'
    const relationshipText = 'relationship text'

    beforeEach(async () => {
      textDoc = await payload.create({
        collection: 'text-fields',
        data: {
          text: textDocText,
        },
      })
      otherTextDoc = await payload.create({
        collection: 'text-fields',
        data: {
          text: otherTextDocText,
        },
      })
      const relationship = { relationTo: 'text-fields', value: textDoc.id }
      parent = await payload.create({
        collection: relationshipFieldsSlug,
        data: {
          relationship,
          text: relationshipText,
        },
      })

      child = await payload.create({
        collection: relationshipFieldsSlug,
        data: {
          relationToSelf: parent.id,
          relationship,
          text: relationshipText,
        },
      })

      grandChild = await payload.create({
        collection: relationshipFieldsSlug,
        data: {
          relationToSelf: child.id,
          relationship,
          text: relationshipText,
        },
      })

      selfReferencing = await payload.create({
        collection: relationshipFieldsSlug,
        data: {
          relationship,
          text: relationshipText,
        },
      })

      relationshipInArray = await payload.create({
        collection: relationshipFieldsSlug,
        data: {
          array: [
            {
              relationship: otherTextDoc.id,
            },
          ],
          relationship,
        },
      })
    })

    it('should query parent self-reference', async () => {
      const childResult = await payload.find({
        collection: relationshipFieldsSlug,
        where: {
          relationToSelf: { equals: parent.id },
        },
      })

      const grandChildResult = await payload.find({
        collection: relationshipFieldsSlug,
        where: {
          relationToSelf: { equals: child.id },
        },
      })

      const anyChildren = await payload.find({
        collection: relationshipFieldsSlug,
      })
      const allChildren = await payload.find({
        collection: relationshipFieldsSlug,
        where: {
          'relationToSelf.text': { equals: relationshipText },
        },
      })

      expect(childResult.docs[0].id).toStrictEqual(child.id)
      expect(grandChildResult.docs[0].id).toStrictEqual(grandChild.id)
      expect(allChildren.docs).toHaveLength(2)
    })

    it('should query relationship inside array', async () => {
      const result = await payload.find({
        collection: relationshipFieldsSlug,
        where: {
          and: [
            {
              'array.relationship.text': { equals: otherTextDocText },
            },
            {
              id: { equals: relationshipInArray.id },
            },
          ],
        },
      })

      expect(result.docs).toHaveLength(1)
      expect(result.docs[0]).toMatchObject(relationshipInArray)
    })

    it('should query text in row after relationship', async () => {
      const row = await payload.create({
        collection: 'row-fields',
        data: { title: 'some-title', id: 'custom-row-id' },
      })
      const textDoc = await payload.create({
        collection: 'text-fields',
        data: { text: 'asd' },
      })

      const rel = await payload.create({
        collection: 'relationship-fields',
        data: {
          relationship: { relationTo: 'text-fields', value: textDoc },
          relationToRow: row.id,
          relationToRowMany: [row.id],
        },
      })

      const result = await payload.find({
        collection: 'relationship-fields',
        where: {
          'relationToRow.title': { equals: 'some-title' },
          'relationToRowMany.title': { equals: 'some-title' },
        },
      })

      expect(result.docs[0].id).toBe(rel.id)
      expect(result.totalDocs).toBe(1)
    })
  })

  describe('rows', () => {
    it('should show proper validation error message on text field within row field', async () => {
      await expect(async () =>
        payload.create({
          collection: 'row-fields',
          data: {
            id: 'some-id',
            title: '',
          },
        }),
      ).rejects.toThrow('The following field is invalid: Title within a row')
    })
  })

  describe('timestamps', () => {
    const tenMinutesAgo = new Date(Date.now() - 1000 * 60 * 10)
    const tenMinutesLater = new Date(Date.now() + 1000 * 60 * 10)
    let doc
    beforeEach(async () => {
      doc = await payload.create({
        collection: 'date-fields',
        data: dateDoc,
      })
    })

    it('should query updatedAt', async () => {
      const { docs } = await payload.find({
        collection: 'date-fields',
        depth: 0,
        where: {
          updatedAt: {
            greater_than_equal: tenMinutesAgo,
          },
        },
      })

      expect(docs.map(({ id }) => id)).toContain(doc.id)
    })

    it('should query createdAt (greater_than_equal with results)', async () => {
      const result = await payload.find({
        collection: 'date-fields',
        depth: 0,
        where: {
          createdAt: {
            greater_than_equal: tenMinutesAgo,
          },
        },
      })

      expect(result.docs[0].id).toEqual(doc.id)
    })

    it('should query createdAt (greater_than_equal with no results)', async () => {
      const result = await payload.find({
        collection: 'date-fields',
        depth: 0,
        where: {
          createdAt: {
            greater_than_equal: tenMinutesLater,
          },
        },
      })

      expect(result.totalDocs).toBe(0)
    })

    it('should query createdAt (less_than with results)', async () => {
      const result = await payload.find({
        collection: 'date-fields',
        depth: 0,
        where: {
          createdAt: {
            less_than: tenMinutesLater,
          },
        },
      })

      expect(result.docs[0].id).toEqual(doc.id)
    })

    it('should query createdAt (less_than with no results)', async () => {
      const result = await payload.find({
        collection: 'date-fields',
        depth: 0,
        where: {
          createdAt: {
            less_than: tenMinutesAgo,
          },
        },
      })

      expect(result.totalDocs).toBe(0)
    })

    it('should query createdAt (in with results)', async () => {
      const result = await payload.find({
        collection: 'date-fields',
        depth: 0,
        where: {
          createdAt: {
            in: [new Date(doc.createdAt)],
          },
        },
      })

      expect(result.docs[0].id).toBe(doc.id)
    })

    it('should query createdAt (in without results)', async () => {
      const result = await payload.find({
        collection: 'date-fields',
        depth: 0,
        where: {
          createdAt: {
            in: [tenMinutesAgo],
          },
        },
      })

      expect(result.totalDocs).toBe(0)
    })

    // Function to generate random date between start and end dates
    function getRandomDate(start: Date, end: Date): string {
      const date = new Date(start.getTime() + Math.random() * (end.getTime() - start.getTime()))
      return date.toISOString()
    }

    // Generate sample data
    const dataSample = Array.from({ length: 100 }, (_, index) => {
      const startDate = new Date('2024-01-01')
      const endDate = new Date('2025-12-31')

      return {
        array: Array.from({ length: 5 }, (_, listIndex) => {
          return {
            date: getRandomDate(startDate, endDate),
          }
        }),
        ...dateDoc,
      }
    })

    it('should query a date field inside an array field', async () => {
      await payload.delete({ collection: 'date-fields', where: {} })
      for (const doc of dataSample) {
        await payload.create({
          collection: 'date-fields',
          data: doc,
        })
      }

      const res = await payload.find({
        collection: 'date-fields',
        where: { 'array.date': { greater_than: new Date('2025-06-01').toISOString() } },
      })

      const filter = (doc: any) =>
        doc.array.some((item) => new Date(item.date).getTime() > new Date('2025-06-01').getTime())

      expect(res.docs.every(filter)).toBe(true)
      expect(dataSample.filter(filter)).toHaveLength(res.totalDocs)
      if (res.totalDocs > 10) {
        // This is where postgres might fail! selectDistinct actually removed some rows here, because it distincts by:
        // not only ID, but also created_at, updated_at, items_date
        // eslint-disable-next-line vitest/no-conditional-expect
        expect(res.docs).toHaveLength(10)
      } else {
        // eslint-disable-next-line vitest/no-conditional-expect
        expect(res.docs.length).toBeLessThanOrEqual(res.totalDocs)
      }
    })
  })

  describe('select', () => {
    let doc
    beforeEach(async () => {
      const { id } = await payload.create({
        collection: 'select-fields',
        data: {
          selectHasManyLocalized: ['one', 'two'],
        },
        locale: 'en',
      })
      doc = await payload.findByID({
        id,
        collection: 'select-fields',
        locale: 'all',
      })
    })

    it('creates with hasMany localized', () => {
      expect(doc.selectHasManyLocalized.en).toEqual(['one', 'two'])
    })

    it('retains hasMany updates', async () => {
      const { id } = await payload.create({
        collection: 'select-fields',
        data: {
          selectHasMany: ['one', 'two'],
        },
      })

      const updatedDoc = await payload.update({
        id,
        collection: 'select-fields',
        data: {
          select: 'one',
        },
      })

      expect(Array.isArray(updatedDoc.selectHasMany)).toBe(true)
      expect(updatedDoc.selectHasMany).toEqual(['one', 'two'])
    })

    it('should clear select hasMany field', async () => {
      const { id } = await payload.create({
        collection: 'select-fields',
        data: {
          selectHasMany: ['one', 'two'],
        },
      })

      const updatedDoc = await payload.update({
        id,
        collection: 'select-fields',
        data: {
          selectHasMany: [],
        },
      })

      expect(updatedDoc.selectHasMany).toHaveLength(0)
    })

    it('should query hasMany in', async () => {
      const hit = await payload.create({
        collection: 'select-fields',
        data: {
          selectHasMany: ['one', 'four'],
        },
      })

      const miss = await payload.create({
        collection: 'select-fields',
        data: {
          selectHasMany: ['three'],
        },
      })

      const { docs } = await payload.find({
        collection: 'select-fields',
        where: {
          selectHasMany: {
            in: ['one'],
          },
        },
      })

      const hitResult = docs.find(({ id: findID }) => hit.id === findID)
      const missResult = docs.find(({ id: findID }) => miss.id === findID)

      expect(hitResult).toBeDefined()
      expect(missResult).toBeFalsy()
    })

    it('should combine the all operator with another condition on the same field', async () => {
      const values: ('one' | 'three' | 'two')[][] = [
        ['one', 'two', 'three'],
        ['one', 'two'],
        ['one', 'three'],
      ]
      const [hit, missingThird, missingSecond] = await Promise.all(
        values.map((selectHasMany) =>
          payload.create({
            collection: 'select-fields',
            data: { selectHasMany },
          }),
        ),
      )

      const { docs } = await payload.find({
        collection: 'select-fields',
        pagination: false,
        where: {
          and: [{ selectHasMany: { all: ['one', 'two'] } }, { selectHasMany: { equals: 'three' } }],
        },
      })
      const ids = docs.map(({ id }) => id)

      expect(ids).toContain(hit.id)
      expect(ids).not.toContain(missingThird.id)
      expect(ids).not.toContain(missingSecond.id)

      for (const { id } of [hit, missingThird, missingSecond]) {
        await payload.delete({ id, collection: 'select-fields' })
      }
    })

    it('should CRUD within array hasMany', async () => {
      const doc = await payload.create({
        collection: 'select-fields',
        data: { array: [{ selectHasMany: ['one', 'two'] }] },
      })

      expect(doc.array[0].selectHasMany).toStrictEqual(['one', 'two'])

      const upd = await payload.update({
        collection: 'select-fields',
        id: doc.id,
        data: {
          array: [
            {
              id: doc.array[0].id,
              selectHasMany: ['six'],
            },
          ],
        },
      })

      expect(upd.array[0].selectHasMany).toStrictEqual(['six'])
    })

    it('should CRUD within array + group hasMany', async () => {
      const doc = await payload.create({
        collection: 'select-fields',
        data: { array: [{ group: { selectHasMany: ['one', 'two'] } }] },
      })

      expect(doc.array[0].group.selectHasMany).toStrictEqual(['one', 'two'])

      const upd = await payload.update({
        collection: 'select-fields',
        id: doc.id,
        data: {
          array: [
            {
              id: doc.array[0].id,
              group: { selectHasMany: ['six'] },
            },
          ],
        },
      })

      expect(upd.array[0].group.selectHasMany).toStrictEqual(['six'])
    })

    it('should work with versions', async () => {
      const base = await payload.create({
        collection: 'select-versions-fields',
        data: { hasMany: ['a', 'b'] },
      })

      expect(base.hasMany).toStrictEqual(['a', 'b'])

      const array = await payload.create({
        collection: 'select-versions-fields',
        data: { array: [{ hasManyArr: ['a', 'b'] }] },
        draft: true,
      })

      expect(array.array[0]?.hasManyArr).toStrictEqual(['a', 'b'])

      const block = await payload.create({
        collection: 'select-versions-fields',
        data: { blocks: [{ blockType: 'block', hasManyBlocks: ['a', 'b'] }] },
      })

      expect(block.blocks[0]?.hasManyBlocks).toStrictEqual(['a', 'b'])
    })

    it('should work with autosave', async () => {
      let data = await payload.create({
        collection: 'select-versions-fields',
        data: { hasMany: ['a', 'b', 'c'] },
      })
      expect(data.hasMany).toStrictEqual(['a', 'b', 'c'])

      data = await payload.update({
        id: data.id,
        collection: 'select-versions-fields',
        data: { hasMany: ['a'] },
        draft: true,
      })
      expect(data.hasMany).toStrictEqual(['a'])

      data = await payload.update({
        id: data.id,
        collection: 'select-versions-fields',
        data: { hasMany: ['a', 'b', 'c', 'd'] },
        draft: true,
        autosave: true,
      })
      expect(data.hasMany).toStrictEqual(['a', 'b', 'c', 'd'])

      data = await payload.update({
        id: data.id,
        collection: 'select-versions-fields',
        data: { hasMany: ['a'] },
        draft: true,
        autosave: true,
      })
      expect(data.hasMany).toStrictEqual(['a'])
    })

    it('should prevent against saving a value excluded by `filterOptions`', async () => {
      try {
        const result = await payload.create({
          collection: 'select-fields',
          data: {
            disallowOption1: true,
            selectWithFilteredOptions: 'one',
          },
        })

        expect(result).toBeFalsy()
      } catch (error) {
        // eslint-disable-next-line vitest/no-conditional-expect
        expect((error as Error).message).toBe(
          'The following field is invalid: Select with filtered options',
        )
      }

      const result = await payload.create({
        collection: 'select-fields',
        data: {
          disallowOption1: true,
          selectWithFilteredOptions: 'two',
        },
      })

      expect(result).toBeTruthy()
    })

    it('should throw field error when duplicate values in hasMany select field', async () => {
      let error: undefined | ValidationError

      try {
        await payload.create({
          collection: 'select-fields',
          data: {
            selectHasMany: ['one', 'two', 'one', 'two', 'one'],
          },
        })
      } catch (e) {
        error = e as ValidationError
      }

      expect(error.data.errors[0].message).toBe(
        'This field has the following invalid selections: "one", "one", "one", "two", "two"',
      )
    })
  })

  describe('number', () => {
    let doc
    beforeEach(async () => {
      doc = await payload.create({
        collection: 'number-fields',
        data: numberDoc,
      })
    })

    it('creates with default values', () => {
      expect(doc.number).toEqual(numberDoc.number)
      expect(doc.min).toEqual(numberDoc.min)
      expect(doc.max).toEqual(numberDoc.max)
      expect(doc.positiveNumber).toEqual(numberDoc.positiveNumber)
      expect(doc.negativeNumber).toEqual(numberDoc.negativeNumber)
      expect(doc.decimalMin).toEqual(numberDoc.decimalMin)
      expect(doc.decimalMax).toEqual(numberDoc.decimalMax)
      expect(doc.defaultNumber).toEqual(defaultNumber)
    })

    it('should not create number below minimum', async () => {
      await expect(async () =>
        payload.create({
          collection: 'number-fields',
          data: {
            min: 5,
          },
        }),
      ).rejects.toThrow('The following field is invalid: Min')
    })
    it('should not create number above max', async () => {
      await expect(async () =>
        payload.create({
          collection: 'number-fields',
          data: {
            max: 15,
          },
        }),
      ).rejects.toThrow('The following field is invalid: Max')
    })

    it('should not create number below 0', async () => {
      await expect(async () =>
        payload.create({
          collection: 'number-fields',
          data: {
            positiveNumber: -5,
          },
        }),
      ).rejects.toThrow('The following field is invalid: Positive Number')
    })

    it('should not create number above 0', async () => {
      await expect(async () =>
        payload.create({
          collection: 'number-fields',
          data: {
            negativeNumber: 5,
          },
        }),
      ).rejects.toThrow('The following field is invalid: Negative Number')
    })
    it('should not create a decimal number below min', async () => {
      await expect(async () =>
        payload.create({
          collection: 'number-fields',
          data: {
            decimalMin: -0.25,
          },
        }),
      ).rejects.toThrow('The following field is invalid: Decimal Min')
    })

    it('should not create a decimal number above max', async () => {
      await expect(async () =>
        payload.create({
          collection: 'number-fields',
          data: {
            decimalMax: 1.5,
          },
        }),
      ).rejects.toThrow('The following field is invalid: Decimal Max')
    })
    it('should localize an array of numbers using hasMany', async () => {
      const localizedHasMany = [5, 10]
      const { id } = await payload.create({
        collection: 'number-fields',
        data: {
          localizedHasMany,
        },
        locale: 'en',
      })
      const localizedDoc = await payload.findByID({
        id,
        collection: 'number-fields',
        locale: 'all',
      })

      // @ts-expect-error
      expect(localizedDoc.localizedHasMany.en).toEqual(localizedHasMany)
    })

    it('should query hasMany in', async () => {
      const hit = await payload.create({
        collection: 'number-fields',
        data: {
          hasMany: [5, 10],
        },
      })

      const miss = await payload.create({
        collection: 'number-fields',
        data: {
          hasMany: [13],
        },
      })

      const { docs } = await payload.find({
        collection: 'number-fields',
        where: {
          hasMany: {
            in: [5],
          },
        },
      })

      const hitResult = docs.find(({ id: findID }) => hit.id === findID)
      const missResult = docs.find(({ id: findID }) => miss.id === findID)

      expect(hitResult).toBeDefined()
      expect(missResult).toBeFalsy()
    })

    it('should properly query numbers with exists operator', async () => {
      const docWithNull = await payload.create({
        collection: 'number-fields',
        data: {
          number: null,
        },
      })

      const numbersExist = await payload.find({
        collection: 'number-fields',
        where: {
          number: {
            exists: true,
          },
        },
      })

      // Verify that documents with number field are found (at least the seeded ones)
      expect(numbersExist.totalDocs).toBeGreaterThanOrEqual(4)

      const numbersNotExists = await payload.find({
        collection: 'number-fields',
        where: {
          number: {
            exists: false,
          },
        },
      })

      // Verify we find at least the document we just created with null
      expect(numbersNotExists.docs).toHaveLength(numbersNotExists.totalDocs)
      expect(numbersNotExists.docs.find((doc) => doc.id === docWithNull.id)).toBeDefined()
    })

    it('should delete rows when updating hasMany with empty array', async () => {
      const { id: createdDocId } = await payload.create({
        collection: numberFieldsSlug,
        data: {
          localizedHasMany: [1, 2, 3],
        },
      })

      await payload.update({
        collection: numberFieldsSlug,
        id: createdDocId,
        data: {
          localizedHasMany: [],
        },
      })

      const resultingDoc = await payload.findByID({
        collection: numberFieldsSlug,
        id: createdDocId,
      })

      expect(resultingDoc.localizedHasMany).toHaveLength(0)
    })
  })

  it('should query hasMany within an array', async () => {
    const docFirst = await payload.create({
      collection: 'number-fields',
      data: {
        array: [
          {
            numbers: [10, 30],
          },
        ],
      },
    })

    const docSecond = await payload.create({
      collection: 'number-fields',
      data: {
        array: [
          {
            numbers: [10, 40],
          },
        ],
      },
    })

    const resEqualsFull = await payload.find({
      collection: 'number-fields',
      where: {
        'array.numbers': {
          equals: 10,
        },
      },
    })

    expect(resEqualsFull.docs.find((res) => res.id === docFirst.id)).toBeDefined()
    expect(resEqualsFull.docs.find((res) => res.id === docSecond.id)).toBeDefined()

    expect(resEqualsFull.totalDocs).toBe(2)

    const resEqualsFirst = await payload.find({
      collection: 'number-fields',
      where: {
        'array.numbers': {
          equals: 30,
        },
      },
    })

    expect(resEqualsFirst.docs.find((res) => res.id === docFirst.id)).toBeDefined()
    expect(resEqualsFirst.docs.find((res) => res.id === docSecond.id)).toBeUndefined()

    expect(resEqualsFirst.totalDocs).toBe(1)

    const resInSecond = await payload.find({
      collection: 'number-fields',
      where: {
        'array.numbers': {
          in: [40],
        },
      },
    })

    expect(resInSecond.docs.find((res) => res.id === docFirst.id)).toBeUndefined()
    expect(resInSecond.docs.find((res) => res.id === docSecond.id)).toBeDefined()

    expect(resInSecond.totalDocs).toBe(1)
  })

  it('should query hasMany within blocks', async () => {
    const docFirst = await payload.create({
      collection: 'number-fields',
      data: {
        blocks: [
          {
            blockType: 'blockWithNumber',
            numbers: [10, 30],
          },
        ],
      },
    })

    const docSecond = await payload.create({
      collection: 'number-fields',
      data: {
        blocks: [
          {
            blockType: 'blockWithNumber',
            numbers: [10, 40],
          },
        ],
      },
    })

    const resEqualsFull = await payload.find({
      collection: 'number-fields',
      where: {
        'blocks.numbers': {
          equals: 10,
        },
      },
    })

    expect(resEqualsFull.docs.find((res) => res.id === docFirst.id)).toBeDefined()
    expect(resEqualsFull.docs.find((res) => res.id === docSecond.id)).toBeDefined()

    expect(resEqualsFull.totalDocs).toBe(2)

    const resEqualsFirst = await payload.find({
      collection: 'number-fields',
      where: {
        'blocks.numbers': {
          equals: 30,
        },
      },
    })

    expect(resEqualsFirst.docs.find((res) => res.id === docFirst.id)).toBeDefined()
    expect(resEqualsFirst.docs.find((res) => res.id === docSecond.id)).toBeUndefined()

    expect(resEqualsFirst.totalDocs).toBe(1)

    const resInSecond = await payload.find({
      collection: 'number-fields',
      where: {
        'blocks.numbers': {
          in: [40],
        },
      },
    })

    expect(resInSecond.docs.find((res) => res.id === docFirst.id)).toBeUndefined()
    expect(resInSecond.docs.find((res) => res.id === docSecond.id)).toBeDefined()

    expect(resInSecond.totalDocs).toBe(1)
  })

  if (isMongoose(payload)) {
    describe('indexes', () => {
      let indexes
      const definitions: Record<string, IndexDirection> = {}
      const options: Record<string, IndexOptions> = {}

      beforeAll(() => {
        indexes = (payload.db as MongooseAdapter).collections[
          'indexed-fields'
        ].schema.indexes() as [Record<string, IndexDirection>, IndexOptions]

        indexes.forEach((index) => {
          const field = Object.keys(index[0])[0]
          definitions[field] = index[0][field]

          options[field] = index[1]
        })
      })

      it('should have indexes', () => {
        expect(definitions.text).toEqual(1)
      })

      it('should have unique sparse indexes when field is not required', () => {
        expect(definitions.uniqueText).toEqual(1)
        expect(options.uniqueText).toMatchObject({ sparse: true, unique: true })
      })

      it('should have unique indexes that are not sparse when field is required', () => {
        expect(definitions.uniqueRequiredText).toEqual(1)
        expect(options.uniqueText).toMatchObject({ unique: true })
      })

      it('should have 2dsphere indexes on point fields', () => {
        expect(definitions.point).toEqual('2dsphere')
      })

      it('should have 2dsphere indexes on point fields in groups', () => {
        expect(definitions['group.point']).toEqual('2dsphere')
      })

      it('should have a sparse index on a unique localized field in a group', () => {
        expect(definitions['group.localizedUnique.en']).toEqual(1)
        expect(options['group.localizedUnique.en']).toMatchObject({ sparse: true, unique: true })
        expect(definitions['group.localizedUnique.es']).toEqual(1)
        expect(options['group.localizedUnique.es']).toMatchObject({ sparse: true, unique: true })
      })

      it('should have unique indexes in a collapsible', () => {
        expect(definitions['collapsibleLocalizedUnique.en']).toEqual(1)
        expect(options['collapsibleLocalizedUnique.en']).toMatchObject({
          sparse: true,
          unique: true,
        })
        expect(definitions.collapsibleTextUnique).toEqual(1)
        expect(options.collapsibleTextUnique).toMatchObject({ unique: true })
      })
    })

    describe('version indexes', () => {
      let indexes
      const definitions: Record<string, IndexDirection> = {}
      const options: Record<string, IndexOptions> = {}

      beforeEach(() => {
        indexes = (payload.db as MongooseAdapter).versions['indexed-fields'].schema.indexes() as [
          Record<string, IndexDirection>,
          IndexOptions,
        ]
        indexes.forEach((index) => {
          const field = Object.keys(index[0])[0]
          definitions[field] = index[0][field]

          options[field] = index[1]
        })
      })

      it('should have versions indexes', () => {
        expect(definitions['version.text']).toEqual(1)
      })
    })
  }

  describe('point', () => {
    let doc
    const point = [7, -7]
    const localized = [5, -2]
    const group = { point: [1, 9] }

    beforeEach(async () => {
      const findDoc = await payload.find({
        collection: 'point-fields',
        pagination: false,
      })
      ;[doc] = findDoc.docs
    })

    it('should read', async () => {
      if (payload.db.name === 'sqlite') {
        return
      }
      const find = await payload.find({
        collection: 'point-fields',
        pagination: false,
      })

      ;[doc] = find.docs

      expect(doc.point).toEqual(pointDoc.point)
      expect(doc.localized).toEqual(pointDoc.localized)
      expect(doc.group).toMatchObject(pointDoc.group)
    })

    it('should create', async () => {
      if (payload.db.name === 'sqlite') {
        return
      }
      doc = await payload.create({
        collection: 'point-fields',
        data: {
          group,
          localized,
          point,
        },
      })

      expect(doc.point).toEqual(point)
      expect(doc.localized).toEqual(localized)
      expect(doc.group).toMatchObject(group)
    })

    it('should not create duplicate point when unique', async () => {
      if (payload.db.name === 'sqlite') {
        return
      }
      // Use unique values for this test to avoid collisions with other tests
      const uniqueLocalized = [99.123, -88.456]
      const uniquePoint = [77.111, -66.222]
      const uniqueGroup = { point: [55.333, 44.444] }

      // first create the point field
      doc = await payload.create({
        collection: 'point-fields',
        data: {
          group: uniqueGroup,
          localized: uniqueLocalized,
          point: uniquePoint,
        },
      })

      // Now make sure we can't create a duplicate (since 'localized' is a unique field)
      await expect(() =>
        payload.create({
          collection: 'point-fields',
          data: {
            group: uniqueGroup,
            localized: uniqueLocalized,
            point: uniquePoint,
          },
        }),
      ).rejects.toThrow(Error)

      await expect(async () =>
        payload.create({
          collection: 'number-fields',
          data: {
            min: 5,
          },
        }),
      ).rejects.toThrow('The following field is invalid: Min')

      expect(doc.point).toEqual(uniquePoint)
      expect(doc.localized).toEqual(uniqueLocalized)
      expect(doc.group).toMatchObject(uniqueGroup)
    })

    it('should throw validation error when "required" field is set to null', async () => {
      if (payload.db.name === 'sqlite') {
        return
      }
      // Use unique values to avoid collisions
      const uniqueLocalized = [88.111, -77.222]
      const uniquePoint = [66.333, -55.444]

      // first create the point field
      doc = await payload.create({
        collection: 'point-fields',
        data: {
          localized: uniqueLocalized,
          point: uniquePoint,
        },
      })

      // try to update the required field to null
      await expect(() =>
        payload.update({
          collection: 'point-fields',
          data: {
            point: null,
          },
          id: doc.id,
        }),
      ).rejects.toThrow('The following field is invalid: Location')
    })

    it('should not throw validation error when non-"required" field is set to null', async () => {
      if (payload.db.name === 'sqlite') {
        return
      }
      // Use unique values to avoid collisions
      const uniqueLocalized = [44.555, -33.666]
      const uniquePoint = [22.777, -11.888]

      // first create the point field
      doc = await payload.create({
        collection: 'point-fields',
        data: {
          localized: uniqueLocalized,
          point: uniquePoint,
        },
      })

      expect(doc.localized).toEqual(uniqueLocalized)

      // try to update the non-required field to null
      const updatedDoc = await payload.update({
        collection: 'point-fields',
        data: {
          localized: null,
        },
        id: doc.id,
      })

      expect(updatedDoc.localized).toEqual(undefined)
    })

    it('should not error with camel case name point field', async () => {
      if (payload.db.name === 'sqlite') {
        return
      }

      const res = await payload.create({
        collection: 'point-fields',
        data: { point, camelCasePoint: [7, -7] },
      })
      expect(res.camelCasePoint).toEqual([7, -7])
    })
  })

  describe('checkbox', () => {
    beforeEach(async () => {
      await payload.delete({
        collection: checkboxFieldsSlug,
        where: {
          id: {
            exists: true,
          },
        },
      })
    })

    it('should query checkbox fields with exists operator', async () => {
      const existsTrueDoc = await payload.create({
        collection: checkboxFieldsSlug,
        data: {
          checkbox: true,
          checkboxNotRequired: false,
        },
      })

      const existsFalseDoc = await payload.create({
        collection: checkboxFieldsSlug,
        data: {
          checkbox: true,
        },
      })

      const existsFalse = await payload.find({
        collection: checkboxFieldsSlug,
        where: {
          checkboxNotRequired: {
            exists: false,
          },
        },
      })
      expect(existsFalse.totalDocs).toBe(1)
      expect(existsFalse.docs[0]?.id).toEqual(existsFalseDoc.id)

      const existsTrue = await payload.find({
        collection: checkboxFieldsSlug,
        where: {
          checkboxNotRequired: {
            exists: true,
          },
        },
      })
      expect(existsTrue.totalDocs).toBe(1)
      expect(existsTrue.docs[0]?.id).toEqual(existsTrueDoc.id)
    })
  })

  describe('unique indexes', () => {
    beforeEach(async () => {
      // Clean up indexed-fields to avoid unique constraint violations
      // This ensures each test starts with a clean slate
      await payload.delete({
        collection: 'indexed-fields',
        where: {
          id: {
            exists: true,
          },
        },
      })
    })

    it('should throw validation error saving on unique fields', async () => {
      const timestamp = Date.now() + Math.random()
      const data = {
        text: 'a-' + timestamp,
        uniqueText: 'a-' + timestamp,
      }
      await payload.create({
        collection: 'indexed-fields',
        data,
      })
      expect(async () => {
        const result = await payload.create({
          collection: 'indexed-fields',
          data,
        })
        return result.error
      }).toBeDefined()
    })

    it('should throw validation error saving on unique relationship fields hasMany: false non polymorphic', async () => {
      const textDoc = await payload.create({
        collection: 'text-fields',
        data: { text: 'unique-test-hasMany-false-' + Date.now() },
      })

      const firstDoc = await payload
        .create({
          collection: 'indexed-fields',
          data: {
            localizedUniqueRequiredText: 'unique-1-' + Date.now(),
            text: 'unique-2-' + Date.now(),
            uniqueRequiredText: 'unique-3-' + Date.now(),
            uniqueRelationship: textDoc.id,
          },
        })
        // Skip mongodb unique error because it threats localizedUniqueRequriedText.es as undefined
        .then((doc) =>
          payload.update({
            locale: 'es',
            collection: 'indexed-fields',
            data: { localizedUniqueRequiredText: 'unique-20-' + Date.now() },
            id: doc.id,
          }),
        )

      await expect(
        payload.create({
          collection: 'indexed-fields',
          data: {
            localizedUniqueRequiredText: 'unique-4-' + Date.now(),
            text: 'unique-5-' + Date.now(),
            uniqueRequiredText: 'unique-10-' + Date.now(),
            uniqueRelationship: textDoc.id,
          },
        }),
      ).rejects.toBeTruthy()
    })

    it('should throw validation error saving on unique relationship fields hasMany: true', async () => {
      const textDoc = await payload.create({
        collection: 'text-fields',
        data: { text: 'unique-test-hasMany-true-' + Date.now() },
      })

      const firstDoc = await payload
        .create({
          collection: 'indexed-fields',
          data: {
            localizedUniqueRequiredText: 'unique-hasMany1-' + Date.now(),
            text: 'unique-hasMany2-' + Date.now(),
            uniqueRequiredText: 'unique-hasMany3-' + Date.now(),
            uniqueHasManyRelationship: [textDoc.id],
          },
        })
        // Skip mongodb unique error because it threats localizedUniqueRequriedText.es as undefined
        .then((doc) =>
          payload.update({
            locale: 'es',
            collection: 'indexed-fields',
            data: { localizedUniqueRequiredText: 'unique-hasMany40-' + Date.now() },
            id: doc.id,
          }),
        )

      // Should allow the same relationship on a diferrent field!
      const secondDoc = await payload
        .create({
          collection: 'indexed-fields',
          data: {
            localizedUniqueRequiredText: 'unique-hasMany31-' + Date.now(),
            text: 'unique-hasMany24-' + Date.now(),
            uniqueRequiredText: 'unique-hasMany55-' + Date.now(),
            uniqueHasManyRelationship_2: [textDoc.id],
          },
        })
        // Skip mongodb unique error because it threats localizedUniqueRequriedText.es as undefined
        .then((doc) =>
          payload.update({
            locale: 'es',
            collection: 'indexed-fields',
            data: { localizedUniqueRequiredText: 'unique-hasMany30-' + Date.now() },
            id: doc.id,
          }),
        )

      await expect(
        payload.create({
          collection: 'indexed-fields',
          data: {
            localizedUniqueRequiredText: 'unique-hasMany4-' + Date.now(),
            text: 'unique-hasMany5-' + Date.now(),
            uniqueRequiredText: 'unique-hasMany10-' + Date.now(),
            uniqueHasManyRelationship: [textDoc.id],
          },
        }),
      ).rejects.toBeTruthy()
    })

    it('should throw validation error saving on unique relationship fields polymorphic not hasMany', async () => {
      const textDoc = await payload.create({
        collection: 'text-fields',
        data: { text: 'unique-test-poly-' + Date.now() },
      })

      const firstDoc = await payload
        .create({
          collection: 'indexed-fields',
          data: {
            localizedUniqueRequiredText: 'unique-poly1-' + Date.now(),
            text: 'unique-poly2-' + Date.now(),
            uniqueRequiredText: 'unique-poly3-' + Date.now(),
            uniquePolymorphicRelationship: { relationTo: 'text-fields', value: textDoc.id },
          },
        })
        // Skip mongodb unique error because it threats localizedUniqueRequriedText.es as undefined
        .then((doc) =>
          payload.update({
            locale: 'es',
            collection: 'indexed-fields',
            data: { localizedUniqueRequiredText: 'unique-poly20-' + Date.now() },
            id: doc.id,
          }),
        )

      // Should allow the same relationship on a diferrent field!
      const secondDoc = await payload
        .create({
          collection: 'indexed-fields',
          data: {
            localizedUniqueRequiredText: 'unique-poly31-' + Date.now(),
            text: 'unique-poly24-' + Date.now(),
            uniqueRequiredText: 'unique-poly55-' + Date.now(),
            uniquePolymorphicRelationship_2: { relationTo: 'text-fields', value: textDoc.id },
          },
        })
        // Skip mongodb unique error because it threats localizedUniqueRequriedText.es as undefined
        .then((doc) =>
          payload.update({
            locale: 'es',
            collection: 'indexed-fields',
            data: { localizedUniqueRequiredText: 'unique-poly100-' + Date.now() },
            id: doc.id,
          }),
        )

      await expect(
        payload.create({
          collection: 'indexed-fields',
          data: {
            localizedUniqueRequiredText: 'unique-poly4-' + Date.now(),
            text: 'unique-poly5-' + Date.now(),
            uniqueRequiredText: 'unique-poly10-' + Date.now(),
            uniquePolymorphicRelationship: { relationTo: 'text-fields', value: textDoc.id },
          },
        }),
      ).rejects.toBeTruthy()
    })

    it('should throw validation error saving on unique relationship fields polymorphic hasMany: true', async () => {
      const textDoc = await payload.create({
        collection: 'text-fields',
        data: { text: 'unique-test-poly-hasMany-' + Date.now() },
      })

      const firstDoc = await payload
        .create({
          collection: 'indexed-fields',
          data: {
            localizedUniqueRequiredText: 'unique-polyMany1-' + Date.now(),
            text: 'unique-polyMany2-' + Date.now(),
            uniqueRequiredText: 'unique-polyMany3-' + Date.now(),
            uniqueHasManyPolymorphicRelationship: [
              { relationTo: 'text-fields', value: textDoc.id },
            ],
          },
        })
        .then((doc) =>
          payload.update({
            locale: 'es',
            collection: 'indexed-fields',
            data: { localizedUniqueRequiredText: 'unique-polyMany100-' + Date.now() },
            id: doc.id,
          }),
        )

      // Should allow the same relationship on a diferrent field!
      const secondDoc = await payload
        .create({
          collection: 'indexed-fields',
          data: {
            localizedUniqueRequiredText: 'unique-polyMany31-' + Date.now(),
            text: 'unique-polyMany24-' + Date.now(),
            uniqueRequiredText: 'unique-polyMany55-' + Date.now(),
            uniqueHasManyPolymorphicRelationship_2: [
              { relationTo: 'text-fields', value: textDoc.id },
            ],
          },
        })
        // Skip mongodb unique error because it threats localizedUniqueRequriedText.es as undefined
        .then((doc) =>
          payload.update({
            locale: 'es',
            collection: 'indexed-fields',
            data: { localizedUniqueRequiredText: 'unique-polyMany300-' + Date.now() },
            id: doc.id,
          }),
        )

      await expect(
        payload.create({
          collection: 'indexed-fields',
          data: {
            localizedUniqueRequiredText: 'unique-polyMany4-' + Date.now(),
            text: 'unique-polyMany5-' + Date.now(),
            uniqueRequiredText: 'unique-polyMany10-' + Date.now(),
            uniqueHasManyPolymorphicRelationship: [
              { relationTo: 'text-fields', value: textDoc.id },
            ],
          },
        }),
      ).rejects.toBeTruthy()
    })

    it('should not throw validation error saving multiple null values for unique fields', async () => {
      const timestamp = Date.now()
      const data = {
        localizedUniqueRequiredText: 'en1-' + timestamp,
        text: 'a-' + timestamp,
        uniqueRequiredText: 'a-' + timestamp,
        // uniqueText omitted on purpose
      }
      const doc = await payload.create({
        collection: 'indexed-fields',
        data,
      })
      // Update spanish so we do not run into the unique constraint for other locales
      await payload.update({
        id: doc.id,
        collection: 'indexed-fields',
        data: {
          localizedUniqueRequiredText: 'es1-' + timestamp,
        },
        locale: 'es',
      })
      data.uniqueRequiredText = 'b-' + timestamp
      const result = await payload.create({
        collection: 'indexed-fields',
        data: { ...data, localizedUniqueRequiredText: 'en2-' + timestamp },
      })

      expect(result.id).toBeDefined()
    })

    it('should duplicate with unique fields', async () => {
      const timestamp = Date.now()
      const data = {
        text: 'duplicate-' + timestamp,
        uniqueRequiredText: 'uniqueRequired-' + timestamp,
      }
      const doc = await payload.create({
        collection: 'indexed-fields',
        data,
      })
      const result = await payload.duplicate({
        id: doc.id,
        collection: 'indexed-fields',
      })

      expect(result.id).not.toEqual(doc.id)
      expect(result.uniqueRequiredText).toStrictEqual('uniqueRequired-' + timestamp + ' - Copy')
    })
  })

  describe('array', () => {
    let doc
    const collection = arrayFieldsSlug

    beforeEach(async () => {
      doc = await payload.create({
        collection,
        data: {},
      })
    })

    it('should create with ids and nested ids', async () => {
      const docWithIDs = (await payload.create({
        collection: groupFieldsSlug,
        data: namedGroupDoc,
      })) as Partial<GroupField>
      expect(docWithIDs.group.subGroup.arrayWithinGroup[0].id).toBeDefined()
    })

    it('should create with defaultValue', () => {
      expect(doc.items).toMatchObject(arrayDefaultValue)
      expect(doc.localized).toMatchObject(arrayDefaultValue)
    })

    it('should create and update localized subfields with versions', async () => {
      const doc = await payload.create({
        collection,
        data: {
          items: [
            {
              localizedText: 'test',
              text: 'required',
            },
          ],
          localized: [
            {
              text: 'english',
            },
          ],
        },
      })

      const spanish = await payload.update({
        id: doc.id,
        collection,
        data: {
          items: [
            {
              id: doc.items[0].id,
              localizedText: 'spanish',
              text: 'required',
            },
          ],
        },
        locale: 'es',
      })

      const result = await payload.findByID({
        id: doc.id,
        collection,
        locale: 'all',
      })

      expect(doc.items[0].localizedText).toStrictEqual('test')
      expect(spanish.items[0].localizedText).toStrictEqual('spanish')
      expect(result.items[0].localizedText.en).toStrictEqual('test')
      expect(result.items[0].localizedText.es).toStrictEqual('spanish')
    })

    it('should create and append localized items to nested array with versions', async () => {
      const doc = await payload.create({
        collection,
        data: {
          items: [{ text: 'req' }],
          localized: [{ text: 'req' }],
          nestedArrayLocalized: [
            {
              array: [
                {
                  text: 'marcelo',
                },
              ],
            },
          ],
        },
      })

      const res = await payload.update({
        id: doc.id,
        collection,
        data: {
          nestedArrayLocalized: [
            ...doc.nestedArrayLocalized,
            {
              array: [
                {
                  text: 'alejandro',
                },
                {
                  text: 'raul',
                },
              ],
            },
            {
              array: [
                {
                  text: 'amigo',
                },
              ],
            },
          ],
        },
      })

      expect(res.nestedArrayLocalized).toHaveLength(3)

      expect(res.nestedArrayLocalized[0].array[0].text).toBe('marcelo')

      expect(res.nestedArrayLocalized[1].array[0].text).toBe('alejandro')
      expect(res.nestedArrayLocalized[1].array[1].text).toBe('raul')

      expect(res.nestedArrayLocalized[2].array[0].text).toBe('amigo')
    })

    it('should create with nested array', async () => {
      const subArrayText = 'something expected'
      const doc = await payload.create({
        collection,
        data: {
          items: [
            {
              subArray: [
                {
                  text: subArrayText,
                },
              ],
              text: 'test',
            },
          ],
        },
      })

      const result = await payload.findByID({
        id: doc.id,
        collection,
      })

      expect(result.items[0]).toMatchObject({
        subArray: [
          {
            text: subArrayText,
          },
        ],
        text: 'test',
      })
      expect(result.items[0].subArray[0].text).toStrictEqual(subArrayText)
    })

    it('should update without overwriting other locales with defaultValue', async () => {
      const localized = [{ text: 'unique' }]
      const enText = 'english'
      const esText = 'spanish'
      const { id } = await payload.create({
        collection,
        data: {
          localized,
        },
      })

      const enDoc = await payload.update({
        id,
        collection,
        data: {
          localized: [{ text: enText }],
        },
        locale: 'en',
      })

      const esDoc = await payload.update({
        id,
        collection,
        data: {
          localized: [{ text: esText }],
        },
        locale: 'es',
      })

      const allLocales = (await payload.findByID({
        id,
        collection,
        locale: 'all',
      })) as unknown as {
        localized: {
          en: unknown
          es: unknown
        }
      }

      expect(enDoc.localized[0].text).toStrictEqual(enText)
      expect(esDoc.localized[0].text).toStrictEqual(esText)
      expect(allLocales.localized.en[0].text).toStrictEqual(enText)
      expect(allLocales.localized.es[0].text).toStrictEqual(esText)
    })

    it('should query by the same array', async () => {
      const doc = await payload.create({
        collection,
        data: {
          items: [
            {
              localizedText: 'test',
              text: 'required',
              anotherText: 'another',
            },
          ],
          localized: [{ text: 'a' }],
        },
      })

      // left join collection_items + left join collection_items_locales
      const {
        docs: [res],
      } = await payload.find({
        collection,
        where: {
          and: [
            {
              'items.localizedText': {
                equals: 'test',
              },
            },
            {
              'items.anotherText': {
                equals: 'another',
              },
            },
            {
              'items.text': {
                equals: 'required',
              },
            },
          ],
        },
      })

      expect(res.id).toBe(doc.id)
    })

    it('should show proper validation error on text field in nested array', async () => {
      await expect(async () =>
        payload.create({
          collection,
          data: {
            items: [
              {
                text: 'required',
                subArray: [
                  {
                    textTwo: '',
                  },
                ],
              },
            ],
          },
        }),
      ).rejects.toThrow('The following field is invalid: Items 1 > Sub Array 1 > Second text field')
    })

    it('should show proper validation error on text field in row field in nested array', async () => {
      await expect(async () =>
        payload.create({
          collection,
          data: {
            items: [
              {
                text: 'required',
                subArray: [
                  {
                    textInRow: '',
                  },
                ],
              },
            ],
          },
        }),
      ).rejects.toThrow('The following field is invalid: Items 1 > Sub Array 1 > Text In Row')
    })

    it('should not have multiple instances of the id field in an array with a nested custom id field', () => {
      const arraysCollection = payload.config.collections.find(
        (collection) => collection.slug === arrayFieldsSlug,
      )

      const arrayWithNestedCustomIDField = arraysCollection?.fields.find(
        (f) => f.name === 'arrayWithCustomID',
      )

      const idFields = arrayWithNestedCustomIDField?.fields.filter((f) => f.name === 'id')

      expect(idFields).toHaveLength(1)
      expect(idFields[0].admin?.disableListFilter).toBe(true)
    })

    it('should query exists true', { db: 'mongo' }, async () => {
      await payload.delete({ collection: 'array-fields', where: {} })

      const withoutCollapsed = await payload.create({
        collection: 'array-fields',
        data: {
          localized: [
            {
              text: 'without-collapsed',
            },
          ],
          items: [
            {
              text: 'without-collapsed',
            },
          ],
        },
      })
      const withCollapsed = await payload.create({
        collection: 'array-fields',
        data: {
          localized: [
            {
              text: 'with-collapsed',
            },
          ],
          collapsedArray: [
            {
              text: 'with-collapsed',
            },
          ],
          items: [{ text: 'with-collapsed' }],
        },
      })

      const res = await payload.find({
        collection: 'array-fields',
        where: {
          collapsedArray: {
            exists: true,
          },
        },
      })

      expect(res.totalDocs).toBe(1)
      expect(res.docs[0].id).toBe(withCollapsed.id)
    })

    it('should query exists false', { db: 'mongo' }, async () => {
      await payload.delete({ collection: 'array-fields', where: {} })

      const withoutCollapsed = await payload.create({
        collection: 'array-fields',
        data: {
          localized: [
            {
              text: 'without-collapsed',
            },
          ],
          items: [
            {
              text: 'without-collapsed',
            },
          ],
        },
      })
      const withCollapsed = await payload.create({
        collection: 'array-fields',
        data: {
          localized: [
            {
              text: 'with-collapsed',
            },
          ],
          collapsedArray: [
            {
              text: 'with-collapsed',
            },
          ],
          items: [{ text: 'with-collapsed' }],
        },
      })

      const res = await payload.find({
        collection: 'array-fields',
        where: {
          collapsedArray: {
            exists: false,
          },
        },
      })

      expect(res.totalDocs).toBe(1)
      expect(res.docs[0].id).toBe(withoutCollapsed.id)
    })

    it('should properly handle richText inside array', async () => {
      const richTextValue = {
        root: {
          type: 'root',
          children: [
            {
              type: 'paragraph',
              children: [{ type: 'text', text: 'Hello from array', format: 1 }],
            },
          ],
        },
      }

      const doc = await payload.create({
        collection,
        data: {
          items: [
            {
              text: 'required',
              richTextField: richTextValue,
            },
          ],
          localized: [{ text: 'req' }],
        },
      })

      // Verify richText is returned as an object, not a string
      expect(doc.items[0].richTextField).toBeDefined()
      expect(typeof doc.items[0].richTextField).toBe('object')
      expect(doc.items[0].richTextField).toEqual(richTextValue)

      // Also verify on read
      const found = await payload.findByID({
        collection,
        id: doc.id,
      })

      expect(found.items[0].richTextField).toBeDefined()
      expect(typeof found.items[0].richTextField).toBe('object')
      expect(found.items[0].richTextField).toEqual(richTextValue)
    })

    it('should not crash when array contains a null element', async () => {
      const doc = await payload.create({
        collection,
        data: {
          // @ts-expect-error testing null in array
          items: [null, { text: 'required', localizedText: 'valid' }],
        },
      })

      // The null should be stripped; the valid row should survive intact.
      expect(doc.items).toHaveLength(1)
      expect(doc.items[0].text).toBe('required')
    })
  })

  describe('group', () => {
    let document

    beforeEach(async () => {
      document = await payload.create({
        collection: groupFieldsSlug,
        data: {},
      })
    })

    it('should create with defaultValue', () => {
      expect(document.group.defaultParent).toStrictEqual(groupDefaultValue)
      expect(document.group.defaultChild).toStrictEqual(groupDefaultChild)
    })

    it('should not have duplicate keys', () => {
      expect(document.arrayOfGroups[0]).toMatchObject({
        id: expect.any(String),
        groupItem: {
          text: 'Hello world',
        },
      })
    })

    it('should work with unnamed group', async () => {
      const groupDoc = await payload.create({
        collection: groupFieldsSlug,
        data: {
          insideUnnamedGroup: 'Hello world',
          deeplyNestedGroup: { insideNestedUnnamedGroup: 'Secondfield' },
        },
      })
      expect(groupDoc).toMatchObject({
        id: expect.anything(),
        insideUnnamedGroup: 'Hello world',
        deeplyNestedGroup: {
          insideNestedUnnamedGroup: 'Secondfield',
        },
      })
    })

    it('should work with unnamed group - graphql', async () => {
      const mutation = `mutation {
              createGroupField(
                data: {
                  insideUnnamedGroup: "Hello world",
                  deeplyNestedGroup: { insideNestedUnnamedGroup: "Secondfield" },
                  group: {text: "hello"}
                }
              ) {
                insideUnnamedGroup
                deeplyNestedGroup {
                  insideNestedUnnamedGroup
                }
              }
            }`

      const groupDoc = await restClient.GRAPHQL_POST({
        body: JSON.stringify({ query: mutation }),
      })

      const data = (await groupDoc.json()).data.createGroupField

      expect(data).toMatchObject({
        insideUnnamedGroup: 'Hello world',
        deeplyNestedGroup: {
          insideNestedUnnamedGroup: 'Secondfield',
        },
      })
    })

    it('should query a subfield within a localized group', async () => {
      const text = 'find this'
      const hit = await payload.create({
        collection: groupFieldsSlug,
        data: {
          localizedGroup: {
            text,
          },
        },
      })
      const miss = await payload.create({
        collection: groupFieldsSlug,
        data: {
          localizedGroup: {
            text: 'do not find this',
          },
        },
      })
      const result = await payload.find({
        collection: groupFieldsSlug,
        where: {
          'localizedGroup.text': { equals: text },
        },
      })

      const resultIDs = result.docs.map(({ id }) => id)

      expect(resultIDs).toContain(hit.id)
      expect(resultIDs).not.toContain(miss.id)
    })

    it('should insert/read camelCase group with nested arrays + localized', async () => {
      const res = await payload.create({
        collection: 'group-fields',
        data: {
          group: { text: 'required' },
          camelCaseGroup: {
            array: [
              {
                text: 'text',
                array: [
                  {
                    text: 'nested',
                  },
                ],
              },
            ],
          },
        },
      })

      expect(res.camelCaseGroup.array[0].text).toBe('text')
      expect(res.camelCaseGroup.array[0].array[0].text).toBe('nested')
    })

    it('should insert/update/read localized group with array inside', async () => {
      const doc = await payload.create({
        collection: 'group-fields',
        locale: 'en',
        data: {
          group: { text: 'req' },
          localizedGroupArr: {
            array: [{ text: 'text-en' }],
          },
        },
      })

      expect(doc.localizedGroupArr.array[0].text).toBe('text-en')

      const esDoc = await payload.update({
        collection: 'group-fields',
        locale: 'es',
        id: doc.id,
        data: {
          localizedGroupArr: {
            array: [{ text: 'text-es' }],
          },
        },
      })

      expect(esDoc.localizedGroupArr.array[0].text).toBe('text-es')

      const allDoc = await payload.findByID({
        collection: 'group-fields',
        id: doc.id,
        locale: 'all',
      })

      expect(allDoc.localizedGroupArr.en.array[0].text).toBe('text-en')
      expect(allDoc.localizedGroupArr.es.array[0].text).toBe('text-es')
    })

    it('should insert/update/read localized group with select hasMany inside', async () => {
      const doc = await payload.create({
        collection: 'group-fields',
        locale: 'en',
        data: {
          group: { text: 'req' },
          localizedGroupSelect: {
            select: ['one', 'two'],
          },
        },
      })

      expect(doc.localizedGroupSelect.select).toStrictEqual(['one', 'two'])

      const esDoc = await payload.update({
        collection: 'group-fields',
        locale: 'es',
        id: doc.id,
        data: {
          localizedGroupSelect: {
            select: ['one'],
          },
        },
      })

      expect(esDoc.localizedGroupSelect.select).toStrictEqual(['one'])

      const allDoc = await payload.findByID({
        collection: 'group-fields',
        id: doc.id,
        locale: 'all',
      })

      expect(allDoc.localizedGroupSelect.en.select).toStrictEqual(['one', 'two'])
      expect(allDoc.localizedGroupSelect.es.select).toStrictEqual(['one'])
    })

    it('should insert/update/read localized group with relationship inside', async () => {
      const rel_1 = await payload.create({
        collection: 'email-fields',
        data: { email: 'pro123@gmail.com' },
      })

      const rel_2 = await payload.create({
        collection: 'email-fields',
        data: { email: 'frank@gmail.com' },
      })

      const doc = await payload.create({
        collection: 'group-fields',
        depth: 0,
        data: {
          group: { text: 'requireddd' },
          localizedGroupRel: {
            email: rel_1.id,
          },
        },
      })

      expect(doc.localizedGroupRel.email).toBe(rel_1.id)

      const upd = await payload.update({
        collection: 'group-fields',
        depth: 0,
        id: doc.id,
        locale: 'es',
        data: {
          localizedGroupRel: {
            email: rel_2.id,
          },
        },
      })

      expect(upd.localizedGroupRel.email).toBe(rel_2.id)

      const docAll = await payload.findByID({
        collection: 'group-fields',
        id: doc.id,
        locale: 'all',
        depth: 0,
      })

      expect(docAll.localizedGroupRel.en.email).toBe(rel_1.id)
      expect(docAll.localizedGroupRel.es.email).toBe(rel_2.id)
    })

    it('should insert/update/read localized group with hasMany relationship inside', async () => {
      const rel_1 = await payload.create({
        collection: 'email-fields',
        data: { email: 'pro123@gmail.com' },
      })

      const rel_2 = await payload.create({
        collection: 'email-fields',
        data: { email: 'frank@gmail.com' },
      })

      const doc = await payload.create({
        collection: 'group-fields',
        depth: 0,
        data: {
          group: { text: 'requireddd' },
          localizedGroupManyRel: {
            email: [rel_1.id],
          },
        },
      })

      expect(doc.localizedGroupManyRel.email).toStrictEqual([rel_1.id])

      const upd = await payload.update({
        collection: 'group-fields',
        depth: 0,
        id: doc.id,
        locale: 'es',
        data: {
          localizedGroupManyRel: {
            email: [rel_2.id],
          },
        },
      })

      expect(upd.localizedGroupManyRel.email).toStrictEqual([rel_2.id])

      const docAll = await payload.findByID({
        collection: 'group-fields',
        id: doc.id,
        locale: 'all',
        depth: 0,
      })

      expect(docAll.localizedGroupManyRel.en.email).toStrictEqual([rel_1.id])
      expect(docAll.localizedGroupManyRel.es.email).toStrictEqual([rel_2.id])
    })

    it('should insert/update/read localized group with poly relationship inside', async () => {
      const rel_1 = await payload.create({
        collection: 'email-fields',
        data: { email: 'pro123@gmail.com' },
      })

      const rel_2 = await payload.create({
        collection: 'email-fields',
        data: { email: 'frank@gmail.com' },
      })

      const doc = await payload.create({
        collection: 'group-fields',
        depth: 0,
        data: {
          group: { text: 'requireddd' },
          localizedGroupPolyRel: {
            email: {
              relationTo: 'email-fields',
              value: rel_1.id,
            },
          },
        },
      })

      expect(doc.localizedGroupPolyRel.email).toStrictEqual({
        relationTo: 'email-fields',
        value: rel_1.id,
      })

      const upd = await payload.update({
        collection: 'group-fields',
        depth: 0,
        id: doc.id,
        locale: 'es',
        data: {
          localizedGroupPolyRel: {
            email: {
              value: rel_2.id,
              relationTo: 'email-fields',
            },
          },
        },
      })

      expect(upd.localizedGroupPolyRel.email).toStrictEqual({
        value: rel_2.id,
        relationTo: 'email-fields',
      })

      const docAll = await payload.findByID({
        collection: 'group-fields',
        id: doc.id,
        locale: 'all',
        depth: 0,
      })

      expect(docAll.localizedGroupPolyRel.en.email).toStrictEqual({
        value: rel_1.id,
        relationTo: 'email-fields',
      })
      expect(docAll.localizedGroupPolyRel.es.email).toStrictEqual({
        value: rel_2.id,
        relationTo: 'email-fields',
      })
    })

    it('should insert/update/read localized group with poly hasMany relationship inside', async () => {
      const rel_1 = await payload.create({
        collection: 'email-fields',
        data: { email: 'pro123@gmail.com' },
      })

      const rel_2 = await payload.create({
        collection: 'email-fields',
        data: { email: 'frank@gmail.com' },
      })

      const doc = await payload.create({
        collection: 'group-fields',
        depth: 0,
        data: {
          group: { text: 'requireddd' },
          localizedGroupPolyHasManyRel: {
            email: [
              {
                relationTo: 'email-fields',
                value: rel_1.id,
              },
            ],
          },
        },
      })

      expect(doc.localizedGroupPolyHasManyRel.email).toStrictEqual([
        {
          relationTo: 'email-fields',
          value: rel_1.id,
        },
      ])

      const upd = await payload.update({
        collection: 'group-fields',
        depth: 0,
        id: doc.id,
        locale: 'es',
        data: {
          localizedGroupPolyHasManyRel: {
            email: [
              {
                value: rel_2.id,
                relationTo: 'email-fields',
              },
            ],
          },
        },
      })

      expect(upd.localizedGroupPolyHasManyRel.email).toStrictEqual([
        {
          value: rel_2.id,
          relationTo: 'email-fields',
        },
      ])

      const docAll = await payload.findByID({
        collection: 'group-fields',
        id: doc.id,
        locale: 'all',
        depth: 0,
      })

      expect(docAll.localizedGroupPolyHasManyRel.en.email).toStrictEqual([
        {
          value: rel_1.id,
          relationTo: 'email-fields',
        },
      ])
      expect(docAll.localizedGroupPolyHasManyRel.es.email).toStrictEqual([
        {
          value: rel_2.id,
          relationTo: 'email-fields',
        },
      ])
    })
  })

  describe('tabs', () => {
    let document

    beforeEach(async () => {
      document = await payload.create({
        collection: tabsFieldsSlug,
        data: tabsDoc,
      })
    })

    it('should hot module reload and still be able to create', async () => {
      const testDoc1 = await payload.findByID({
        id: document.id,
        collection: tabsFieldsSlug,
      })

      await reload(payload.config, payload, true)

      const testDoc2 = await payload.findByID({
        id: document.id,
        collection: tabsFieldsSlug,
      })

      expect(testDoc1.id).toStrictEqual(testDoc2.id)
    })

    it('should create with fields inside a named tab', () => {
      expect(document.tab.text).toStrictEqual(namedTabText)
    })

    it('should create with defaultValue inside a named tab', () => {
      expect(document.tab.defaultValue).toStrictEqual(namedTabDefaultValue)
    })

    it('should create with defaultValue inside a named tab with no other values', () => {
      expect(document.namedTabWithDefaultValue.defaultValue).toStrictEqual(namedTabDefaultValue)
    })

    it('should create with localized text inside a named tab', async () => {
      document = await payload.findByID({
        id: document.id,
        collection: tabsFieldsSlug,
        locale: 'all',
      })
      expect(document.localizedTab.en.text).toStrictEqual(localizedTextValue)
    })

    it('should allow access control on a named tab', async () => {
      document = await payload.findByID({
        id: document.id,
        collection: tabsFieldsSlug,
        overrideAccess: false,
      })
      expect(document.accessControlTab).toBeUndefined()
    })

    it('should allow hooks on a named tab', async () => {
      const newDocument = await payload.create({
        collection: tabsFieldsSlug,
        data: tabsDoc,
      })
      expect(newDocument.hooksTab.beforeValidate).toBe(true)
      expect(newDocument.hooksTab.beforeChange).toBe(true)
      expect(newDocument.hooksTab.afterChange).toBe(true)
      expect(newDocument.hooksTab.afterRead).toBe(true)
    })

    it('should return empty object for groups when no data present', async () => {
      const doc = await payload.create({
        collection: groupFieldsSlug,
        data: namedGroupDoc,
      })

      expect(doc.potentiallyEmptyGroup).toBeDefined()
    })

    it('should insert/read camelCase tab with nested arrays + localized', async () => {
      const res = await payload.create({
        collection: 'tabs-fields',
        data: {
          anotherText: 'req',
          array: [{ text: 'req' }],
          blocks: [{ blockType: 'content', text: 'req' }],
          group: { number: 1 },
          numberInRow: 1,
          textInRow: 'req',
          tab: { array: [{ text: 'req' }] },

          camelCaseTab: {
            array: [
              {
                text: 'text',
                array: [
                  {
                    text: 'nested',
                  },
                ],
              },
            ],
          },
        },
      })

      expect(res.camelCaseTab.array[0].text).toBe('text')
      expect(res.camelCaseTab.array[0].array[0].text).toBe('nested')
    })

    it('should show proper validation error message on text field within array within tab', async () => {
      await expect(async () =>
        payload.update({
          id: document.id,
          collection: tabsFieldsSlug,
          data: {
            array: [
              {
                text: 'one',
              },
              {
                text: 'two',
              },
              {
                text: '',
              },
            ],
          },
        }),
      ).rejects.toThrow('The following field is invalid: Tab with Array > Array 3 > Text')
    })
  })

  describe('blocks', () => {
    const createdBlockIDs: (number | string)[] = []

    afterEach(async () => {
      for (const id of createdBlockIDs) {
        await payload.delete({ collection: blockFieldsSlug, id })
      }
      createdBlockIDs.length = 0
    })

    it('should keep block rows within the field configuration', async () => {
      const doc = await payload.create({
        collection: blockFieldsSlug,
        data: { blocks: [{ blockType: 'content', text: 'initial' }] },
      })
      createdBlockIDs.push(doc.id)

      await expect(
        payload.update({
          collection: blockFieldsSlug,
          id: doc.id,
          data: { blocks: [{ blockType: 'relationships' }] } as any,
        }),
      ).rejects.toThrow('The following field is invalid: Blocks')

      const updated = await payload.findByID({ collection: blockFieldsSlug, id: doc.id })
      expect(updated.blocks[0].blockType).toBe('content')
    })

    it('should keep referenced blocks within the field configuration', async () => {
      const doc = await payload.create({ collection: blockFieldsSlug, data: {} })
      createdBlockIDs.push(doc.id)

      await expect(
        payload.update({
          collection: blockFieldsSlug,
          id: doc.id,
          data: { deduplicatedBlocks: [{ blockType: 'conditionalReference' }] } as any,
        }),
      ).rejects.toThrow('The following field is invalid: Deduplicated Blocks')

      const updated = await payload.findByID({ collection: blockFieldsSlug, id: doc.id })
      expect(updated.deduplicatedBlocks).toHaveLength(0)
    })

    it('should apply block configuration with custom validation', async () => {
      const doc = await payload.create({ collection: blockFieldsSlug, data: {} })
      createdBlockIDs.push(doc.id)

      await expect(
        payload.update({
          collection: blockFieldsSlug,
          id: doc.id,
          data: { blocksWithCustomValidation: [{ blockType: 'relationships' }] } as any,
        }),
      ).rejects.toThrow('The following field is invalid: Blocks With Custom Validation')
    })

    it('should apply block configuration when a condition is false', async () => {
      const doc = await payload.create({ collection: blockFieldsSlug, data: {} })
      createdBlockIDs.push(doc.id)

      await expect(
        payload.update({
          collection: blockFieldsSlug,
          id: doc.id,
          data: {
            conditionalGroup: {
              conditionalConfiguration: [{ blockType: 'ConfigBlockTest' }],
            },
            showConditionalFields: false,
          } as any,
        }),
      ).rejects.toThrow(
        'The following field is invalid: Conditional Group > Conditional Configuration',
      )
    })

    it('should only run hooks for configured block types', async () => {
      const doc = await payload.create({ collection: blockFieldsSlug, data: {} })
      createdBlockIDs.push(doc.id)
      blockFieldHookCalls.length = 0

      await payload
        .update({
          collection: blockFieldsSlug,
          id: doc.id,
          data: {
            configuration: [{ blockType: 'ConfigBlockTest', deduplicatedText: 'observe' }],
          } as any,
        })
        .catch(() => undefined)

      expect(blockFieldHookCalls).toStrictEqual([])
    })

    it('should use the inline block schema for reading', async () => {
      const doc = await payload.create({
        collection: blockFieldsSlug,
        data: {
          inlineCollisionBlocks: [{ blockType: 'ConfigBlockTest', inlineText: 'read-inline' }],
        } as any,
      })
      createdBlockIDs.push(doc.id)
      blockFieldHookCalls.length = 0

      const readDoc = await payload.findByID({ collection: blockFieldsSlug, id: doc.id })

      expect(blockFieldHookCalls).toStrictEqual(['inlineAfterRead'])
      expect(readDoc.inlineCollisionBlocks[0].inlineText).toBe('read-inline')
    })

    it('should retrieve doc with blocks', async () => {
      const blockFields = await payload.find({
        collection: 'block-fields',
      })

      expect(blockFields.docs[0].blocks[0].blockType).toEqual(blocksDoc.blocks[0].blockType)
      expect(blockFields.docs[0].blocks[0].text).toEqual(blocksDoc.blocks[0].text)

      expect(blockFields.docs[0].blocks[2].blockType).toEqual(blocksDoc.blocks[2].blockType)
      expect(blockFields.docs[0].blocks[2].blockName).toEqual(blocksDoc.blocks[2].blockName)
      expect(blockFields.docs[0].blocks[2].subBlocks[0].number).toEqual(
        blocksDoc.blocks[2].subBlocks[0].number,
      )
      expect(blockFields.docs[0].blocks[2].subBlocks[1].text).toEqual(
        blocksDoc.blocks[2].subBlocks[1].text,
      )
    })

    it('should query based on richtext data within a block', async () => {
      const blockFieldsSuccess = await payload.find({
        collection: 'block-fields',
        where: {
          'blocks.richText.children.text': {
            like: 'fun',
          },
        },
      })

      expect(blockFieldsSuccess.docs).toHaveLength(1)

      const blockFieldsFail = await payload.find({
        collection: 'block-fields',
        where: {
          'blocks.richText.children.text': {
            like: 'funny',
          },
        },
      })

      expect(blockFieldsFail.docs).toHaveLength(0)
    })

    it('should query based on richtext data within a localized block, specifying locale', async () => {
      const blockFieldsSuccess = await payload.find({
        collection: 'block-fields',
        where: {
          'localizedBlocks.en.richText.children.text': {
            like: 'fun',
          },
        },
      })

      expect(blockFieldsSuccess.docs).toHaveLength(1)

      const blockFieldsFail = await payload.find({
        collection: 'block-fields',
        where: {
          'localizedBlocks.en.richText.children.text': {
            like: 'funny',
          },
        },
      })

      expect(blockFieldsFail.docs).toHaveLength(0)
    })

    it('should query based on richtext data within a localized block, without specifying locale', async () => {
      const blockFieldsSuccess = await payload.find({
        collection: 'block-fields',
        where: {
          'localizedBlocks.richText.children.text': {
            like: 'fun',
          },
        },
      })

      expect(blockFieldsSuccess.docs).toHaveLength(1)

      const blockFieldsFail = await payload.find({
        collection: 'block-fields',
        where: {
          'localizedBlocks.richText.children.text': {
            like: 'funny',
          },
        },
      })

      expect(blockFieldsFail.docs).toHaveLength(0)
    })

    it('should filter based on nested block fields', async () => {
      await payload.create({
        collection: 'block-fields',
        data: {
          blocks: [
            {
              blockType: 'content',
              text: 'green',
            },
          ],
        },
      })
      await payload.create({
        collection: 'block-fields',
        data: {
          blocks: [
            {
              blockType: 'content',
              text: 'pink',
            },
          ],
        },
      })
      await payload.create({
        collection: 'block-fields',
        data: {
          blocks: [
            {
              blockType: 'content',
              text: 'green',
            },
          ],
        },
      })

      const blockFields = await payload.find({
        collection: 'block-fields',
        overrideAccess: false,
        user,
        where: {
          and: [
            {
              'blocks.text': {
                equals: 'green',
              },
            },
          ],
        },
      })

      const { docs } = blockFields
      expect(docs).toHaveLength(2)
    })

    it('should query blocks with nested relationship', async () => {
      const textDoc = await payload.create({
        collection: textFieldsSlug,
        data: {
          text: 'test',
        },
      })
      const blockDoc = await payload.create({
        collection: blockFieldsSlug,
        data: {
          relationshipBlocks: [
            {
              blockType: 'relationships',
              relationship: textDoc.id,
            },
          ],
        },
      })
      const result = await payload.find({
        collection: blockFieldsSlug,
        where: {
          'relationshipBlocks.relationship': { equals: textDoc.id },
        },
      })

      expect(result.docs).toHaveLength(1)
      expect(result.docs[0]).toMatchObject(blockDoc)
    })

    it('should query by blockType', async () => {
      const text = 'blockType query test'

      const hit = await payload.create({
        collection: blockFieldsSlug,
        data: {
          blocks: [
            {
              blockType: 'content',
              text,
            },
          ],
        },
      })
      const miss = await payload.create({
        collection: blockFieldsSlug,
        data: {
          blocks: [
            {
              blockType: 'number',
              number: 5,
            },
          ],
          duplicate: [
            {
              blockType: 'content',
              text,
            },
          ],
        },
      })

      const { docs: equalsDocs } = await payload.find({
        collection: blockFieldsSlug,
        where: {
          and: [
            {
              'blocks.blockType': { equals: 'content' },
            },
            {
              'blocks.text': { equals: text },
            },
          ],
        },
      })

      const { docs: inDocs } = await payload.find({
        collection: blockFieldsSlug,
        where: {
          'blocks.blockType': { in: ['content'] },
        },
      })

      const equalsHitResult = equalsDocs.find(({ id }) => id === hit.id)
      const inHitResult = inDocs.find(({ id }) => id === hit.id)
      const equalsMissResult = equalsDocs.find(({ id }) => id === miss.id)
      const inMissResult = inDocs.find(({ id }) => id === miss.id)

      expect(equalsHitResult.id).toStrictEqual(hit.id)
      expect(inHitResult.id).toStrictEqual(hit.id)
      expect(equalsMissResult).toBeUndefined()
      expect(inMissResult).toBeUndefined()
    })

    it('should query block types from their configured fields', async () => {
      const doc = await payload.create({
        collection: blockFieldsSlug,
        data: {
          deduplicatedBlocks: [{ blockType: 'ConfigBlockTest', deduplicatedText: 'reference' }],
          inlineCollisionBlocks: [{ blockType: 'ConfigBlockTest', inlineText: 'inline' }],
        } as any,
      })
      createdBlockIDs.push(doc.id)

      const inlineResult = await payload.find({
        collection: blockFieldsSlug,
        where: { 'inlineCollisionBlocks.blockType': { equals: 'ConfigBlockTest' } },
      })
      const referenceResult = await payload.find({
        collection: blockFieldsSlug,
        where: { 'deduplicatedBlocks.blockType': { equals: 'ConfigBlockTest' } },
      })

      expect(inlineResult.docs.map(({ id }) => id)).toContain(doc.id)
      expect(referenceResult.docs.map(({ id }) => id)).toContain(doc.id)
    })

    it('should allow localized array of blocks', async () => {
      const result = await payload.create({
        collection: blockFieldsSlug,
        data: {
          blocksWithLocalizedArray: [
            {
              blockType: 'localizedArray',
              array: [
                {
                  text: 'localized',
                },
              ],
            },
          ],
        },
      })

      expect(result.blocksWithLocalizedArray[0].array[0].text).toEqual('localized')
    })

    it('ensure localized field within block reference is saved correctly', async () => {
      const blockFields = await payload.find({
        collection: 'block-fields',
        locale: 'all',
      })

      // Find the document that has the localizedReferences field from the seed
      const doc: BlockField = blockFields.docs.find(
        (d: BlockField) =>
          d?.localizedReferences?.[0]?.blockType === 'localizedTextReference2' &&
          d?.localizedReferences?.[0]?.text !== undefined,
      ) as BlockField

      expect(doc?.localizedReferences?.[0]?.blockType).toEqual('localizedTextReference2')
      expect(doc?.localizedReferences?.[0]?.text).toEqual({ en: 'localized text' })
    })

    it('ensure localized property is stripped from localized field within localized block reference', async () => {
      const blockFields = await payload.find({
        collection: 'block-fields',
        locale: 'all',
      })

      // Find the document that has the localizedReferencesLocalizedBlock field from the seed
      const doc: any = blockFields.docs.find(
        (d: any) =>
          d?.localizedReferencesLocalizedBlock?.en?.[0]?.blockType === 'localizedTextReference' &&
          d?.localizedReferencesLocalizedBlock?.en?.[0]?.text !== undefined,
      )

      expect(doc?.localizedReferencesLocalizedBlock?.en?.[0]?.blockType).toEqual(
        'localizedTextReference',
      )
      expect(doc?.localizedReferencesLocalizedBlock?.en?.[0]?.text).toEqual('localized text')
    })

    it('should not crash when blocks array contains a null element', async () => {
      const doc = await payload.create({
        collection: blockFieldsSlug,
        data: {
          // @ts-expect-error — intentionally injecting null to simulate the broken client state
          blocks: [
            null,
            {
              blockType: 'content',
              text: 'valid block',
            },
          ],
        },
      })

      // The null should be stripped; the valid block should survive intact.
      expect(doc.blocks).toHaveLength(1)
      expect(doc.blocks[0].blockType).toBe('content')
      expect(doc.blocks[0].text).toBe('valid block')
    })
  })

  describe('collapsible', () => {
    it('should show proper validation error message for fields nested in collapsible', async () => {
      await expect(async () =>
        payload.create({
          collection: collapsibleFieldsSlug,
          data: {
            text: 'required',
            group: {
              subGroup: {
                requiredTextWithinSubGroup: '',
              },
            },
          },
        }),
      ).rejects.toThrow(
        'The following field is invalid: Collapsible Field > Group > Sub Group > Required Text Within Sub Group',
      )
    })
  })

  describe('json', () => {
    describe('fallback values', () => {
      const createdDocs: {
        collection: typeof jsonFieldsSlug | typeof selectVersionsFieldsSlug
        id: number | string
      }[] = []

      afterEach(async () => {
        for (const doc of createdDocs) {
          await payload.delete({ ...doc, overrideAccess: true })
        }
        createdDocs.length = 0
      })

      for (const draft of [false, true]) {
        const operation = draft ? 'draft save' : 'partial update'
        const collection = draft ? selectVersionsFieldsSlug : jsonFieldsSlug

        it(`should preserve omitted JSON tuples after a ${operation}`, async () => {
          const doc = await payload.create({
            collection,
            data: {
              customJSON: [
                [100, 200],
                [300, 400],
              ],
            },
            draft,
            overrideAccess: true,
          })
          createdDocs.push({ collection, id: doc.id })

          await payload.update({
            id: doc.id,
            collection,
            data: draft ? { hasMany: ['a'] } : { json: { foo: 'bar' } },
            draft,
            overrideAccess: true,
          })

          const stored = await payload.findByID({
            id: doc.id,
            collection,
            draft,
            overrideAccess: true,
          })

          expect(stored.customJSON).toStrictEqual([
            [100, 200],
            [300, 400],
          ])
        })
      }
    })

    it('should save json data', async () => {
      const json = { foo: 'bar' }
      const doc = await payload.create({
        collection: 'json-fields',
        data: {
          json,
        },
      })

      expect(doc.json).toStrictEqual({ foo: 'bar' })
    })

    it('should validate json', async () => {
      await expect(async () =>
        payload.create({
          collection: 'json-fields',
          data: {
            json: '{ bad input: true }',
          },
        }),
      ).rejects.toThrow('The following field is invalid: Json')
    })

    it('should validate json schema', async () => {
      await expect(async () =>
        payload.create({
          collection: 'json-fields',
          data: {
            json: { foo: 'bad' },
          },
        }),
      ).rejects.toThrow('The following field is invalid: Json')
    })

    it('should save empty json objects', async () => {
      const jsonFieldsDoc = await payload.create({
        collection: 'json-fields',
        data: {
          json: {
            state: {},
          },
        },
      })

      expect(jsonFieldsDoc.json.state).toEqual({})

      const updatedJsonFieldsDoc = await payload.update({
        id: jsonFieldsDoc.id,
        collection: 'json-fields',
        data: {
          json: {
            state: {},
          },
        },
      })

      expect(updatedJsonFieldsDoc.json.state).toEqual({})
    })

    describe('querying', () => {
      let fooBar
      let bazBar

      beforeEach(async () => {
        // Clean up all json-fields documents to have a clean slate
        // This ensures each test has predictable data and query results
        await payload.delete({
          collection: 'json-fields',
          where: {
            id: {
              exists: true,
            },
          },
        })

        fooBar = await payload.create({
          collection: 'json-fields',
          data: {
            json: { foo: 'foobar', number: 5 },
          },
        })

        bazBar = await payload.create({
          collection: 'json-fields',
          data: {
            json: { baz: 'bar', number: 10 },
          },
        })

        // Create content for array 'in' and 'not_in' queries
        for (let i = 1; i < 6; i++) {
          await payload.create({
            collection: 'json-fields',
            data: {
              json: {
                value: i,
                isEven: i % 2 === 0,
              },
            },
          })
        }
      })

      it('should query nested properties - like', async () => {
        const { docs } = await payload.find({
          collection: 'json-fields',
          where: {
            'json.foo': { like: 'bar' },
          },
        })

        const docIDs = docs.map(({ id }) => id)

        expect(docIDs).toContain(fooBar.id)
        expect(docIDs).not.toContain(bazBar.id)
      })

      it('should query nested properties - not_like', async () => {
        const { docs } = await payload.find({
          collection: 'json-fields',
          where: {
            'json.baz': { not_like: 'bar' },
          },
        })

        const docIDs = docs.map(({ id }) => id)

        expect(docIDs).toContain(fooBar.id)
        expect(docIDs).not.toContain(bazBar.id)
      })

      it('should query nested properties - equals', async () => {
        const { docs } = await payload.find({
          collection: 'json-fields',
          where: {
            'json.foo': { equals: 'foobar' },
          },
        })

        const notEquals = await payload.find({
          collection: 'json-fields',
          where: {
            'json.foo': { equals: 'bar' },
          },
        })

        const docIDs = docs.map(({ id }) => id)

        expect(docIDs).toContain(fooBar.id)
        expect(docIDs).not.toContain(bazBar.id)
        expect(notEquals.docs).toHaveLength(0)
      })

      it('should query nested numbers - equals', async () => {
        const { docs } = await payload.find({
          collection: 'json-fields',
          where: {
            'json.number': { equals: 5 },
          },
        })

        const docIDs = docs.map(({ id }) => id)

        expect(docIDs).toContain(fooBar.id)
        expect(docIDs).not.toContain(bazBar.id)
      })

      it('should query nested properties - exists', async () => {
        const { docs } = await payload.find({
          collection: 'json-fields',
          where: {
            'json.foo': { exists: true },
          },
        })

        const docIDs = docs.map(({ id }) => id)

        expect(docIDs).toContain(fooBar.id)
        expect(docIDs).not.toContain(bazBar.id)
      })

      it('should query - exists', async () => {
        const nullJSON = await payload.create({
          collection: 'json-fields',
          data: {},
        })
        const hasJSON = await payload.create({
          collection: 'json-fields',
          data: {
            json: [],
          },
        })

        const docsExistsFalse = await payload.find({
          collection: 'json-fields',
          where: {
            json: { exists: false },
          },
        })
        const docsExistsTrue = await payload.find({
          collection: 'json-fields',
          where: {
            json: { exists: true },
          },
        })

        const existFalseIDs = docsExistsFalse.docs.map(({ id }) => id)
        const existTrueIDs = docsExistsTrue.docs.map(({ id }) => id)

        expect(existFalseIDs).toContain(nullJSON.id)
        expect(existTrueIDs).not.toContain(nullJSON.id)

        expect(existTrueIDs).toContain(hasJSON.id)
        expect(existFalseIDs).not.toContain(hasJSON.id)
      })

      it('exists should not return null values', async () => {
        const { id } = await payload.create({
          collection: 'select-fields',
          data: {
            select: 'one',
          },
        })

        const existsResult = await payload.find({
          collection: 'select-fields',
          where: {
            id: { equals: id },
            select: { exists: true },
          },
        })

        expect(existsResult.docs).toHaveLength(1)

        const existsFalseResult = await payload.find({
          collection: 'select-fields',
          where: {
            id: { equals: id },
            select: { exists: false },
          },
        })

        expect(existsFalseResult.docs).toHaveLength(0)

        await payload.update({
          id,
          collection: 'select-fields',
          data: {
            select: null,
          },
        })

        const existsTrueResult = await payload.find({
          collection: 'select-fields',
          where: {
            id: { equals: id },
            select: { exists: true },
          },
        })

        expect(existsTrueResult.docs).toHaveLength(0)

        const result = await payload.find({
          collection: 'select-fields',
          where: {
            id: { equals: id },
            select: { exists: false },
          },
        })

        expect(result.docs).toHaveLength(1)
      })

      it('should query nested numbers - in', async () => {
        const { docs } = await payload.find({
          collection: 'json-fields',
          where: {
            'json.value': { in: [1, 3] },
          },
        })

        const docIDs = docs.map(({ json }) => json.value)

        expect(docIDs).toContain(1)
        expect(docIDs).toContain(3)
        expect(docIDs).not.toContain(2)
      })

      it('should query nested numbers - not_in', async () => {
        const { docs } = await payload.find({
          collection: 'json-fields',
          where: {
            'json.value': { not_in: [1, 3] },
          },
        })

        const docIDs = docs.map(({ json }) => json.value)

        expect(docIDs).not.toContain(1)
        expect(docIDs).not.toContain(3)
        expect(docIDs).toContain(2)
      })

      it('should query nested strings as literals - in', async () => {
        const { docs } = await payload.find({
          collection: 'json-fields',
          where: {
            'json.foo': { in: ['foobar'] },
          },
        })

        const docIDs = docs.map(({ id }) => id)

        expect(docIDs).toContain(fooBar.id)
        expect(docIDs).not.toContain(bazBar.id)
      })

      it('should query nested strings as literals - not_in', async () => {
        const otherFoo = await payload.create({
          collection: 'json-fields',
          data: {
            json: { foo: 'bar', number: 10 },
          },
        })

        const { docs } = await payload.find({
          collection: 'json-fields',
          where: {
            'json.foo': { not_in: ['foobar'] },
          },
        })

        const docIDs = docs.map(({ id }) => id)

        expect(docIDs).not.toContain(fooBar.id)
        expect(docIDs).toContain(otherFoo.id)
      })

      it('should query nested mixed arrays with null literals - in', async () => {
        const stringValue = await payload.create({
          collection: 'json-fields',
          data: {
            json: { value: 'literal-value' },
          },
        })

        const { docs } = await payload.find({
          collection: 'json-fields',
          where: {
            'json.value': { in: [null, 1, 'literal-value'] },
          },
        })

        const docValues = docs.map(({ json }) => json.value)
        const docIDs = docs.map(({ id }) => id)

        expect(docValues).toContain(1)
        expect(docIDs).toContain(stringValue.id)
        expect(docValues).not.toContain(2)
      })

      it('should query nested numbers with multiple clauses - equals_and_in', async () => {
        const { docs } = await payload.find({
          collection: 'json-fields',
          where: {
            and: [
              {
                'json.isEven': { equals: true },
              },
              {
                // Tests odd -> even order and even -> odd order for better coverage.
                'json.value': { in: [1, 4, 2, 3] },
              },
            ],
          },
        })

        const docIDs = docs.map(({ json }) => json.value)

        expect(docIDs).not.toContain(1)
        expect(docIDs).toContain(2)
        expect(docIDs).not.toContain(3)
        expect(docIDs).toContain(4)
      })

      it('should query deeply', async () => {
        if (payload.db.name === 'sqlite') {
          return
        }

        const json_1 = await payload.create({
          collection: 'json-fields',
          data: {
            json: {
              array: [
                {
                  text: 'some-text',
                  object: {
                    text: 'deep-text',
                    array: [10],
                  },
                },
              ],
            },
          },
        })

        const { docs } = await payload.find({
          collection: 'json-fields',
          where: {
            and: [
              {
                'json.array.text': {
                  equals: 'some-text',
                },
              },
              {
                'json.array.object.text': {
                  equals: 'deep-text',
                },
              },
              {
                'json.array.object.array': {
                  in: [10, 20],
                },
              },
              {
                'json.array.object.array': {
                  exists: true,
                },
              },
              {
                'json.array.object.notexists': {
                  exists: false,
                },
              },
            ],
          },
        })

        expect(docs).toHaveLength(1)
        expect(docs[0].id).toBe(json_1.id)
      })

      it('should query 2-level nested object properties', async () => {
        const docId = '42'
        const collectionSlug = 'posts'

        const matchingDoc = await payload.create({
          collection: 'json-fields',
          data: {
            json: { doc: { value: docId, relationTo: collectionSlug } },
          },
        })

        // different ID, same relationTo — should NOT match the and query
        await payload.create({
          collection: 'json-fields',
          data: {
            json: { doc: { value: '99', relationTo: collectionSlug } },
          },
        })

        // same ID, different relationTo — should NOT match the and query
        await payload.create({
          collection: 'json-fields',
          data: {
            json: { doc: { value: docId, relationTo: 'other' } },
          },
        })

        const { docs: equalsDocs } = await payload.find({
          collection: 'json-fields',
          where: {
            'json.doc.value': { equals: docId },
          },
        })

        expect(equalsDocs.map(({ id }) => id)).toContain(matchingDoc.id)

        const { docs: existsDocs } = await payload.find({
          collection: 'json-fields',
          where: {
            'json.doc.value': { exists: true },
          },
        })

        expect(existsDocs.map(({ id }) => id)).toContain(matchingDoc.id)

        // mirrors the pattern from scheduled jobs frontend query:
        // where[and][2][input.doc.value][equals] = id
        // where[and][3][input.doc.relationTo][equals] = collectionSlug
        const { docs: andDocs } = await payload.find({
          collection: 'json-fields',
          where: {
            and: [
              { 'json.doc.value': { equals: docId } },
              { 'json.doc.relationTo': { equals: collectionSlug } },
            ],
          },
        })

        expect(andDocs).toHaveLength(1)
        expect(andDocs[0]?.id).toBe(matchingDoc.id)
      })

      it('should disallow unsafe query paths', async () => {
        await expect(
          payload.find({
            collection: 'json-fields',
            where: {
              'json.select from': { equals: 5 },
            },
          }),
        ).rejects.toBeTruthy()

        await expect(
          payload.find({
            collection: 'json-fields',
            where: {
              'json."unsafe"': { equals: 5 },
            },
          }),
        ).rejects.toBeTruthy()

        await expect(
          payload.find({
            collection: 'json-fields',
            where: {
              'json.(unsafe"': { equals: 5 },
            },
          }),
        ).rejects.toBeTruthy()

        await expect(
          payload.find({
            collection: 'json-fields',
            where: {
              'json.unsafe="': { equals: 5 },
            },
          }),
        ).rejects.toBeTruthy()
      })

      it('should disallow unsafe query values', { db: 'drizzle' }, async () => {
        await expect(
          payload.find({
            collection: 'json-fields',
            where: {
              'json.value': { equals: 'select(' },
            },
          }),
        ).rejects.toBeTruthy()

        await expect(
          payload.find({
            collection: 'json-fields',
            where: {
              'json.value': { equals: '"unsafe' },
            },
          }),
        ).rejects.toBeTruthy()

        await expect(
          payload.find({
            collection: 'json-fields',
            where: {
              'json.value': { equals: `'unsafe` },
            },
          }),
        ).rejects.toBeTruthy()

        await expect(
          payload.find({
            collection: 'json-fields',
            where: {
              'json.value': { equals: `unsafe\\` },
            },
          }),
        ).rejects.toBeTruthy()

        await expect(
          payload.find({
            collection: 'json-fields',
            where: {
              'json.value': { equals: `unsafe=` },
            },
          }),
        ).rejects.toBeTruthy()
      })

      it('should reject disallowed characters in JSON field path segments', async () => {
        // Path segments in JSON queries must only contain word characters.
        const badPaths = [
          "json.key'bad",
          'json.key"bad',
          'json.key;bad',
          'json.key(bad',
          'json.key)bad',
        ]

        for (const path of badPaths) {
          await expect(
            payload.find({
              collection: 'json-fields',
              where: {
                [path]: { equals: 'test' },
              },
            }),
          ).rejects.toBeTruthy()
        }
      })

      it('should accept valid path segments in JSON field queries', async () => {
        const result = await payload.find({
          collection: 'json-fields',
          where: {
            'json.valid_key': { equals: 'test' },
          },
        })

        expect(result.docs).toBeDefined()
      })
    })
  })

  describe('relationships', () => {
    it('should not crash if querying with empty in operator', async () => {
      const query = await payload.find({
        collection: 'relationship-fields',
        where: {
          'relationship.value': {
            in: [],
          },
        },
      })

      expect(query.docs).toBeDefined()
    })

    describe('querying', () => {
      const createdIDs: (number | string)[] = []

      afterEach(async () => {
        for (const id of createdIDs) {
          await payload.delete({ collection: 'relationship-fields', id })
        }
        createdIDs.length = 0
      })

      it('should query non-polymorphic hasMany - equals', async () => {
        // TODO: Remove this check once we implement exact array equality for SQL adapters
        // Currently only MongoDB supports array equals/not_equals on hasMany relationships
        if (payload.db.name !== 'mongoose') {
          return
        }

        const text1 = await payload.create({
          collection: 'text-fields',
          data: { text: 'Text 1' },
        })

        const text2 = await payload.create({
          collection: 'text-fields',
          data: { text: 'Text 2' },
        })

        const relDoc = await payload.create({
          collection: 'relationship-fields',
          data: {
            relationshipHasMany: [text1.id, text2.id],
            relationship: { relationTo: 'text-fields', value: text1.id },
          },
        })
        createdIDs.push(relDoc.id)

        // Query with exact array match [text1.id, text2.id]
        const result = await payload.find({
          collection: 'relationship-fields',
          where: {
            relationshipHasMany: {
              equals: [text1.id, text2.id],
            },
          },
        })

        expect(result.docs).toHaveLength(1)
        expect(result.docs[0]?.id).toBe(relDoc.id)

        // Verify that querying with subset [text1.id] returns no results (not exact match)
        const noMatchResult = await payload.find({
          collection: 'relationship-fields',
          where: {
            relationshipHasMany: {
              equals: [text1.id],
            },
          },
        })

        expect(noMatchResult.docs).toHaveLength(0)
      })

      it('should query polymorphic hasMany - equals', async () => {
        // TODO: Remove this check once we implement exact array equality for SQL adapters
        // Currently only MongoDB supports array equals/not_equals on hasMany relationships
        if (payload.db.name !== 'mongoose') {
          return
        }

        const text1 = await payload.create({
          collection: 'text-fields',
          data: { text: 'Text 1' },
        })

        // @ts-expect-error - items field typing issue
        const array1 = await payload.create({
          collection: 'array-fields',
          data: { items: [{ text: 'Array 1' }] },
        })

        const relDoc = await payload.create({
          collection: 'relationship-fields',
          data: {
            relationHasManyPolymorphic: [
              { relationTo: 'text-fields', value: text1.id },
              { relationTo: 'array-fields', value: array1.id },
            ],
            relationship: { relationTo: 'text-fields', value: text1.id },
          },
        })
        createdIDs.push(relDoc.id)

        // Query with exact array match [text-fields:text1, array-fields:array1]
        const result = await payload.find({
          collection: 'relationship-fields',
          where: {
            relationHasManyPolymorphic: {
              equals: [
                { relationTo: 'text-fields', value: text1.id },
                { relationTo: 'array-fields', value: array1.id },
              ],
            },
          },
        })

        expect(result.docs).toHaveLength(1)
        expect(result.docs[0]?.id).toBe(relDoc.id)

        // Verify that querying with subset [text-fields:text1] returns no results (not exact match)
        const noMatchResult = await payload.find({
          collection: 'relationship-fields',
          where: {
            relationHasManyPolymorphic: {
              equals: [{ relationTo: 'text-fields', value: text1.id }],
            },
          },
        })

        expect(noMatchResult.docs).toHaveLength(0)
      })

      it('should query non-polymorphic hasMany - not_equals', async () => {
        // TODO: Remove this check once we implement exact array equality for SQL adapters
        // Currently only MongoDB supports array equals/not_equals on hasMany relationships
        if (payload.db.name !== 'mongoose') {
          return
        }

        const text1 = await payload.create({
          collection: 'text-fields',
          data: { text: 'Text 1' },
        })

        const text2 = await payload.create({
          collection: 'text-fields',
          data: { text: 'Text 2' },
        })

        const text3 = await payload.create({
          collection: 'text-fields',
          data: { text: 'Text 3' },
        })

        const relDoc1 = await payload.create({
          collection: 'relationship-fields',
          data: {
            relationshipHasMany: [text1.id, text2.id],
            relationship: { relationTo: 'text-fields', value: text1.id },
          },
        })
        createdIDs.push(relDoc1.id)

        const relDoc2 = await payload.create({
          collection: 'relationship-fields',
          data: {
            relationshipHasMany: [text3.id],
            relationship: { relationTo: 'text-fields', value: text3.id },
          },
        })
        createdIDs.push(relDoc2.id)

        // Query with not_equals [text1.id, text2.id] should exclude relDoc1 and include relDoc2
        const result = await payload.find({
          collection: 'relationship-fields',
          where: {
            relationshipHasMany: {
              not_equals: [text1.id, text2.id],
            },
          },
        })

        const docIDs = result.docs.map((doc) => doc.id)

        expect(docIDs).toContain(relDoc2.id)
        expect(docIDs).not.toContain(relDoc1.id)

        // Query with not_equals [text3.id] should exclude relDoc2 and include relDoc1
        const noMatchResult = await payload.find({
          collection: 'relationship-fields',
          where: {
            relationshipHasMany: {
              not_equals: [text3.id],
            },
          },
        })

        const noMatchDocIDs = noMatchResult.docs.map((doc) => doc.id)

        expect(noMatchDocIDs).toContain(relDoc1.id)
        expect(noMatchDocIDs).not.toContain(relDoc2.id)
      })

      it('should query polymorphic hasMany - not_equals', async () => {
        // TODO: Remove this check once we implement exact array equality for SQL adapters
        // Currently only MongoDB supports array equals/not_equals on hasMany relationships
        if (payload.db.name !== 'mongoose') {
          return
        }

        const text1 = await payload.create({
          collection: 'text-fields',
          data: { text: 'Text 1' },
        })

        // @ts-expect-error - items field typing issue
        const array1 = await payload.create({
          collection: 'array-fields',
          data: { items: [{ text: 'Array 1' }] },
        })

        const text2 = await payload.create({
          collection: 'text-fields',
          data: { text: 'Text 2' },
        })

        const relDoc1 = await payload.create({
          collection: 'relationship-fields',
          data: {
            relationHasManyPolymorphic: [
              { relationTo: 'text-fields', value: text1.id },
              { relationTo: 'array-fields', value: array1.id },
            ],
            relationship: { relationTo: 'text-fields', value: text1.id },
          },
        })
        createdIDs.push(relDoc1.id)

        const relDoc2 = await payload.create({
          collection: 'relationship-fields',
          data: {
            relationHasManyPolymorphic: [{ relationTo: 'text-fields', value: text2.id }],
            relationship: { relationTo: 'text-fields', value: text2.id },
          },
        })
        createdIDs.push(relDoc2.id)

        // Query with not_equals [text-fields:text1, array-fields:array1] should exclude relDoc1 and include relDoc2
        const result = await payload.find({
          collection: 'relationship-fields',
          where: {
            relationHasManyPolymorphic: {
              not_equals: [
                { relationTo: 'text-fields', value: text1.id },
                { relationTo: 'array-fields', value: array1.id },
              ],
            },
          },
        })

        const docIDs = result.docs.map((doc) => doc.id)

        expect(docIDs).toContain(relDoc2.id)
        expect(docIDs).not.toContain(relDoc1.id)

        // Query with not_equals [text-fields:text2] should exclude relDoc2 and include relDoc1
        const noMatchResult = await payload.find({
          collection: 'relationship-fields',
          where: {
            relationHasManyPolymorphic: {
              not_equals: [{ relationTo: 'text-fields', value: text2.id }],
            },
          },
        })

        const noMatchDocIDs = noMatchResult.docs.map((doc) => doc.id)

        expect(noMatchDocIDs).toContain(relDoc1.id)
        expect(noMatchDocIDs).not.toContain(relDoc2.id)
      })

      it('should not throw when querying hasMany relationship with equals array', async () => {
        const text1 = await payload.create({
          collection: 'text-fields',
          data: { text: 'Text 1' },
        })

        const relDoc = await payload.create({
          collection: 'relationship-fields',
          data: {
            relationshipHasMany: [text1.id],
            relationship: { relationTo: 'text-fields', value: text1.id },
          },
        })
        createdIDs.push(relDoc.id)

        try {
          const equalsResult = await payload.find({
            collection: 'relationship-fields',
            where: {
              relationshipHasMany: {
                equals: [text1.id],
              },
            },
          })

          expect(equalsResult.docs.some((doc) => doc.id === relDoc.id)).toBe(true)

          const notEqualsResult = await payload.find({
            collection: 'relationship-fields',
            where: {
              relationshipHasMany: {
                not_equals: [text1.id],
              },
            },
          })

          expect(notEqualsResult.docs.some((doc) => doc.id === relDoc.id)).toBe(false)
        } finally {
          await payload.delete({ collection: 'text-fields', id: text1.id })
        }
      })

      it('should include docs with null relationship when using not_equals with array on non-hasMany field', async () => {
        // Only SQL adapters are affected - MongoDB handles NOT IN / NULL differently
        if (payload.db.name === 'mongoose') {
          return
        }

        const text1 = await payload.create({
          collection: 'text-fields',
          data: { text: 'Text 1' },
        })

        const text2 = await payload.create({
          collection: 'text-fields',
          data: { text: 'Text 2' },
        })

        // relDocWithNull has no relationshipDrawer set (null)
        const relDocWithNull = await payload.create({
          collection: 'relationship-fields',
          data: {
            relationship: { relationTo: 'text-fields', value: text1.id },
          },
        })
        createdIDs.push(relDocWithNull.id)

        try {
          // Querying not_equals: [text2.id] should include relDocWithNull because
          // its relationshipDrawer is null, which is "not equal to text2.id".
          // Without OR IS NULL in the SQL, NULL NOT IN (text2.id) evaluates to NULL
          // (not TRUE), so the document is incorrectly excluded.
          const result = await payload.find({
            collection: 'relationship-fields',
            where: {
              relationshipDrawer: {
                not_equals: [text2.id],
              },
            },
          })

          expect(result.docs.some((doc) => doc.id === relDocWithNull.id)).toBe(true)
        } finally {
          await payload.delete({ collection: 'text-fields', id: text1.id })
          await payload.delete({ collection: 'text-fields', id: text2.id })
        }
      })
    })
  })

  describe('clearable fields - exists', () => {
    it('exists should not return null values', async () => {
      const { id } = await payload.create({
        collection: 'select-fields',
        data: {
          select: 'one',
        },
      })

      const existsResult = await payload.find({
        collection: 'select-fields',
        where: {
          id: { equals: id },
          select: { exists: true },
        },
      })

      expect(existsResult.docs).toHaveLength(1)

      const existsFalseResult = await payload.find({
        collection: 'select-fields',
        where: {
          id: { equals: id },
          select: { exists: false },
        },
      })

      expect(existsFalseResult.docs).toHaveLength(0)

      await payload.update({
        id,
        collection: 'select-fields',
        data: {
          select: null,
        },
      })

      const existsTrueResult = await payload.find({
        collection: 'select-fields',
        where: {
          id: { equals: id },
          select: { exists: true },
        },
      })

      expect(existsTrueResult.docs).toHaveLength(0)

      const result = await payload.find({
        collection: 'select-fields',
        where: {
          id: { equals: id },
          select: { exists: false },
        },
      })

      expect(result.docs).toHaveLength(1)
    })
  })

  describe('Custom ID Nested', () => {
    const createdIDs: number[] = []

    afterEach(async () => {
      for (const id of createdIDs) {
        await payload.delete({
          collection: customIDNestedSlug,
          id,
        })
      }
      createdIDs.length = 0
    })

    it('should create document with numeric custom ID nested in tabs', async () => {
      const customID = 12345
      createdIDs.push(customID)

      const doc = await payload.create({
        collection: customIDNestedSlug,
        data: {
          id: customID,
          title: 'Test Document',
          description: 'Testing nested custom ID field',
        },
      })

      expect(doc.id).toBe(customID)
      expect(doc.title).toBe('Test Document')
    })

    it('should retrieve document by numeric custom ID', async () => {
      const customID = 67890
      createdIDs.push(customID)

      await payload.create({
        collection: customIDNestedSlug,
        data: {
          id: customID,
          title: 'Another Test',
        },
      })

      const retrieved = await payload.findByID({
        collection: customIDNestedSlug,
        id: customID,
      })

      expect(retrieved.id).toBe(customID)
      expect(retrieved.title).toBe('Another Test')
    })

    it('should update document with numeric custom ID', async () => {
      const customID = 99999
      createdIDs.push(customID)

      await payload.create({
        collection: customIDNestedSlug,
        data: {
          id: customID,
          title: 'Original Title',
        },
      })

      const updated = await payload.update({
        collection: customIDNestedSlug,
        id: customID,
        data: {
          title: 'Updated Title',
        },
      })

      expect(updated.id).toBe(customID)
      expect(updated.title).toBe('Updated Title')
    })
  })

  describe('date fields with timezones', () => {
    it('should filter configured calendar-day boundaries across databases', async () => {
      const documents = await Promise.all(
        [
          '2026-03-28T23:59:59.999Z',
          '2026-03-29T00:00:00.000Z',
          '2026-03-29T22:59:59.999Z',
          '2026-03-29T23:00:00.000Z',
          null,
        ].map((defaultWithTimezone) =>
          payload.create({
            collection: dateFieldsSlug,
            data: { ...dateDoc, defaultWithTimezone },
          }),
        ),
      )

      try {
        const documentIDs = new Set(documents.map(({ id }) => id))
        const findTestIDs = async ({
          operator,
          value,
        }: {
          operator:
            | 'equals'
            | 'greater_than'
            | 'greater_than_equal'
            | 'less_than'
            | 'less_than_equal'
            | 'not_equals'
          value: string
        }) => {
          const result = await payload.find({
            collection: dateFieldsSlug,
            where: { defaultWithTimezone: { [operator]: value } },
          })

          return result.docs.map(({ id }) => id).filter((id) => documentIDs.has(id))
        }

        const equalsIDs = await findTestIDs({ operator: 'equals', value: '2026-03-29' })

        expect(equalsIDs).toHaveLength(2)
        expect(equalsIDs).toEqual(expect.arrayContaining([documents[1]!.id, documents[2]!.id]))
        const notEqualsIDs = await findTestIDs({ operator: 'not_equals', value: '2026-03-29' })

        expect(notEqualsIDs).toHaveLength(3)
        expect(notEqualsIDs).toEqual(
          expect.arrayContaining([documents[0]!.id, documents[3]!.id, documents[4]!.id]),
        )
        const greaterThanEqualIDs = await findTestIDs({
          operator: 'greater_than_equal',
          value: '2026-03-29',
        })

        expect(greaterThanEqualIDs).toHaveLength(3)
        expect(greaterThanEqualIDs).toEqual(
          expect.arrayContaining(documents.slice(1, 4).map(({ id }) => id)),
        )
        expect(await findTestIDs({ operator: 'greater_than', value: '2026-03-29' })).toEqual([
          documents[3]!.id,
        ])
        expect(await findTestIDs({ operator: 'less_than', value: '2026-03-29' })).toEqual([
          documents[0]!.id,
        ])
        const lessThanEqualIDs = await findTestIDs({
          operator: 'less_than_equal',
          value: '2026-03-29',
        })

        expect(lessThanEqualIDs).toHaveLength(3)
        expect(lessThanEqualIDs).toEqual(
          expect.arrayContaining(documents.slice(0, 3).map(({ id }) => id)),
        )
        expect(
          await findTestIDs({ operator: 'equals', value: '2026-03-29T00:00:00.000Z' }),
        ).toEqual([documents[1]!.id])
      } finally {
        await Promise.all(
          documents.map(({ id }) => payload.delete({ collection: dateFieldsSlug, id })),
        )
      }
    })

    it('should apply every date-only operator on the same path', async () => {
      const documents = await Promise.all(
        ['2027-04-30T12:00:00.000Z', '2027-05-15T12:00:00.000Z', '2027-06-15T12:00:00.000Z'].map(
          (value) =>
            payload.create({
              collection: dateFieldsSlug,
              data: { ...dateDoc, default: value },
            }),
        ),
      )

      try {
        const documentIDs = new Set(documents.map(({ id }) => id))
        const findTestIDs = async (where: Where) => {
          const result = await payload.find({ collection: dateFieldsSlug, limit: 0, where })

          return result.docs.map(({ id }) => id).filter((id) => documentIDs.has(id))
        }

        expect(
          await findTestIDs({
            default: { greater_than_equal: '2027-05-01', less_than_equal: '2027-05-31' },
          }),
        ).toEqual([documents[1]!.id])
        expect(
          await findTestIDs({
            default: { less_than_equal: '2027-05-31', greater_than_equal: '2027-05-01' },
          }),
        ).toEqual([documents[1]!.id])
      } finally {
        await Promise.all(
          documents.map(({ id }) => payload.delete({ collection: dateFieldsSlug, id })),
        )
      }
    })

    it('should apply every date-only operator on the same path inside blocks', async () => {
      const documents = await Promise.all(
        ['2027-04-30T12:00:00.000Z', '2027-05-15T12:00:00.000Z', '2027-06-15T12:00:00.000Z'].map(
          (date) =>
            payload.create({
              collection: dateFieldsSlug,
              data: { ...dateDoc, timezoneBlocks: [{ blockType: 'dateBlock', date }] },
            }),
        ),
      )

      try {
        const where: Where = {
          and: [
            { id: { in: documents.map(({ id }) => id) } },
            {
              'timezoneBlocks.date': {
                greater_than_equal: '2027-05-01',
                less_than_equal: '2027-05-31',
              },
            },
          ],
        }
        const result = await payload.find({ collection: dateFieldsSlug, where })

        expect(result.docs.map(({ id }) => id)).toEqual([documents[1]!.id])
        expect((await payload.count({ collection: dateFieldsSlug, where })).totalDocs).toEqual(1)
      } finally {
        await Promise.all(
          documents.map(({ id }) => payload.delete({ collection: dateFieldsSlug, id })),
        )
      }
    })

    it('should use the sole supported timezone for calendar-day boundaries', () => {
      const comparison = getDateOnlyComparison({
        config: payload.config,
        field: {
          name: 'singletonTimezone',
          type: 'date',
          timezone: {
            defaultTimezone: 'America/New_York',
            supportedTimezones: [{ label: 'London', value: 'Europe/London' }],
          },
        } as FlattenedField,
        operator: 'equals',
        value: '2026-03-29',
      })

      expect(comparison?.constraints.map(({ value }) => value.toISOString())).toEqual([
        '2026-03-29T00:00:00.000Z',
        '2026-03-29T23:00:00.000Z',
      ])

      const earlyDateComparison = getDateOnlyComparison({
        config: payload.config,
        field: { name: 'earlyDate', type: 'date' } as FlattenedField,
        operator: 'equals',
        value: '0001-01-01',
      })

      expect(earlyDateComparison?.constraints.map(({ value }) => value.toISOString())).toEqual([
        '0001-01-01T00:00:00.000Z',
        '0001-01-02T00:00:00.000Z',
      ])
    })

    it('should create document with UTC offset timezone', async () => {
      const doc = await payload.create({
        collection: dateFieldsSlug,
        data: {
          ...dateDoc,
          dateWithOffsetTimezone: '2027-08-12T04:30:00.000Z',
          dateWithOffsetTimezone_tz: '+05:30',
        },
        draft: true,
      })

      expect(doc.dateWithOffsetTimezone).toEqual('2027-08-12T04:30:00.000Z')
      expect(doc.dateWithOffsetTimezone_tz).toEqual('+05:30')
    })

    it('should update timezone from IANA to offset', async () => {
      const doc = await payload.create({
        collection: dateFieldsSlug,
        data: {
          ...dateDoc,
          dateWithMixedTimezones: '2027-08-12T14:00:00.000Z',
          dateWithMixedTimezones_tz: 'America/New_York',
        },
        draft: true,
      })

      expect(doc.dateWithMixedTimezones_tz).toEqual('America/New_York')

      const updated = await payload.update({
        id: doc.id,
        collection: dateFieldsSlug,
        data: {
          dateWithMixedTimezones_tz: '+05:30',
        },
      })

      expect(updated.dateWithMixedTimezones_tz).toEqual('+05:30')
    })

    it('should query documents by timezone field', async () => {
      await payload.create({
        collection: dateFieldsSlug,
        data: {
          ...dateDoc,
          dateWithOffsetTimezone: '2027-08-12T04:30:00.000Z',
          dateWithOffsetTimezone_tz: '+05:30',
        },
        draft: true,
      })

      await payload.create({
        collection: dateFieldsSlug,
        data: {
          ...dateDoc,
          dateWithOffsetTimezone: '2027-08-12T08:00:00.000Z',
          dateWithOffsetTimezone_tz: '-08:00',
        },
        draft: true,
      })

      const indiaTimezoneResults = await payload.find({
        collection: dateFieldsSlug,
        where: {
          dateWithOffsetTimezone_tz: {
            equals: '+05:30',
          },
        },
      })

      expect(indiaTimezoneResults.docs.length).toBeGreaterThanOrEqual(1)
      expect(
        indiaTimezoneResults.docs.every((doc) => doc.dateWithOffsetTimezone_tz === '+05:30'),
      ).toBe(true)
    })

    it('should store mixed IANA and offset timezones correctly', async () => {
      const doc = await payload.create({
        collection: dateFieldsSlug,
        data: {
          ...dateDoc,
          dateWithMixedTimezones: '2027-08-12T14:00:00.000Z',
          dateWithMixedTimezones_tz: 'America/New_York',
        },
        draft: true,
      })

      expect(doc.dateWithMixedTimezones_tz).toEqual('America/New_York')

      // Create another doc with offset timezone
      const doc2 = await payload.create({
        collection: dateFieldsSlug,
        data: {
          ...dateDoc,
          dateWithMixedTimezones: '2027-08-12T04:30:00.000Z',
          dateWithMixedTimezones_tz: '+05:30',
        },
        draft: true,
      })

      expect(doc2.dateWithMixedTimezones_tz).toEqual('+05:30')
    })

    it('should handle different offset formats consistently', async () => {
      // Test HH:mm format
      const doc1 = await payload.create({
        collection: dateFieldsSlug,
        data: {
          ...dateDoc,
          dateWithOffsetTimezone: '2027-08-12T04:30:00.000Z',
          dateWithOffsetTimezone_tz: '+05:30',
        },
        draft: true,
      })

      expect(doc1.dateWithOffsetTimezone_tz).toEqual('+05:30')

      // Test negative offset
      const doc2 = await payload.create({
        collection: dateFieldsSlug,
        data: {
          ...dateDoc,
          dateWithOffsetTimezone: '2027-08-12T16:00:00.000Z',
          dateWithOffsetTimezone_tz: '-08:00',
        },
        draft: true,
      })

      expect(doc2.dateWithOffsetTimezone_tz).toEqual('-08:00')

      // Test zero offset
      const doc3 = await payload.create({
        collection: dateFieldsSlug,
        data: {
          ...dateDoc,
          dateWithOffsetTimezone: '2027-08-12T10:00:00.000Z',
          dateWithOffsetTimezone_tz: '+00:00',
        },
        draft: true,
      })

      expect(doc3.dateWithOffsetTimezone_tz).toEqual('+00:00')
    })

    describe('GraphQL timezone operations', () => {
      // Note: GraphQL enums serialize to their NAME (e.g., '_TZOFFSET_PLUS_05_30'), not their VALUE (e.g., '+05:30')
      // This is standard GraphQL behavior. UTC offsets are transformed to GraphQL-safe names:
      // +05:30 → _TZOFFSET_PLUS_05_30, -08:00 → _TZOFFSET_MINUS_08_00, America/New_York → America_New_York

      it('should read UTC offset timezone via GraphQL query', async () => {
        const doc = await payload.create({
          collection: dateFieldsSlug,
          data: {
            ...dateDoc,
            dateWithOffsetTimezone: '2027-08-12T04:30:00.000Z',
            dateWithOffsetTimezone_tz: '+05:30',
          },
          draft: true,
        })

        const query = `
          query {
            DateField(id: ${typeof doc.id === 'string' ? `"${doc.id}"` : doc.id}) {
              dateWithOffsetTimezone
              dateWithOffsetTimezone_tz
            }
          }
        `

        const response = await restClient.GRAPHQL_POST({ body: JSON.stringify({ query }) })
        const result = await response.json()

        if (result.errors) {
          console.error('GraphQL errors:', JSON.stringify(result.errors, null, 2))
        }
        expect(result.errors).toBeUndefined()
        expect(result.data.DateField.dateWithOffsetTimezone).toEqual('2027-08-12T04:30:00.000Z')
        // GraphQL returns enum NAME, not VALUE
        expect(result.data.DateField.dateWithOffsetTimezone_tz).toEqual('_TZOFFSET_PLUS_05_30')
      })

      it('should read negative UTC offset timezone via GraphQL query', async () => {
        const doc = await payload.create({
          collection: dateFieldsSlug,
          data: {
            ...dateDoc,
            dateWithOffsetTimezone: '2027-08-12T16:00:00.000Z',
            dateWithOffsetTimezone_tz: '-08:00',
          },
          draft: true,
        })

        const query = `
          query {
            DateField(id: ${typeof doc.id === 'string' ? `"${doc.id}"` : doc.id}) {
              dateWithOffsetTimezone_tz
            }
          }
        `

        const response = await restClient.GRAPHQL_POST({ body: JSON.stringify({ query }) })
        const result = await response.json()

        expect(result.errors).toBeUndefined()
        expect(result.data.DateField.dateWithOffsetTimezone_tz).toEqual('_TZOFFSET_MINUS_08_00')
      })

      it('should read mixed IANA and offset timezones via GraphQL query', async () => {
        const doc = await payload.create({
          collection: dateFieldsSlug,
          data: {
            ...dateDoc,
            dateWithMixedTimezones: '2027-08-12T14:00:00.000Z',
            dateWithMixedTimezones_tz: 'America/New_York',
          },
          draft: true,
        })

        const query = `
          query {
            DateField(id: ${typeof doc.id === 'string' ? `"${doc.id}"` : doc.id}) {
              dateWithMixedTimezones
              dateWithMixedTimezones_tz
            }
          }
        `

        const response = await restClient.GRAPHQL_POST({ body: JSON.stringify({ query }) })
        const result = await response.json()

        expect(result.errors).toBeUndefined()
        // GraphQL returns enum NAME (America_New_York), not VALUE (America/New_York)
        expect(result.data.DateField.dateWithMixedTimezones_tz).toEqual('America_New_York')
      })

      it('should create document with UTC offset timezone via GraphQL mutation', async () => {
        const mutation = `
          mutation {
            createDateField(
              data: {
                default: "2027-08-12T10:00:00.000Z",
                dayAndTimeWithTimezone: "2027-08-12T01:00:00.000Z",
                dayAndTimeWithTimezone_tz: Asia_Tokyo,
                dayAndTimeWithTimezoneRequired_tz: America_New_York,
                dateWithOffsetTimezone: "2027-08-12T04:30:00.000Z",
                dateWithOffsetTimezone_tz: _TZOFFSET_PLUS_05_30
              }
            ) {
              id
              dateWithOffsetTimezone
              dateWithOffsetTimezone_tz
            }
          }
        `

        const response = await restClient.GRAPHQL_POST({
          body: JSON.stringify({ query: mutation }),
        })
        const result = await response.json()

        if (result.errors) {
          console.error('GraphQL errors:', JSON.stringify(result.errors, null, 2))
        }
        expect(result.errors).toBeUndefined()
        expect(result.data.createDateField.dateWithOffsetTimezone_tz).toEqual(
          '_TZOFFSET_PLUS_05_30',
        )
      })

      it('should create document with negative UTC offset via GraphQL mutation', async () => {
        const mutation = `
          mutation {
            createDateField(
              data: {
                default: "2027-08-12T10:00:00.000Z",
                dayAndTimeWithTimezone: "2027-08-12T01:00:00.000Z",
                dayAndTimeWithTimezone_tz: Asia_Tokyo,
                dayAndTimeWithTimezoneRequired_tz: America_New_York,
                dateWithOffsetTimezone: "2027-08-12T16:00:00.000Z",
                dateWithOffsetTimezone_tz: _TZOFFSET_MINUS_08_00
              }
            ) {
              id
              dateWithOffsetTimezone_tz
            }
          }
        `

        const response = await restClient.GRAPHQL_POST({
          body: JSON.stringify({ query: mutation }),
        })
        const result = await response.json()

        if (result.errors) {
          console.error('GraphQL errors:', JSON.stringify(result.errors, null, 2))
        }
        expect(result.errors).toBeUndefined()
        expect(result.data.createDateField.dateWithOffsetTimezone_tz).toEqual(
          '_TZOFFSET_MINUS_08_00',
        )
      })

      it('should update timezone from one offset to another via GraphQL mutation', async () => {
        const doc = await payload.create({
          collection: dateFieldsSlug,
          data: {
            ...dateDoc,
            dateWithOffsetTimezone: '2027-08-12T04:30:00.000Z',
            dateWithOffsetTimezone_tz: '+05:30',
          },
          draft: true,
        })

        const mutation = `
          mutation {
            updateDateField(
              id: ${typeof doc.id === 'string' ? `"${doc.id}"` : doc.id},
              data: {
                dateWithOffsetTimezone_tz: _TZOFFSET_MINUS_08_00
              }
            ) {
              dateWithOffsetTimezone_tz
            }
          }
        `

        const response = await restClient.GRAPHQL_POST({
          body: JSON.stringify({ query: mutation }),
        })
        const result = await response.json()

        expect(result.errors).toBeUndefined()
        expect(result.data.updateDateField.dateWithOffsetTimezone_tz).toEqual(
          '_TZOFFSET_MINUS_08_00',
        )
      })

      it('should update mixed timezone field from IANA to offset via GraphQL mutation', async () => {
        const doc = await payload.create({
          collection: dateFieldsSlug,
          data: {
            ...dateDoc,
            dateWithMixedTimezones: '2027-08-12T14:00:00.000Z',
            dateWithMixedTimezones_tz: 'America/New_York',
          },
        })

        const mutation = `
          mutation {
            updateDateField(
              id: ${typeof doc.id === 'string' ? `"${doc.id}"` : doc.id},
              data: {
                dateWithMixedTimezones_tz: _TZOFFSET_PLUS_05_30
              }
            ) {
              dateWithMixedTimezones_tz
            }
          }
        `

        const response = await restClient.GRAPHQL_POST({
          body: JSON.stringify({ query: mutation }),
        })
        const result = await response.json()

        expect(result.errors).toBeUndefined()
        expect(result.data.updateDateField.dateWithMixedTimezones_tz).toEqual(
          '_TZOFFSET_PLUS_05_30',
        )
      })

      it('should update mixed timezone field from offset to IANA via GraphQL mutation', async () => {
        const doc = await payload.create({
          collection: dateFieldsSlug,
          data: {
            ...dateDoc,
            dateWithMixedTimezones: '2027-08-12T04:30:00.000Z',
            dateWithMixedTimezones_tz: '+05:30',
          },
          draft: true,
        })

        const mutation = `
          mutation {
            updateDateField(
              id: ${typeof doc.id === 'string' ? `"${doc.id}"` : doc.id},
              data: {
                dateWithMixedTimezones_tz: America_New_York
              }
            ) {
              dateWithMixedTimezones_tz
            }
          }
        `

        const response = await restClient.GRAPHQL_POST({
          body: JSON.stringify({ query: mutation }),
        })
        const result = await response.json()

        expect(result.errors).toBeUndefined()
        expect(result.data.updateDateField.dateWithMixedTimezones_tz).toEqual('America_New_York')
      })

      it('should query documents by offset timezone field via GraphQL', async () => {
        // Create documents with different timezones
        await payload.create({
          collection: dateFieldsSlug,
          data: {
            ...dateDoc,
            dateWithOffsetTimezone: '2027-08-12T04:30:00.000Z',
            dateWithOffsetTimezone_tz: '+05:30',
          },
          draft: true,
        })

        await payload.create({
          collection: dateFieldsSlug,
          data: {
            ...dateDoc,
            dateWithOffsetTimezone: '2027-08-12T16:00:00.000Z',
            dateWithOffsetTimezone_tz: '-08:00',
          },
          draft: true,
        })

        const query = `
          query {
            DateFields(where: { dateWithOffsetTimezone_tz: { equals: _TZOFFSET_PLUS_05_30 } }) {
              docs {
                dateWithOffsetTimezone_tz
              }
            }
          }
        `

        const response = await restClient.GRAPHQL_POST({ body: JSON.stringify({ query }) })
        const result = await response.json()

        expect(result.errors).toBeUndefined()
        expect(result.data.DateFields.docs.length).toBeGreaterThanOrEqual(1)
        expect(
          result.data.DateFields.docs.every(
            (doc: { dateWithOffsetTimezone_tz: string }) =>
              doc.dateWithOffsetTimezone_tz === '_TZOFFSET_PLUS_05_30',
          ),
        ).toBe(true)
      })

      it('should handle UTC+00:00 offset via GraphQL', async () => {
        const mutation = `
          mutation {
            createDateField(
              data: {
                default: "2027-08-12T10:00:00.000Z",
                dayAndTimeWithTimezone: "2027-08-12T01:00:00.000Z",
                dayAndTimeWithTimezone_tz: Asia_Tokyo,
                dayAndTimeWithTimezoneRequired_tz: America_New_York,
                dateWithOffsetTimezone: "2027-08-12T10:00:00.000Z",
                dateWithOffsetTimezone_tz: _TZOFFSET_PLUS_00_00
              }
            ) {
              id
              dateWithOffsetTimezone_tz
            }
          }
        `

        const response = await restClient.GRAPHQL_POST({
          body: JSON.stringify({ query: mutation }),
        })
        const result = await response.json()

        if (result.errors) {
          console.error('GraphQL errors:', JSON.stringify(result.errors, null, 2))
        }
        expect(result.errors).toBeUndefined()
        expect(result.data.createDateField.dateWithOffsetTimezone_tz).toEqual(
          '_TZOFFSET_PLUS_00_00',
        )
      })
    })

    it('should apply timezone override function to customize the field', async () => {
      // The dateWithTimezoneWithDisabledColumns field has an override that sets disableListColumn: true
      // We can verify this by checking the collection config has the modified field
      const dateCollection = payload.collections[dateFieldsSlug]
      const fields = dateCollection.config.flattenedFields

      const timezoneField = fields.find((f) => f.name === 'dateWithTimezoneWithDisabledColumns_tz')
      expect(timezoneField).toBeDefined()
      expect(timezoneField?.type).toEqual('select')
      expect(timezoneField?.admin?.disableListColumn).toBe(true)
      expect(timezoneField?.admin?.description).toEqual(
        'This timezone field was customized via override',
      )

      // Also verify it still works for creating/storing data
      const doc = await payload.create({
        collection: dateFieldsSlug,
        data: {
          ...dateDoc,
          dateWithTimezoneWithDisabledColumns: '2027-08-12T10:00:00.000Z',
          dateWithTimezoneWithDisabledColumns_tz: 'America/New_York',
        },
        draft: true,
      })

      expect(doc.dateWithTimezoneWithDisabledColumns_tz).toEqual('America/New_York')
    })

    it('should generate timezone field label from parent date field label', () => {
      const dateCollection = payload.collections[dateFieldsSlug]
      const fields = dateCollection.config.flattenedFields

      // Field with no explicit label - should use toWords(name) for timezone label
      const defaultTzField = fields.find((f) => f.name === 'defaultWithTimezone_tz')
      expect(defaultTzField?.label).toEqual('Default With Timezone Tz')

      // Field with disableListColumn override - label should still be generated
      const disabledColumnsTzField = fields.find(
        (f) => f.name === 'dateWithTimezoneWithDisabledColumns_tz',
      )
      expect(disabledColumnsTzField?.label).toEqual('Date With Timezone With Disabled Columns Tz')
    })

    it('should not silently default timezone to UTC when no defaultTimezone is configured', async () => {
      const { dateWithTimezoneNoDefault_tz: _, ...dataWithoutNoDefaultTz } = dateDoc

      const doc = await payload.create({
        collection: dateFieldsSlug,
        data: {
          ...dataWithoutNoDefaultTz,
          dateWithTimezoneNoDefault: '2027-08-12T14:00:00.000Z',
        },
        draft: true,
      })

      expect(doc.dateWithTimezoneNoDefault_tz).toBeFalsy()
    })

    it('should use configured defaultTimezone when set', async () => {
      const { dateWithMixedTimezones_tz: _, ...dataWithoutMixedTz } = dateDoc

      const doc = await payload.create({
        collection: dateFieldsSlug,
        data: {
          ...dataWithoutMixedTz,
          dateWithMixedTimezones: '2027-08-12T14:00:00.000Z',
        },
        draft: true,
      })

      expect(doc.dateWithMixedTimezones_tz).toEqual('America/New_York')
    })
  })

  describe('slug field', () => {
    const created: (number | string)[] = []

    afterEach(async () => {
      while (created.length) {
        await payload.delete({ collection: slugFieldAutosaveSlug, id: created.pop()! })
      }
    })

    it('should leave the slug absent when creating a draft with no source value', async () => {
      const doc = await payload.create({
        collection: slugFieldAutosaveSlug,
        draft: true,
        data: { _status: 'draft' },
      })
      created.push(doc.id)

      // Mongo leaves the field unset, Postgres stores NULL — neither is an empty string.
      expect(doc.slug ?? null).toBeNull()
    })

    it('should leave the slug absent when creating a draft with an empty source value', async () => {
      const doc = await payload.create({
        collection: slugFieldAutosaveSlug,
        draft: true,
        data: { _status: 'draft', title: '' },
      })
      created.push(doc.id)

      // Mongo leaves the field unset, Postgres stores NULL — neither is an empty string.
      expect(doc.slug ?? null).toBeNull()
    })

    it('should leave the slug absent when a custom slugify returns an empty string', async () => {
      const doc = await payload.create({
        collection: slugFieldAutosaveSlug,
        draft: true,
        data: { _status: 'draft', title: '' },
      })
      created.push(doc.id)

      expect(doc.customSlugify ?? null).toBeNull()
    })

    it('should allow multiple source-less drafts to coexist under the unique index', async () => {
      const first = await payload.create({
        collection: slugFieldAutosaveSlug,
        draft: true,
        data: { _status: 'draft', title: '' },
      })
      created.push(first.id)

      const second = await payload.create({
        collection: slugFieldAutosaveSlug,
        draft: true,
        data: { _status: 'draft', title: '' },
      })
      created.push(second.id)

      expect(first.slug ?? null).toBeNull()
      expect(second.slug ?? null).toBeNull()
    })

    it('should keep the slug absent when updating source-less drafts', async () => {
      const first = await payload.create({
        collection: slugFieldAutosaveSlug,
        draft: true,
        data: { _status: 'draft', title: '' },
      })
      created.push(first.id)

      const second = await payload.create({
        collection: slugFieldAutosaveSlug,
        draft: true,
        data: { _status: 'draft', title: '' },
      })
      created.push(second.id)

      // Autosave keeps re-saving the still-empty draft. The update path must leave the slug absent
      // too — writing `null` here would collide on Mongo, whose sparse index does include `null`.
      const updatedFirst = await payload.update({
        collection: slugFieldAutosaveSlug,
        id: first.id,
        draft: true,
        data: { _status: 'draft', title: '' },
      })

      const updatedSecond = await payload.update({
        collection: slugFieldAutosaveSlug,
        id: second.id,
        draft: true,
        data: { _status: 'draft', title: '' },
      })

      expect(updatedFirst.slug ?? null).toBeNull()
      expect(updatedSecond.slug ?? null).toBeNull()
    })

    it('should still generate a slug from the source field on create', async () => {
      const doc = await payload.create({
        collection: slugFieldAutosaveSlug,
        draft: true,
        data: { _status: 'draft', title: 'My First Post' },
      })
      created.push(doc.id)

      expect(doc.slug).toBe('my-first-post')
    })

    it('should keep a user-provided slug on create', async () => {
      const doc = await payload.create({
        collection: slugFieldAutosaveSlug,
        draft: true,
        data: { _status: 'draft', title: 'My First Post', slug: 'custom-slug' },
      })
      created.push(doc.id)

      expect(doc.slug).toBe('custom-slug')
    })
  })

  describe('slug', () => {
    it('should generate a required slug on create when none is provided', async () => {
      const doc = await payload.create({
        collection: slugFieldsSlug,
        data: { title: 'Generated Slug Title' },
      })

      expect(doc.slug).toBe('generated-slug-title')
      expect(doc.customSlugify).toBe('GENERATED SLUG TITLE')

      await payload.delete({ collection: slugFieldsSlug, id: doc.id })
    })
  })
})
