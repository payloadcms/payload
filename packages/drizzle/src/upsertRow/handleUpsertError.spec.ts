import { ValidationError } from 'payload'
import { describe, expect, it } from 'vitest'

import type { DrizzleAdapter } from '../types.js'

import { handleUpsertError } from './handleUpsertError.js'

const adapter = { fieldConstraints: {} } as unknown as DrizzleAdapter

describe('handleUpsertError', () => {
  it('preserves the failing sub-table name on the ValidationError', async () => {
    const pgError = {
      code: '23505',
      constraint: 'ultrasonic_avail_country_pkey',
      detail: 'Key (id)=(6a27e2a63f4b64567370f595) already exists.',
    }

    const thrown = handleUpsertError({
      adapter,
      collectionSlug: 'ultrasonic',
      data: {},
      error: pgError,
      tableName: 'ultrasonic_avail_country',
    })

    await expect(thrown).rejects.toBeInstanceOf(ValidationError)
    const validationError = await thrown.catch((error: unknown) => error)
    if (!(validationError instanceof ValidationError)) {
      throw validationError
    }

    const fieldError = validationError.data.errors[0]!
    expect(fieldError.path).toBe('id')
    expect(fieldError.tableName).toBe('ultrasonic_avail_country')
  })

  it('re-throws non unique-constraint errors unchanged', async () => {
    const otherError = new Error('some other db error')

    await expect(
      handleUpsertError({
        adapter,
        collectionSlug: 'ultrasonic',
        data: {},
        error: otherError,
        tableName: 'ultrasonic_avail_country',
      }),
    ).rejects.toBe(otherError)
  })
})
