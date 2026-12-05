import { describe, expect, it } from 'vitest'

import type { SanitizedCollectionConfig } from '../../collections/config/types.js'
import type { PayloadRequest } from '../../types/index.js'

import { validateQueryPaths } from '../../database/queryValidation/validateQueryPaths.js'
import { sanitizePermissions } from '../sanitizePermissions.js'
import { getEntityPermissions } from './getEntityPermissions.js'

const text = (name: string) => ({ name, type: 'text' })

// The query check walks `flattenedFields`, which the sanitized config sets.
const group = (name: string, fields: object[]) => ({
  name,
  type: 'group',
  fields,
  flattenedFields: fields,
})

const collectionWith = (fields: object[]) =>
  ({
    slug: 'pages',
    access: {},
    fields,
    flattenedFields: fields,
  }) as unknown as SanitizedCollectionConfig

const pages = () =>
  collectionWith([
    group('meta', [text('title'), text('description')]),
    group('notes', [text('public'), { ...text('internal'), access: { read: () => false } }]),
    {
      name: 'layout',
      type: 'blocks',
      blocks: [{ slug: 'text', fields: [text('title')], flattenedFields: [text('title')] }],
    },
  ])

const requestFor = (collection: SanitizedCollectionConfig) =>
  ({
    context: {},
    payload: {
      blocks: {},
      collections: { pages: { config: collection } },
      config: { localization: false },
    },
    user: { id: 'user' },
  }) as unknown as PayloadRequest

const permissionsOf = (collection: SanitizedCollectionConfig) =>
  getEntityPermissions({
    blockReferencesPermissions: {},
    entity: collection,
    entityType: 'collection',
    fetchData: false,
    operations: ['create', 'read', 'update'],
    req: requestFor(collection),
  })

describe('populateFieldPermissions: fields that only inherit', () => {
  it('does not walk a granted field without access functions inside', async () => {
    const permissions = await permissionsOf(pages())

    expect(permissions.fields.meta).toEqual({
      create: { permission: true },
      read: { permission: true },
      update: { permission: true },
    })
    expect(permissions.fields.layout?.blocks).toBeUndefined()
  })

  it('walks a field with an access function inside', async () => {
    const permissions = await permissionsOf(pages())

    expect(permissions.fields.notes?.fields?.internal?.read).toEqual({ permission: false })
    expect(permissions.fields.notes?.fields?.public?.read).toEqual({ permission: true })
  })

  it('walks a field with an access function inside a nested block', async () => {
    const permissions = await permissionsOf(
      collectionWith([
        {
          name: 'layout',
          type: 'blocks',
          blocks: [
            {
              slug: 'section',
              fields: [
                {
                  name: 'content',
                  type: 'blocks',
                  blocks: [
                    {
                      slug: 'text',
                      fields: [{ ...text('body'), access: { update: () => false } }],
                    },
                  ],
                },
              ],
            },
          ],
        },
      ]),
    )

    expect(
      permissions.fields.layout?.blocks?.section?.fields?.content?.blocks?.text?.fields?.body
        ?.update,
    ).toEqual({ permission: false })
  })

  it('walks a field with a block that can contain itself', async () => {
    const section: { fields: object[]; slug: string } = { slug: 'section', fields: [] }
    section.fields.push(text('title'), { name: 'children', type: 'blocks', blocks: [section] })

    const permissions = await permissionsOf(
      collectionWith([{ name: 'layout', type: 'blocks', blocks: [section] }]),
    )

    expect(permissions.fields.layout?.blocks?.section).toBeDefined()
  })

  it('gives the same sanitized permissions as walking every field', async () => {
    const permissions = await permissionsOf(pages())

    expect(
      sanitizePermissions({ canAccessAdmin: true, collections: { pages: permissions } }).collections
        ?.pages?.fields,
    ).toEqual({
      layout: true,
      meta: true,
      notes: {
        create: true,
        fields: { internal: { create: true, update: true }, public: true },
        read: true,
        update: true,
      },
    })
  })

  it('allows queries on fields inside a field that was not walked', async () => {
    const collection = pages()
    const errors: { path: string }[] = []

    await expect(
      validateQueryPaths({
        collectionConfig: collection,
        errors,
        overrideAccess: false,
        req: requestFor(collection),
        where: {
          'layout.title': { equals: 'Heading' },
          'meta.title': { equals: 'Offer' },
          'notes.internal': { equals: 'secret' },
          'notes.public': { equals: 'yes' },
        },
      }),
    ).rejects.toThrow('notes.internal')
    expect(errors).toEqual([{ path: 'notes.internal' }])
  })
})
