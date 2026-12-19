import type { Payload } from 'payload'

import { fileURLToPath } from 'node:url'
import path from 'path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { initPayloadInt } from '../__helpers/shared/initPayloadInt.js'
import { relationshipFieldsSlug, textFieldsSlug } from './slugs.js'

let payload: Payload

const filename = fileURLToPath(import.meta.url)
const dirname = path.dirname(filename)

describe('Related hidden field queries', () => {
  beforeAll(async () => {
    ;({ payload } = await initPayloadInt(dirname))
  })

  afterAll(async () => {
    await payload.destroy()
  })

  it('should query a hidden field through a relationship when access is overridden', async () => {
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
