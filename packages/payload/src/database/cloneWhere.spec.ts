import { describe, expect, test } from 'vitest'

import type { Where } from '../types/index.js'

import { cloneWhere } from './cloneWhere.js'
import { isNestedRelationshipQuery } from './isNestedRelationshipQuery.js'

// Stands in for a MongoDB `ObjectId`: a class instance with own enumerable properties
class ObjectIdLike {
  buffer = new Uint8Array(12)
}

describe('cloneWhere', () => {
  test('should copy the plain objects and arrays of a query', () => {
    const where: Where = { and: [{ title: { equals: 'a' } }] }

    const copy = cloneWhere(where)

    expect(copy).toEqual(where)
    expect(copy).not.toBe(where)
    expect(copy.and).not.toBe(where.and)
    expect(copy.and[0]).not.toBe(where.and[0])
  })

  test('should keep class instances by reference, so they stay values', () => {
    const id = new ObjectIdLike()
    const date = new Date()
    const where = { createdAt: { equals: date }, tags: { contains: id } } as unknown as Where

    const copy = cloneWhere(where) as unknown as {
      createdAt: { equals: Date }
      tags: { contains: ObjectIdLike }
    }

    expect(copy.tags.contains).toBe(id)
    expect(copy.createdAt.equals).toBe(date)
    expect(isNestedRelationshipQuery(copy.tags.contains)).toBe(false)
    // `structuredClone` drops the prototype, which turns the id into a nested query
    expect(isNestedRelationshipQuery(structuredClone(id))).toBe(true)
  })
})
