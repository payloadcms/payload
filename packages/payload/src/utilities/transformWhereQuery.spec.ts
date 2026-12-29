import { describe, expect, it } from 'vitest'

import type { Where } from '../types/index.js'

import { transformWhereQuery } from './transformWhereQuery.js'

const isPublished: Where = { status: { equals: 'published' } }
const isNews: Where = { category: { equals: 'news' } }
const isGuide: Where = { category: { equals: 'guide' } }

describe('transformWhereQuery', () => {
  it('should keep a condition next to a top-level or', () => {
    expect(transformWhereQuery({ ...isPublished, or: [isNews, isGuide] })).toEqual({
      or: [{ and: [isNews, isPublished] }, { and: [isGuide, isPublished] }],
    })
  })

  it('should keep a condition next to an or that already contains and groups', () => {
    expect(transformWhereQuery({ ...isPublished, or: [{ and: [isNews] }] })).toEqual({
      or: [{ and: [isNews, isPublished] }],
    })
  })

  it('should keep a condition next to a top-level and', () => {
    expect(transformWhereQuery({ ...isPublished, and: [isNews] })).toEqual({
      or: [{ and: [isNews, isPublished] }],
    })
  })

  it('should not change the result for a query without other conditions', () => {
    expect(transformWhereQuery({ or: [isNews] })).toEqual({ or: [{ and: [isNews] }] })
    expect(transformWhereQuery({ and: [isNews] })).toEqual({ or: [{ and: [isNews] }] })
    expect(transformWhereQuery(isNews)).toEqual({ or: [{ and: [isNews] }] })
  })
})
