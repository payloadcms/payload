import type { Where } from 'payload'

import { describe, expect, it } from 'vitest'

import { getBulkActionWhere } from './getBulkActionWhere.js'

const baseFilter: Where = { tenant: { equals: 'tenant-a' } }
const listFilter: Where = { title: { contains: 'Draft' } }
const groupWhere: Where = { group: { equals: 'group-a' } }

describe('getBulkActionWhere', () => {
  it('keeps the base filter and provided constraints for individually selected documents', () => {
    expect(
      getBulkActionWhere({
        baseFilter,
        listFilter,
        selectAllAcrossPages: false,
        where: groupWhere,
      }),
    ).toEqual({ and: [baseFilter, groupWhere] })
  })

  it('does not apply the interactive list filter to individually selected documents', () => {
    expect(
      getBulkActionWhere({
        listFilter,
        selectAllAcrossPages: false,
      }),
    ).toBeUndefined()
  })

  it('applies the interactive list filter when selecting all documents across pages', () => {
    expect(
      getBulkActionWhere({
        baseFilter,
        listFilter,
        selectAllAcrossPages: true,
        where: groupWhere,
      }),
    ).toEqual({ and: [baseFilter, listFilter, groupWhere] })
  })

  it('returns undefined when no constraints apply', () => {
    expect(getBulkActionWhere({ selectAllAcrossPages: false })).toBeUndefined()
    expect(getBulkActionWhere({ selectAllAcrossPages: true })).toBeUndefined()
  })

  it('keeps the base filter for select-all when there is no list filter', () => {
    expect(
      getBulkActionWhere({
        baseFilter,
        selectAllAcrossPages: true,
      }),
    ).toEqual({ and: [baseFilter] })
  })
})
