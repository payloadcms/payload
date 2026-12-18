import type { Payload } from 'payload'

import { fileURLToPath } from 'node:url'
import path from 'path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { initPayloadInt } from '../__helpers/shared/initPayloadInt.js'
import { defaultLocale, localizedDateFieldsSlug, spanishLocale } from './shared.js'

let payload: Payload

const filename = fileURLToPath(import.meta.url)
const dirname = path.dirname(filename)

describe('Localization falsy fallback', () => {
  beforeAll(async () => {
    ;({ payload } = await initPayloadInt(dirname))
  })

  afterAll(async () => {
    await payload.destroy()
  })

  it('should fall back to 0 and false from the default locale', async () => {
    const created = await payload.create({
      collection: localizedDateFieldsSlug,
      data: {
        active: false,
        count: 0,
      },
      locale: defaultLocale,
      overrideAccess: true,
    })

    const spanish = await payload.findByID({
      id: created.id,
      collection: localizedDateFieldsSlug,
      fallbackLocale: defaultLocale,
      locale: spanishLocale,
      overrideAccess: true,
    })

    expect(spanish.count).toBe(0)
    expect(spanish.active).toBe(false)
  })
})
