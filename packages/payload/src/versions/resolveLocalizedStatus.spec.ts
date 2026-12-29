import { describe, expect, it } from 'vitest'

import type { Field } from '../fields/config/types.js'

import { resolveLocalizedStatus } from './resolveLocalizedStatus.js'

type ResolveArgs = Parameters<typeof resolveLocalizedStatus>[0]

describe('resolveLocalizedStatus', () => {
  const fields: Field[] = [
    { name: 'title', type: 'text', localized: true },
    { name: 'updatedBy', type: 'text' },
  ]
  const existingDoc = {
    _status: { en: 'published', es: 'published' },
    title: { en: 'English', es: 'Spanish' },
    updatedBy: 'A',
  }

  it('should draft all locales when a custom shared updatedBy field changes', async () => {
    const status = await resolveLocalizedStatus({
      configBlockReferences: [],
      existingDoc,
      fields,
      isSavingDraft: true,
      locale: 'es',
      localization: { localeCodes: ['en', 'es'], locales: ['en', 'es'] } as ResolveArgs['localization'],
      req: {} as ResolveArgs['req'],
      result: { _status: 'draft', title: { en: 'English', es: 'Spanish draft' }, updatedBy: 'B' },
      shouldApplyAllLocalesStatusChange: false,
      statusFieldAccess: true,
    })

    expect(status).toEqual({ en: 'draft', es: 'draft' })
  })

  it('should preserve other published locales when only localized content changes', async () => {
    const status = await resolveLocalizedStatus({
      configBlockReferences: [],
      existingDoc,
      fields,
      isSavingDraft: true,
      locale: 'es',
      localization: { localeCodes: ['en', 'es'], locales: ['en', 'es'] } as ResolveArgs['localization'],
      req: {} as ResolveArgs['req'],
      result: { _status: 'draft', title: { en: 'English', es: 'Spanish draft' }, updatedBy: 'A' },
      shouldApplyAllLocalesStatusChange: false,
      statusFieldAccess: true,
    })

    expect(status).toEqual({ en: 'published', es: 'draft' })
  })
})
