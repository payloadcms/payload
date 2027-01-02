import { describe, expect, it, vi } from 'vitest'

import { validateOptions } from './validateOptions.js'

const storedVariants = [
  { draftOptions: ['blue'], id: 'variant-self', publishedOptions: ['red'] },
  { draftOptions: ['green'], id: 'variant-other', publishedOptions: ['red'] },
  { draftOptions: ['yellow'], id: 'variant-third', publishedOptions: ['yellow'] },
]

const buildValidate = () => {
  const calls: any[] = []

  // Emulate the variants join: without draft it serves published options and
  // honours the where not_equals exclusion, with draft it serves the latest
  // draft options and the id filter no longer excludes the current variant.
  const findByID = vi.fn(async (args: any) => {
    calls.push(args)
    const useDraft = args.draft === true
    let docs = storedVariants.map((variant) => ({
      id: variant.id,
      options: useDraft ? variant.draftOptions : variant.publishedOptions,
    }))
    if (!useDraft) {
      const notEquals = args.joins?.variants?.where?.id?.not_equals
      if (notEquals) {
        docs = docs.filter((doc) => doc.id !== notEquals)
      }
    }
    return { variantTypes: [{ id: 'color' }], variants: { docs } }
  })

  const req = {
    payload: { findByID },
    t: (key: string) => key,
    user: undefined,
  }
  const validate = validateOptions() as any
  const run = async (values: string[]) =>
    validate(values, { data: { id: 'variant-self', product: 'product-1' }, req })

  return { calls, run }
}

describe('validateOptions', () => {
  it('does not treat a combo only held by stale published options as taken', async () => {
    const { calls, run } = buildValidate()

    await expect(run(['red'])).resolves.toBe(true)
    expect(calls[0]?.draft).toBe(true)
  })

  it('treats a combo held by another variant draft as already in use', async () => {
    const { run } = buildValidate()

    await expect(run(['green'])).resolves.toBe('ecommerce:variantOptionsAlreadyExists')
  })

  it('does not count the variant being validated against its own draft options', async () => {
    const { run } = buildValidate()

    await expect(run(['blue'])).resolves.toBe(true)
  })
})
