import { expect } from 'vitest'

import { test } from '../__helpers/int/vitest.js'
import { relationshipFieldsSlug, textFieldsSlug } from './slugs.js'

test.suite('Related hidden field queries', { config: './config.ts' }, () => {
  test('should query a hidden field through a relationship when access is overridden', async ({
    payload,
  }) => {
    const author = await payload.create({
      collection: 'users',
      data: {
        email: 'hidden-rel@example.com',
        password: 'test',
      },
      overrideAccess: true,
    })

    const textDoc = await payload.create({
      collection: textFieldsSlug,
      data: {
        text: 'related hidden query',
      },
      overrideAccess: true,
    })

    const doc = await payload.create({
      collection: relationshipFieldsSlug,
      data: {
        relationWithDynamicDefault: author.id,
        relationship: {
          relationTo: textFieldsSlug,
          value: textDoc.id,
        },
        text: 'related hidden query',
      },
      overrideAccess: true,
    })

    const result = await payload.find({
      collection: relationshipFieldsSlug,
      overrideAccess: true,
      where: {
        and: [
          {
            id: {
              equals: doc.id,
            },
          },
          {
            'relationWithDynamicDefault.hash': {
              exists: true,
            },
          },
        ],
      },
    })

    expect(result.docs).toHaveLength(1)
    expect(result.docs[0]?.id).toBe(doc.id)

    const missing = await payload.find({
      collection: relationshipFieldsSlug,
      overrideAccess: true,
      where: {
        and: [
          {
            id: {
              equals: doc.id,
            },
          },
          {
            'relationWithDynamicDefault.hash': {
              exists: false,
            },
          },
        ],
      },
    })

    expect(missing.docs).toHaveLength(0)
  })
})
