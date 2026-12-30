import { describe, expect, it, vi } from 'vitest'

import { APIError } from './APIError.js'
import { Forbidden } from './Forbidden.js'
import { NotFound } from './NotFound.js'
import { ValidationError } from './ValidationError.js'

// A production build can bundle more than one copy of `payload` (e.g. Next.js API routes and
// server actions), so errors thrown by one copy are checked against classes from another.
async function importOtherCopy() {
  vi.resetModules()
  const [api, forbidden, validation] = await Promise.all([
    import('./APIError.js'),
    import('./Forbidden.js'),
    import('./ValidationError.js'),
  ])
  return {
    APIError: api.APIError,
    Forbidden: forbidden.Forbidden,
    ValidationError: validation.ValidationError,
  }
}

describe('APIError instanceof', () => {
  it('matches errors from another copy of the error classes', async () => {
    const other = await importOtherCopy()
    expect(other.Forbidden).not.toBe(Forbidden)

    const forbidden = new other.Forbidden()
    expect(forbidden instanceof Forbidden).toBe(true)
    expect(forbidden instanceof APIError).toBe(true)

    const validation = new other.ValidationError({
      errors: [{ message: 'Required', path: 'title' }],
    })
    expect(validation instanceof ValidationError).toBe(true)
    expect(validation instanceof APIError).toBe(true)

    expect(new other.APIError('error') instanceof APIError).toBe(true)
  })

  it('does not match other error classes from another copy', async () => {
    const other = await importOtherCopy()

    expect(new other.APIError('error') instanceof Forbidden).toBe(false)
    expect(new other.Forbidden() instanceof ValidationError).toBe(false)
    expect(new other.Forbidden() instanceof NotFound).toBe(false)
  })

  it('does not match subclasses without their own id', () => {
    class CustomError extends APIError {}

    expect(new CustomError('error') instanceof APIError).toBe(true)
    expect(new APIError('error') instanceof CustomError).toBe(false)
    expect(new Forbidden() instanceof CustomError).toBe(false)
  })

  it('returns false for non-errors', () => {
    expect((null as unknown) instanceof APIError).toBe(false)
    expect(({ name: 'APIError' } as unknown) instanceof APIError).toBe(false)
    expect(new Error('error') instanceof APIError).toBe(false)
  })
})
