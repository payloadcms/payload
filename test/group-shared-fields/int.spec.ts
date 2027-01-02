import type { MongooseAdapter } from '@payloadcms/db-mongodb'
import type { Field } from 'payload'

import { expect } from 'vitest'

import { test } from '../__helpers/int/vitest.js'
import { peopleSlug } from './shared.js'

const fieldNames = (fields: Field[]): string[] =>
  fields.flatMap((field) => ('name' in field ? [field.name] : []))

test.suite('group shared fields', { config: './config.ts', db: 'mongo' }, () => {
  test('should keep a group from inheriting an array row id when both reuse the same fields array', ({
    payload,
  }) => {
    const collectionFields = payload.collections[peopleSlug]!.config.fields
    const addressField = collectionFields.find(
      (field) => 'name' in field && field.name === 'address',
    )
    const additionalAddressesField = collectionFields.find(
      (field) => 'name' in field && field.name === 'addressesAdditional',
    )

    expect(addressField && 'fields' in addressField ? fieldNames(addressField.fields) : []).toEqual(
      ['countryCode'],
    )
    expect(
      additionalAddressesField && 'fields' in additionalAddressesField
        ? fieldNames(additionalAddressesField.fields)
        : [],
    ).toEqual(['countryCode', 'id'])
  })

  test('should not map a nested group id onto the MongoDB _id path', ({ payload }) => {
    const model = (payload.db as unknown as MongooseAdapter).collections[peopleSlug]

    if (!model) {
      throw new Error(`Expected a compiled model for ${peopleSlug}.`)
    }

    const addressPath = model.schema.path('address') as {
      schema?: { path: (name: string) => unknown }
    }

    expect(addressPath.schema?.path('countryCode')).toBeDefined()
    expect(addressPath.schema?.path('_id')).toBeUndefined()
  })

  test('should create a document when a group shares its fields array with an array field', async ({
    payload,
  }) => {
    const doc = await payload.create({
      collection: peopleSlug,
      data: {
        address: {
          countryCode: 'AM',
        },
      },
      overrideAccess: true,
    })

    expect(doc.address?.countryCode).toBe('AM')
  })
})
