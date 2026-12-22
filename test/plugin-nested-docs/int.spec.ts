import type { ArrayField, DataFromCollectionSlug, Payload, RelationshipField, Where } from 'payload'

import { getParents } from '@payloadcms/plugin-nested-docs'
import { createPayloadRequest, ValidationError } from 'payload'
import { wait } from 'payload/shared'
import { fileURLToPath } from 'url'
import { expect, vi } from 'vitest'

import { populateBreadcrumbsBeforeChange } from '../../packages/plugin-nested-docs/src/hooks/populateBreadcrumbsBeforeChange.js'
import { test } from '../__helpers/int/vitest.js'
import { regularUser } from '../credentials.js'

test.suite('@payloadcms/plugin-nested-docs', { config: './config.ts' }, () => {
  const getEditor = async ({ payload }: { payload: Payload }) => {
    const {
      docs: [editor],
    } = await payload.find({
      collection: 'users',
      where: { email: { equals: regularUser.email } },
      overrideAccess: true,
    })
    return { ...editor!, collection: 'users' as const }
  }

  test.describe('seed', () => {
    test('should populate two levels of breadcrumbs', async ({ payload }) => {
      const query = await payload.find({
        collection: 'pages',
        where: {
          slug: {
            equals: 'child-page',
          },
        },
        overrideAccess: true,
      })

      expect(query.docs[0].breadcrumbs).toHaveLength(2)
    })

    test('should populate three levels of breadcrumbs', async ({ payload }) => {
      const query = await payload.find({
        collection: 'pages',
        where: {
          slug: {
            equals: 'grandchild-page',
          },
        },
        overrideAccess: true,
      })

      expect(query.docs[0].breadcrumbs).toHaveLength(3)
      expect(query.docs[0].breadcrumbs[0].url).toStrictEqual('/parent-page')
      expect(query.docs[0].breadcrumbs[1].url).toStrictEqual('/parent-page/child-page')
      expect(query.docs[0].breadcrumbs[2].url).toStrictEqual(
        '/parent-page/child-page/grandchild-page',
      )
    })

    test('should update more than 10 (default limit) breadcrumbs', async ({ payload }) => {
      // create a parent doc
      const parentDoc = await payload.create({
        collection: 'pages',
        data: {
          title: '11 children',
          slug: '11-children',
        },
        overrideAccess: true,
      })

      // create 11 children docs
      for (let i = 0; i < 11; i++) {
        await payload.create({
          collection: 'pages',
          data: {
            title: `Child ${i + 1}`,
            slug: `child-${i + 1}`,
            parent: parentDoc.id,
            _status: 'published',
          },
          overrideAccess: true,
        })
      }
      // update parent doc
      await payload.update({
        collection: 'pages',
        id: parentDoc.id,
        data: {
          title: '11 children updated',
          slug: '11-children-updated',
          _status: 'published',
        },
        overrideAccess: true,
      })

      // read children docs
      const { docs } = await payload.find({
        collection: 'pages',
        limit: 0,
        where: {
          parent: {
            equals: parentDoc.id,
          },
        },
        overrideAccess: true,
      })

      const firstUpdatedChildBreadcrumbs = docs[0]?.breadcrumbs
      const lastUpdatedChildBreadcrumbs = docs[10]?.breadcrumbs

      expect(firstUpdatedChildBreadcrumbs).toHaveLength(2)
      // @ts-expect-error
      expect(firstUpdatedChildBreadcrumbs[0].url).toStrictEqual('/11-children-updated')

      expect(firstUpdatedChildBreadcrumbs).toBeDefined()
      // @ts-expect-error
      expect(lastUpdatedChildBreadcrumbs[0].url).toStrictEqual('/11-children-updated')
    })

    test('should return breadcrumbs as an array of objects', async ({ payload }) => {
      const parentDoc = await payload.create({
        collection: 'pages',
        data: {
          title: 'parent doc',
          slug: 'parent-doc',
          _status: 'published',
        },
        overrideAccess: true,
      })

      const childDoc = await payload.create({
        collection: 'pages',
        data: {
          title: 'child doc',
          slug: 'child-doc',
          parent: parentDoc.id,
          _status: 'published',
        },
        overrideAccess: true,
      })

      // expect breadcrumbs to be an array
      expect(childDoc.breadcrumbs).toBeInstanceOf(Array)
      expect(childDoc.breadcrumbs).toBeDefined()

      // expect each to be objects
      childDoc.breadcrumbs?.map((breadcrumb) => {
        expect(breadcrumb).toBeInstanceOf(Object)
      })
    })

    test('should update child doc breadcrumb without affecting any other data', async ({
      payload,
    }) => {
      const parentDoc = await payload.create({
        collection: 'pages',
        data: {
          title: 'parent doc',
          slug: 'parent',
        },
        overrideAccess: true,
      })

      const childDoc = await payload.create({
        collection: 'pages',
        data: {
          title: 'child doc',
          slug: 'child',
          parent: parentDoc.id,
          _status: 'published',
        },
        overrideAccess: true,
      })

      await payload.update({
        collection: 'pages',
        id: parentDoc.id,
        data: {
          title: 'parent updated',
          slug: 'parent-updated',
          _status: 'published',
        },
        overrideAccess: true,
      })

      const updatedChild = await payload
        .find({
          collection: 'pages',
          where: {
            id: {
              equals: childDoc.id,
            },
          },
          overrideAccess: true,
        })
        .then(({ docs }) => docs[0])

      // breadcrumbs should be updated
      expect(updatedChild!.breadcrumbs).toHaveLength(2)

      expect(updatedChild!.breadcrumbs?.[0]?.url).toStrictEqual('/parent-updated')
      expect(updatedChild!.breadcrumbs?.[1]?.url).toStrictEqual('/parent-updated/child')

      // no other data should be affected
      expect(updatedChild!.title).toEqual('child doc')
      expect(updatedChild!.slug).toEqual('child')
    })
  })

  test.describe('breadcrumb access', () => {
    test('should exclude descendants after a restricted save without exposing hidden IDs', async ({
      payload,
    }) => {
      const create = (name: string, owner?: DataFromCollectionSlug<'categories'>['id']) =>
        payload.create({ collection: 'categories', data: { name, owner }, overrideAccess: true })
      const root = await create('Archive')
      const section = await create('Guides', root.id)
      const article = await create('Article', section.id)
      const user = await getEditor({ payload })
      const req = await createPayloadRequest({ payload, user })
      const saved = await payload.update({
        collection: 'categories',
        id: article.id,
        data: { name: 'Edited' },
        overrideAccess: false,
        req,
      })
      expect(saved.categorization?.map(({ doc }: { doc?: unknown }) => doc)).toEqual([
        section.id,
        article.id,
      ])
      const hidden = await create('Archive', article.id)
      const parent = payload.collections.categories!.config.fields.find(
        (field) => 'name' in field && field.name === 'owner',
      ) as RelationshipField
      if (typeof parent.filterOptions !== 'function') {
        throw new Error('Expected a parent filter function')
      }
      const args = {
        id: root.id,
        relationTo: 'categories' as const,
        req,
        user,
        data: {},
        siblingData: {},
        blockData: undefined,
      }
      const filter = await parent.filterOptions(args)
      const choices = await payload.find({
        collection: 'categories',
        where: filter as Where,
        overrideAccess: true,
      })
      expect(choices.docs.map(({ id }) => id)).not.toContain(article.id)
      expect(choices.docs.map(({ id }) => id)).not.toContain(section.id)
      expect((filter as Where).id).toEqual({ not_in: expect.not.arrayContaining([hidden.id]) })
      await expect(
        payload.update({
          collection: 'categories',
          id: root.id,
          data: { owner: hidden.id },
          overrideAccess: true,
          user,
        }),
      ).rejects.toMatchObject({ name: 'ValidationError' })
    })

    test('should rebuild a translated path when a hidden ancestor becomes readable', async ({
      payload,
    }) => {
      const create = (data: { name: string; owner?: DataFromCollectionSlug<'categories'>['id'] }) =>
        payload.create({ collection: 'categories', data, overrideAccess: true })

      const root = await create({ name: 'Root' })
      const archive = await create({ name: 'Archive' })
      const section = await create({ name: 'Guides', owner: archive.id })
      const leaf = await create({ name: 'Article', owner: section.id })

      const restricted = await payload.update({
        id: leaf.id,
        collection: 'categories',
        data: { name: 'Article' },
        locale: 'de',
        overrideAccess: false,
        user: await getEditor({ payload }),
      })

      expect(restricted.categorization?.at(-1)?.url).toBe('/Guides/Article')

      await payload.update({
        id: archive.id,
        collection: 'categories',
        data: { owner: root.id },
        locale: 'en',
        overrideAccess: true,
      })

      const moved = await payload.findByID({
        id: leaf.id,
        collection: 'categories',
        fallbackLocale: false,
        locale: 'de',
        overrideAccess: true,
      })

      expect(moved.categorization?.at(-1)?.url).toBe('/Root/Archive/Guides/Article')
    })

    test('should leave unreadable descendants unchanged during an editor refresh', async ({
      payload,
    }) => {
      const create = (name: string, owner?: DataFromCollectionSlug<'categories'>['id']) =>
        payload.create({ collection: 'categories', data: { name, owner }, overrideAccess: true })
      const root = await create('Archive')
      const section = await create('Guides', root.id)
      const parent = await create('Article', section.id)
      const hidden = await create('Archive', parent.id)
      const leaf = await create('Leaf', hidden.id)
      const read = (id: DataFromCollectionSlug<'categories'>['id']) =>
        payload.findByID({ collection: 'categories', id, overrideAccess: true })
      const beforeHidden = await read(hidden.id)
      const beforeLeaf = await read(leaf.id)
      await payload.update({
        collection: 'categories',
        id: parent.id,
        data: { name: 'Edited' },
        overrideAccess: false,
        user: await getEditor({ payload }),
      })
      expect((await read(hidden.id)).categorization).toEqual(beforeHidden.categorization)
      expect((await read(leaf.id)).categorization).toEqual(beforeLeaf.categorization)
    })
  })

  test.describe('shared parent moves', () => {
    const createPage = async ({
      parent,
      payload,
      slug,
    }: {
      parent?: DataFromCollectionSlug<'pages'>['id']
      payload: Payload
      slug: string
    }) => {
      const page = await payload.create({
        collection: 'pages',
        data: { _status: 'published', parent, slug, title: slug },
        locale: 'en',
        overrideAccess: true,
      })
      return payload.update({
        id: page.id,
        collection: 'pages',
        data: { _status: 'published', slug: `de-${slug}`, title: `de-${slug}` },
        locale: 'de',
        overrideAccess: true,
      })
    }

    test('should preserve restricted breadcrumb inputs on readable descendants', async ({
      payload,
    }) => {
      const root = await createPage({ payload, slug: 'root' })
      const page = await createPage({ payload, slug: 'page' })
      const leaf = await createPage({ payload, parent: page.id, slug: 'leaf' })
      const editor = {
        collection: 'pages',
        context: { restrictedPage: leaf.id },
        locale: 'en',
        overrideAccess: false,
        user: await getEditor({ payload }),
      } as const

      const restricted = await payload.findByID({ ...editor, id: leaf.id })

      expect(restricted.slug).toBeUndefined()
      expect(restricted.title).toBeUndefined()

      await payload.update({
        ...editor,
        id: page.id,
        data: { _status: 'published', parent: root.id },
      })

      for (const locale of ['en', 'de'] as const) {
        const moved = await payload.findByID({
          id: leaf.id,
          collection: 'pages',
          fallbackLocale: false,
          locale,
          overrideAccess: true,
        })

        expect(moved.breadcrumbs?.at(-1)).toMatchObject({
          label: moved.title,
          url: locale === 'en' ? '/root/page/leaf' : '/de-root/de-page/de-leaf',
        })
      }
    })

    test('should refresh hidden breadcrumbs on readable documents', async ({ payload }) => {
      const root = await createPage({ payload, slug: 'root' })
      const page = await createPage({ payload, slug: 'page' })
      const leaf = await createPage({ payload, slug: 'leaf', parent: page.id })
      const editor = {
        collection: 'pages',
        context: { hideBreadcrumbs: true },
        locale: 'en',
        overrideAccess: false,
        user: await getEditor({ payload }),
      } as const

      const restricted = await payload.findByID({ ...editor, id: leaf.id })

      expect(restricted.breadcrumbs?.at(-1)).toBeUndefined()

      await payload.update({
        ...editor,
        id: page.id,
        data: { _status: 'published', parent: root.id },
      })

      const query = { collection: 'pages', fallbackLocale: false, overrideAccess: true } as const
      const moved = await payload.findByID({ ...query, id: page.id, locale: 'de' })
      const child = await payload.findByID({ ...query, id: leaf.id, locale: 'en' })
      const translated = await payload.findByID({ ...query, id: leaf.id, locale: 'de' })
      const missing = await payload.findByID({ ...query, id: leaf.id, locale: 'es' })

      expect(moved.breadcrumbs?.at(-1)?.url).toBe('/de-root/de-page')
      expect(child.breadcrumbs?.at(-1)?.url).toBe('/root/page/leaf')
      expect(translated.breadcrumbs?.at(-1)?.url).toBe('/de-root/de-page/de-leaf')
      expect(missing.breadcrumbs?.at(-1)).toBeUndefined()
    })

    test('should validate the proposed child path when a parent slug changes', async ({
      payload,
    }) => {
      const page = await createPage({ payload, slug: 'page' })
      const leaf = await createPage({ payload, slug: 'leaf', parent: page.id })
      const { hooks } = payload.collections.pages.config

      hooks.beforeValidate.push(({ data, originalDoc, req }) => {
        if (originalDoc?.id === leaf.id && data?.breadcrumbs?.at(-1)?.url === '/renamed/leaf') {
          throw new ValidationError({
            collection: 'pages',
            errors: [{ message: 'Rejected renamed path', path: 'breadcrumbs' }],
            req,
          })
        }
      })

      try {
        await expect(
          payload.update({
            id: page.id,
            collection: 'pages',
            data: { slug: 'renamed', _status: 'published' },
            locale: 'en',
            overrideAccess: true,
          }),
        ).rejects.toMatchObject({ status: 400 })
      } finally {
        hooks.beforeValidate.pop()
      }
    })

    test('should let field beforeValidate reject a new descendant path', async ({ payload }) => {
      const root = await createPage({ payload, slug: 'root' })
      const page = await createPage({ payload, slug: 'page' })

      await createPage({ payload, slug: 'leaf', parent: page.id })

      await expect(
        payload.update({
          id: page.id,
          collection: 'pages',
          context: { rejectPath: '/root/page/leaf' },
          data: { _status: 'published', parent: root.id },
          locale: 'en',
          overrideAccess: true,
        }),
      ).rejects.toThrow('Rejected field path')
    })

    test('should preserve stored slugs with a field hook after validation', async ({ payload }) => {
      const root = await createPage({ payload, slug: 'root' })
      const page = await createPage({ payload, slug: 'page' })
      const leaf = await createPage({ payload, slug: 'leaf', parent: page.id })
      const query = {
        id: leaf.id,
        collection: 'pages',
        locale: 'en',
        overrideAccess: true,
      } as const
      const { hooks } = payload.collections.pages.config

      await payload.update({
        ...query,
        data: { slug: 'pending', _status: 'draft' },
        draft: true,
      })

      hooks.beforeValidate.push(({ data, originalDoc }) => {
        if (originalDoc?.id === leaf.id) {
          // A hook can return a partial update or the whole document.
          return originalDoc._status === 'draft'
            ? { slug: 'discarded' }
            : { ...data, slug: 'discarded' }
        }
      })

      try {
        await payload.update({
          id: page.id,
          collection: 'pages',
          data: { _status: 'published', parent: root.id },
          locale: 'en',
          overrideAccess: true,
        })
      } finally {
        hooks.beforeValidate.pop()
      }

      const live = await payload.findByID(query)
      const draft = await payload.findByID({ ...query, draft: true })

      expect(live.slug).toBe('leaf')
      expect(live.breadcrumbs?.at(-1)?.url).toBe('/root/page/leaf')
      expect(draft.slug).toBe('pending')
      expect(draft.breadcrumbs?.at(-1)?.url).toBe('/root/page/pending')
    })

    test('should validate the descendant path after a partial hook result', async ({ payload }) => {
      const root = await createPage({ payload, slug: 'root' })
      const page = await createPage({ payload, slug: 'page' })
      const leaf = await createPage({ payload, slug: 'leaf', parent: page.id })
      const { hooks } = payload.collections.pages.config

      hooks.beforeValidate.push(
        ({ originalDoc }) => (originalDoc?.id === leaf.id ? { slug: 'discarded' } : undefined),
        ({ data, originalDoc }) => {
          if (originalDoc?.id === leaf.id && data?.breadcrumbs?.at(-1)?.url === '/root/page/leaf') {
            throw new Error('Rejected descendant path')
          }
        },
      )

      try {
        await expect(
          payload.update({
            id: page.id,
            collection: 'pages',
            data: { _status: 'published', parent: root.id },
            locale: 'en',
            overrideAccess: true,
          }),
        ).rejects.toThrow('Rejected descendant path')
      } finally {
        hooks.beforeValidate.splice(-2)
      }

      const saved = await payload.findByID({
        id: leaf.id,
        collection: 'pages',
        locale: 'en',
        overrideAccess: true,
      })

      expect(saved.breadcrumbs?.at(-1)?.url).toBe('/page/leaf')
    })

    test('should skip unrelated sibling hooks during a move', async ({ payload }) => {
      const root = await createPage({ payload, slug: 'root' })
      const page = await createPage({ payload, slug: 'page' })
      const leaf = await createPage({ payload, slug: 'leaf', parent: page.id })
      const onEdit = vi.fn()
      const saved = await payload.update({
        id: leaf.id,
        collection: 'pages',
        context: { onEdit, trackPage: leaf.id },
        data: { _status: 'published', content: [{ blockType: 'textBlock' }], sections: [{}] },
        locale: 'de',
        overrideAccess: true,
      })

      expect(onEdit).toHaveBeenCalledTimes(3)
      onEdit.mockClear()

      await payload.update({
        id: page.id,
        collection: 'pages',
        context: { onEdit, trackPage: leaf.id },
        data: { _status: 'published', parent: root.id },
        locale: 'en',
        overrideAccess: true,
      })

      const moved = await payload.findByID({
        id: leaf.id,
        collection: 'pages',
        locale: 'de',
        overrideAccess: true,
      })

      expect(moved.breadcrumbs?.at(-1)?.url).toBe('/de-root/de-page/de-leaf')
      expect(onEdit).not.toHaveBeenCalled()
      expect(moved.seo?.editCount).toBe(saved.seo?.editCount)
      expect(moved.sections).toEqual(saved.sections)
      expect(moved.content).toEqual(saved.content)
    })

    test('should refresh nested localized hooks without replacing sibling values', async ({
      payload,
    }) => {
      const root = await createPage({ payload, slug: 'root' })
      const page = await createPage({ payload, slug: 'page' })
      const leaf = await createPage({ payload, parent: page.id, slug: 'leaf' })
      const query = { id: leaf.id, collection: 'pages', overrideAccess: true } as const

      await payload.update({
        ...query,
        data: {
          _status: 'draft',
          header: { note: 'Draft header' },
          navigation: { note: 'Draft navigation' },
          seo: { note: 'Keep me' },
          title: 'Pending',
        },
        draft: true,
        locale: 'de',
      })

      const { hooks } = payload.collections.pages.config

      hooks.beforeChange.push(({ data, originalDoc }) => {
        if (originalDoc?.id === leaf.id) {
          return {
            header: { note: 'Discarded' },
            navigation: { note: 'Discarded' },
            seo: { canonicalURL: ` ${data.breadcrumbs.at(-1).url} `, note: 'Discarded' },
          }
        }
      })

      try {
        await payload.update({
          id: page.id,
          collection: 'pages',
          data: { _status: 'published', parent: root.id },
          locale: 'en',
          overrideAccess: true,
        })
      } finally {
        hooks.beforeChange.pop()
      }

      const live = await payload.findByID({ ...query, locale: 'en' })
      const pending = await payload.findByID({ ...query, draft: true, locale: 'de' })

      expect(live.seo).toMatchObject({
        canonicalURL: '/root/page/leaf',
        fullTitle: 'root > page > leaf',
        path: '/root/page/leaf',
      })
      expect(live.header?.fullTitle).toBe('root > page > leaf')
      expect(live.navigation?.fullTitle).toBe('root > page > leaf')
      expect(pending.header).toMatchObject({
        fullTitle: 'de-root > de-page > Pending',
        note: 'Draft header',
      })
      expect(pending.navigation).toMatchObject({
        fullTitle: 'de-root > de-page > Pending',
        note: 'Draft navigation',
      })
      expect(pending.seo).toMatchObject({
        canonicalURL: '/de-root/de-page/de-leaf',
        fullTitle: 'de-root > de-page > Pending',
        note: 'Keep me',
        path: '/de-root/de-page/de-leaf',
      })
    })

    test('should let URL generators normalize a slug without changing the stored translation', async ({
      payload,
    }) => {
      const root = await createPage({ payload, slug: 'root' })
      const page = await createPage({ payload, slug: 'page' })
      const leaf = await createPage({ payload, parent: page.id, slug: 'Leaf' })

      await payload.update({
        id: page.id,
        collection: 'pages',
        context: { lowercaseURL: true },
        data: { _status: 'published', parent: root.id },
        locale: 'en',
        overrideAccess: true,
      })

      const moved = await payload.findByID({
        id: leaf.id,
        collection: 'pages',
        fallbackLocale: false,
        locale: 'de',
        overrideAccess: true,
      })

      expect(moved.slug).toBe('de-Leaf')
      expect(moved.breadcrumbs?.at(-1)?.url).toBe('/de-root/de-page/de-leaf')
    })

    test('should refresh the saved move when afterRead presents the previous parent', async ({
      payload,
    }) => {
      const a = await createPage({ payload, slug: 'a' })
      const b = await createPage({ payload, slug: 'b' })
      const page = await createPage({ payload, parent: a.id, slug: 'page' })
      const leaf = await createPage({ payload, parent: page.id, slug: 'leaf' })
      const { hooks } = payload.collections.pages.config

      // Only change the update response. Ancestor queries still return the saved parent.
      hooks.afterRead.push(({ doc, query }) =>
        !query && doc.id === page.id ? { ...doc, parent: a.id } : doc,
      )

      try {
        const response = await payload.update({
          id: page.id,
          collection: 'pages',
          data: { _status: 'published', parent: b.id },
          depth: 0,
          locale: 'en',
          overrideAccess: true,
        })

        expect(response.parent).toBe(a.id)
      } finally {
        hooks.afterRead.pop()
      }

      const query = {
        collection: 'pages',
        depth: 0,
        fallbackLocale: false,
        locale: 'de',
        overrideAccess: true,
      } as const
      const moved = await payload.findByID({ ...query, id: page.id })
      const child = await payload.findByID({ ...query, id: leaf.id })

      expect(moved.parent).toBe(b.id)
      expect(moved.breadcrumbs?.at(-1)?.url).toBe('/de-b/de-page')
      expect(child.breadcrumbs?.at(-1)?.url).toBe('/de-b/de-page/de-leaf')
    })

    test('should follow a parent changed by a field hook before saving', async ({ payload }) => {
      const a = await createPage({ payload, slug: 'a' })
      const b = await createPage({ payload, slug: 'b' })
      const page = await createPage({ payload, parent: a.id, slug: 'page' })

      await payload.update({
        id: page.id,
        collection: 'pages',
        context: { moveTo: b.id },
        data: { _status: 'published', parent: a.id },
        locale: 'en',
        overrideAccess: true,
      })

      const moved = await payload.findByID({
        id: page.id,
        collection: 'pages',
        depth: 0,
        fallbackLocale: false,
        locale: 'de',
        overrideAccess: true,
      })

      expect(moved.parent).toBe(b.id)
      expect(moved.breadcrumbs?.at(-1)?.url).toBe('/de-b/de-page')
    })

    test('should notify field and collection hooks once per refreshed live translation', async ({
      payload,
    }) => {
      const root = await createPage({ payload, slug: 'root' })
      const page = await createPage({ payload, slug: 'page' })
      const leaf = await createPage({ payload, parent: page.id, slug: 'leaf' })
      const { hooks } = payload.collections.pages.config
      const changes: string[][] = []
      const onFullTitleChange = vi.fn()

      hooks.beforeChange.push(({ data, originalDoc }) =>
        originalDoc?.id === leaf.id ? { ...data, slug: 'not-persisted' } : data,
      )
      hooks.afterChange.push(async ({ doc, previousDoc, req }) => {
        if (doc.id !== leaf.id) {
          return
        }

        const latest = await payload.findByID({
          id: leaf.id,
          collection: 'pages',
          depth: 0,
          draft: true,
          fallbackLocale: false,
          locale: req.locale,
          overrideAccess: true,
          req,
        })

        expect(latest.breadcrumbs?.at(-1)?.url).toBe(doc.breadcrumbs.at(-1).url)
        expect(latest.fullTitle).toBe(doc.fullTitle)

        changes.push([
          req.locale,
          doc.slug,
          previousDoc.breadcrumbs.at(-1).url,
          doc.breadcrumbs.at(-1).url,
        ])
      })

      try {
        await payload.update({
          id: page.id,
          collection: 'pages',
          context: { onFullTitleChange, trackPage: leaf.id },
          data: { _status: 'published', parent: root.id },
          locale: 'en',
          overrideAccess: true,
        })
      } finally {
        hooks.beforeChange.pop()
        hooks.afterChange.pop()
      }

      const stored = await payload.findByID({
        id: leaf.id,
        collection: 'pages',
        locale: 'all',
        overrideAccess: true,
      })

      expect(stored.slug).toMatchObject({ de: 'de-leaf', en: 'leaf' })
      expect(onFullTitleChange.mock.calls).toEqual([
        ['en', 'root > page > leaf'],
        ['de', 'de-root > de-page > de-leaf'],
      ])
      expect(changes).toEqual([
        ['en', 'leaf', '/page/leaf', '/root/page/leaf'],
        ['de', 'de-leaf', '/de-page/de-leaf', '/de-root/de-page/de-leaf'],
      ])
    })

    test('should isolate hook context between a live child and its draft', async ({ payload }) => {
      const root = await createPage({ payload, slug: 'root' })
      const page = await createPage({ payload, slug: 'page' })
      const leaf = await createPage({ parent: page.id, payload, slug: 'leaf' })

      await payload.update({
        id: leaf.id,
        collection: 'pages',
        data: { _status: 'draft', title: 'Pending' },
        draft: true,
        locale: 'de',
        overrideAccess: true,
      })

      const { hooks } = payload.collections.pages.config
      const notify = vi.fn()

      hooks.beforeChange.push(({ context, originalDoc, req }) => {
        if (originalDoc?.id === leaf.id) {
          context.previousStatus = originalDoc._status
          req.context.previousTitle = originalDoc.title
        }
      })
      hooks.afterChange.push(({ context, doc, req }) => {
        if (doc.id === leaf.id && req.locale === 'de') {
          notify(doc._status, context.previousStatus, req.context.previousTitle)
        }
      })

      try {
        await payload.update({
          id: page.id,
          collection: 'pages',
          data: { _status: 'published', parent: root.id },
          locale: 'en',
          overrideAccess: true,
        })
      } finally {
        hooks.beforeChange.pop()
        hooks.afterChange.pop()
      }

      expect(notify.mock.calls).toEqual([
        ['published', 'published', 'de-leaf'],
        ['draft', 'draft', 'Pending'],
      ])
    })

    test('should keep ordinary saves successful when a child hook fails', async ({ payload }) => {
      const page = await createPage({ payload, slug: 'page' })
      const leaf = await createPage({ payload, parent: page.id, slug: 'leaf' })
      const { hooks } = payload.collections.pages.config
      const failure = new Error('Child refresh failed')
      const log = vi.spyOn(payload.logger, 'error').mockImplementation(() => {})

      hooks.beforeChange.push(({ originalDoc }) => {
        if (originalDoc?.id === leaf.id) {
          throw failure
        }
      })

      try {
        const saved = await payload.update({
          id: page.id,
          collection: 'pages',
          data: { _status: 'published', title: 'Edited' },
          locale: 'en',
          overrideAccess: true,
        })

        expect(saved.title).toBe('Edited')
        expect(log).toHaveBeenCalledWith(expect.objectContaining({ err: failure }))
      } finally {
        log.mockRestore()
        hooks.beforeChange.pop()
      }
    })

    test('should refresh existing translations and preserve pending drafts', async ({
      payload,
    }) => {
      const a = await createPage({ payload, slug: 'a' })
      const b = await createPage({ payload, slug: 'b' })
      const child = await createPage({ parent: a.id, payload, slug: 'child' })
      const leaf = await createPage({ parent: child.id, payload, slug: 'leaf' })
      const draftOnly = await payload.create({
        collection: 'pages',
        data: { _status: 'published', parent: child.id, slug: 'english', title: 'English' },
        locale: 'en',
        overrideAccess: true,
      })

      const german = {
        collection: 'pages',
        depth: 0,
        fallbackLocale: false,
        locale: 'de',
        overrideAccess: true,
      } as const

      await payload.update({
        ...german,
        id: draftOnly.id,
        data: { _status: 'draft', slug: 'entwurf', title: 'Entwurf' },
        draft: true,
      })

      await payload.update({
        ...german,
        id: child.id,
        data: { _status: 'draft', title: 'Child draft' },
        draft: true,
      })
      await payload.update({
        ...german,
        id: leaf.id,
        data: { _status: 'draft', parent: null, title: 'Leaf draft' },
        draft: true,
      })

      const req = await createPayloadRequest({ locale: 'en', payload })
      await payload.update({
        id: child.id,
        collection: 'pages',
        data: { _status: 'published', parent: b.id },
        overrideAccess: true,
        req,
      })
      expect(req.locale).toBe('en')

      const unpublished = await payload.findByID({ ...german, id: draftOnly.id })
      expect(unpublished._status).not.toBe('published')
      expect(unpublished.title).not.toBe('Entwurf')

      const pending = await payload.findByID({ ...german, id: draftOnly.id, draft: true })
      expect(pending._status).toBe('draft')
      expect(pending.title).toBe('Entwurf')
      expect(pending.breadcrumbs?.at(-1)?.url).toBe('/de-b/de-child/entwurf')

      for (const [page, englishURL, germanURL, draftTitle, draftURL] of [
        [child, '/b/child', '/de-b/de-child', 'Child draft', '/de-b/de-child'],
        [leaf, '/b/child/leaf', '/de-b/de-child/de-leaf', 'Leaf draft', '/de-leaf'],
      ] as const) {
        const live = await payload.findByID({ ...german, id: page.id, locale: 'en' })
        expect(live._status).toBe('published')
        expect(live.breadcrumbs?.at(-1)?.url).toBe(englishURL)

        const published = await payload.findByID({ ...german, id: page.id })
        expect(published._status).toBe('published')
        expect(published.title).toBe(page.title)
        expect(published.parent).toBe(page.id === child.id ? b.id : child.id)
        expect(published.breadcrumbs?.at(-1)).toMatchObject({ label: page.title, url: germanURL })

        const draft = await payload.findByID({ ...german, id: page.id, draft: true })
        expect(draft._status).toBe('draft')
        expect(draft.title).toBe(draftTitle)
        expect(draft.parent ?? null).toBe(page.id === child.id ? b.id : null)
        expect(draft.breadcrumbs?.at(-1)).toMatchObject({ label: draftTitle, url: draftURL })
      }
    })

    test('should refresh other locales only when a draft move to root is published', async ({
      payload,
    }) => {
      const parent = await createPage({ payload, slug: 'parent' })
      const page = await createPage({ parent: parent.id, payload, slug: 'item' })
      const untranslated = await payload.create({
        collection: 'pages',
        data: { _status: 'published', parent: page.id, slug: 'only', title: 'English only' },
        locale: 'en',
        overrideAccess: true,
      })
      const query = { id: page.id, collection: 'pages', overrideAccess: true } as const
      const read = () => payload.findByID({ ...query, fallbackLocale: false, locale: 'en' })

      await payload.update({
        ...query,
        data: { _status: 'draft', parent: null },
        draft: true,
        locale: 'de',
      })
      expect((await read()).breadcrumbs?.at(-1)?.url).toBe('/parent/item')

      await payload.update({ ...query, data: { _status: 'published' }, locale: 'de' })
      expect((await read()).breadcrumbs?.at(-1)?.url).toBe('/item')

      const missing = await payload.findByID({
        ...query,
        id: untranslated.id,
        fallbackLocale: false,
        locale: 'de',
      })
      expect(missing.title).toBeFalsy()
      expect(missing.breadcrumbs?.length || 0).toBe(0)
    })

    test('should refresh the published path when the draft already has the new parent', async ({
      payload,
    }) => {
      const a = await createPage({ payload, slug: 'a' })
      const b = await createPage({ payload, slug: 'b' })
      const page = await createPage({ payload, parent: a.id, slug: 'page' })
      const query = {
        id: page.id,
        collection: 'pages',
        depth: 0,
        fallbackLocale: false,
        locale: 'de',
        overrideAccess: true,
      } as const

      await payload.update({
        ...query,
        data: { _status: 'draft', parent: b.id, title: 'Pending' },
        draft: true,
      })
      await payload.update({
        ...query,
        data: { _status: 'published', parent: b.id },
        locale: 'en',
      })

      const live = await payload.findByID(query)
      const draft = await payload.findByID({ ...query, draft: true })
      expect(live).toMatchObject({ _status: 'published', parent: b.id, title: 'de-page' })
      expect(live.breadcrumbs?.at(-1)?.url).toBe('/de-b/de-page')
      expect(live.fullTitle).toBe('de-b > de-page')
      expect(draft).toMatchObject({ _status: 'draft', parent: b.id, title: 'Pending' })
      expect(draft.breadcrumbs?.at(-1)?.url).toBe('/de-b/de-page')
    })

    test('should follow shared parents across gaps in translation coverage', async ({
      payload,
    }) => {
      const options = {
        collection: 'categories',
        depth: 0,
        fallbackLocale: false,
        overrideAccess: true,
      } as const
      const root = await payload.create({ ...options, data: { name: 'root' } })
      const page = await payload.create({
        ...options,
        data: { name: 'page', owner: root.id },
        locale: 'en',
      })
      const middle = await payload.create({
        ...options,
        data: { name: 'middle', owner: page.id },
        locale: 'es',
      })
      const leaf = await payload.create({
        ...options,
        data: { name: 'leaf', owner: middle.id },
        locale: 'de',
      })

      await payload.update({ ...options, id: page.id, data: { owner: null }, locale: 'en' })

      const missing = await payload.findByID({ ...options, id: page.id, locale: 'de' })
      const translated = await payload.findByID({ ...options, id: leaf.id, locale: 'de' })
      expect(missing.categorization?.length || 0).toBe(0)
      expect(translated.categorization?.at(-1)?.url).toBe('/page/middle/leaf')
    })

    test('should follow draft-only children after a shared move', async ({ payload }) => {
      const root = await createPage({ payload, slug: 'root' })
      const page = await createPage({ payload, parent: root.id, slug: 'page' })
      const query = {
        collection: 'pages',
        draft: true,
        locale: 'en',
        overrideAccess: true,
      } as const
      const child = await payload.create({
        ...query,
        data: { _status: 'draft', parent: page.id, slug: 'child', title: 'Child' },
      })

      const leaf = await payload.create({
        ...query,
        data: { _status: 'draft', parent: child.id, slug: 'leaf', title: 'Leaf' },
      })

      await payload.update({
        id: page.id,
        collection: 'pages',
        data: { _status: 'published', parent: null },
        locale: 'en',
        overrideAccess: true,
      })

      const pending = await payload.findByID({ ...query, id: leaf.id })

      expect(pending._status).toBe('draft')
      expect(pending.breadcrumbs?.at(-1)?.url).toBe('/page/child/leaf')
    })

    test('should refresh a locked child without replacing its draft or history', async ({
      payload,
    }) => {
      const a = await createPage({ payload, slug: 'a' })
      const page = await createPage({ payload, parent: a.id, slug: 'page' })
      const leaf = await createPage({ payload, parent: page.id, slug: 'leaf' })
      const query = {
        id: leaf.id,
        collection: 'pages',
        locale: 'de',
        overrideAccess: true,
        depth: 0,
      } as const

      await payload.update({ ...query, data: { _status: 'draft', title: 'Pending' }, draft: true })

      const lock = await payload.create({
        collection: 'payload-locked-documents',
        data: {
          document: { relationTo: 'pages', value: leaf.id },
          user: { relationTo: 'users', value: (await getEditor({ payload })).id },
        },
        overrideAccess: true,
      })
      const versions = async () =>
        (
          await payload.db.findVersions({
            collection: 'pages',
            limit: 0,
            sort: '-updatedAt',
            where: { parent: { equals: leaf.id } },
          })
        ).docs
      const before = await versions()
      const onFullTitleChange = vi.fn()

      try {
        await payload.update({
          id: page.id,
          collection: 'pages',
          context: { onFullTitleChange, trackPage: leaf.id },
          data: { _status: 'published', parent: null },
          locale: 'en',
          overrideAccess: true,
        })

        const live = await payload.findByID(query)
        const pending = await payload.findByID({ ...query, draft: true })
        const after = await versions()

        expect(live).toMatchObject({
          _status: 'published',
          fullTitle: 'de-page > de-leaf',
          title: 'de-leaf',
        })
        expect(pending).toMatchObject({
          _status: 'draft',
          fullTitle: 'de-page > Pending',
          title: 'Pending',
        })
        expect(pending.breadcrumbs?.at(-1)?.url).toBe('/de-page/de-leaf')
        expect(onFullTitleChange).toHaveBeenCalledWith('de', 'de-page > de-leaf')
        expect(onFullTitleChange).toHaveBeenCalledWith('de', 'de-page > Pending')
        expect(after.map(({ id }) => id)).toEqual(before.map(({ id }) => id))
        expect(after.filter((v) => !v.latest)).toEqual(before.filter((v) => !v.latest))
        expect(
          await payload.findByID({
            id: lock.id,
            collection: 'payload-locked-documents',
            overrideAccess: true,
            depth: 0,
          }),
        ).toMatchObject({ id: lock.id })
      } finally {
        await payload.delete({
          collection: 'payload-locked-documents',
          overrideAccess: true,
          where: { id: { equals: lock.id } },
        })
      }
    })

    test.for(['published', 'draft', 'pending draft'] as const)(
      'should preserve a concurrent %s edit during a shared move',
      async (status, { payload }) => {
        const a = await createPage({ payload, slug: 'a' })
        const page = await createPage({ payload, parent: a.id, slug: 'page' })
        const leaf = await createPage({ payload, parent: page.id, slug: 'leaf' })
        const query = {
          id: leaf.id,
          collection: 'pages',
          locale: 'de',
          overrideAccess: true,
        } as const
        const { hooks, versions } = payload.collections.pages.config
        const isDraft = status !== 'published'
        const isPending = status === 'pending draft'
        const nextStatus = isDraft ? 'draft' : 'published'

        if (!versions) {
          throw new Error('Expected page versions')
        }

        const max = versions.maxPerDoc

        if (isPending) {
          await payload.update({
            ...query,
            data: { _status: 'draft', title: 'Pending' },
            draft: true,
          })
        }

        // Commit another edit after the refresh has loaded the child, before its write.
        let hasEdited = false

        hooks.beforeChange.push(async ({ originalDoc, req }) => {
          if (
            !hasEdited &&
            originalDoc?.id === leaf.id &&
            req.locale === 'de' &&
            (!isPending || originalDoc._status === 'draft')
          ) {
            hasEdited = true

            await payload.update({
              ...query,
              data: { _status: nextStatus, title: 'New title' },
              draft: isDraft,
            })
          }
        })

        try {
          versions.maxPerDoc = 1

          const move = payload.update({
            id: page.id,
            collection: 'pages',
            data: { _status: 'published', parent: null },
            disableTransaction: true,
            locale: 'en',
            overrideAccess: true,
          })
          const result = await move.catch((error: unknown) => error)

          expect(hasEdited).toBe(true)
          expect(result).toMatchObject({ status: 409 })
        } finally {
          versions.maxPerDoc = max

          hooks.beforeChange.pop()
        }

        const editedCopy = await payload.findByID({ ...query, draft: isDraft })

        expect(editedCopy).toMatchObject({ _status: nextStatus, title: 'New title' })
        expect(editedCopy.breadcrumbs?.at(-1)).toMatchObject({
          label: 'New title',
          url: '/de-page/de-leaf',
        })

        const published = await payload.findByID(query)

        expect(published.title).toBe(isDraft ? 'de-leaf' : 'New title')
      },
    )

    test('should report a failed refresh and retain the pending edit with two versions', async ({
      payload,
    }) => {
      const a = await createPage({ payload, slug: 'a' })
      const page = await createPage({ payload, parent: a.id, slug: 'page' })
      const leaf = await createPage({ payload, parent: page.id, slug: 'leaf' })
      const query = {
        id: leaf.id,
        collection: 'pages',
        locale: 'en',
        overrideAccess: true,
      } as const
      await payload.update({ ...query, data: { _status: 'draft', title: 'Pending' }, draft: true })

      const { hooks, versions } = payload.collections.pages.config
      if (!versions) {
        throw new Error('Expected page versions')
      }
      const max = versions.maxPerDoc
      const onFullTitleChange = vi.fn()

      versions.maxPerDoc = 2

      hooks.beforeChange.unshift(({ data, originalDoc }) => {
        if (data?._status === 'draft' && originalDoc?.id === leaf.id) {
          throw new Error('Interrupted refresh')
        }
      })

      try {
        await expect(
          payload.update({
            ...query,
            id: page.id,
            context: { onFullTitleChange, trackPage: leaf.id },
            data: { _status: 'published', parent: null },
          }),
        ).rejects.toThrow('Interrupted refresh')
      } finally {
        hooks.beforeChange.shift()
        versions.maxPerDoc = max
      }

      expect(onFullTitleChange).not.toHaveBeenCalled()
      expect(await payload.findByID(query)).toMatchObject({ _status: 'published', title: 'leaf' })
      expect(await payload.findByID({ ...query, draft: true })).toMatchObject({
        _status: 'draft',
        title: 'Pending',
      })
    })

    test('should refresh custom breadcrumbs without versions', async ({ payload }) => {
      const options = { collection: 'categories', overrideAccess: true } as const
      const parent = await payload.create({ ...options, data: { name: 'parent' } })
      const child = await payload.create({
        ...options,
        data: { name: 'child', owner: parent.id },
        locale: 'de',
      })
      expect(child.categorization?.at(-1)?.url).toBe('/parent/child')

      await payload.update({ ...options, id: child.id, data: { owner: null }, locale: 'en' })
      const moved = await payload.findByID({
        ...options,
        id: child.id,
        fallbackLocale: false,
        locale: 'de',
      })
      expect(moved.categorization?.at(-1)?.url).toBe('/child')

      await payload.update({
        id: child.id,
        collection: 'categories',
        data: { owner: parent.id },
        locale: 'en',
        overrideAccess: true,
        select: { name: true },
      })

      const translated = await payload.findByID({
        id: child.id,
        collection: 'categories',
        fallbackLocale: false,
        locale: 'de',
        overrideAccess: true,
      })

      expect(translated.categorization?.at(-1)?.url).toBe('/parent/child')
    })
  })

  test.describe('versions', () => {
    const createdPageIDs: (number | string)[] = []

    test.afterEach(async ({ payload }) => {
      // Clean up in reverse order (children before parents)
      for (const id of [...createdPageIDs].reverse()) {
        await payload.delete({ collection: 'pages', id, overrideAccess: true })
      }
      createdPageIDs.length = 0
    })

    test('should preserve published version of child when parent is saved and child has unpublished draft', async ({
      payload,
    }) => {
      // Step 1: Create parent page and publish it
      const parentDoc = await payload.create({
        collection: 'pages',
        data: {
          title: 'Version Parent',
          slug: 'version-parent',
          _status: 'published',
        },
        overrideAccess: true,
      })
      createdPageIDs.push(parentDoc.id)

      // Step 2: Create child page and publish it
      const childDoc = await payload.create({
        collection: 'pages',
        data: {
          title: 'Version Child',
          slug: 'version-child',
          parent: parentDoc.id,
          _status: 'published',
        },
        overrideAccess: true,
      })
      createdPageIDs.push(childDoc.id)

      // Verify initial published state
      const initialPublished = await payload.findByID({
        id: childDoc.id,
        collection: 'pages',
        draft: false,
        overrideAccess: true,
      })
      expect(initialPublished._status).toBe('published')
      expect(initialPublished.breadcrumbs).toHaveLength(2)

      // Step 3: Make unpublished changes to child (creates a draft version)
      await payload.update({
        id: childDoc.id,
        collection: 'pages',
        data: {
          title: 'Version Child Draft Edit',
        },
        draft: true,
        overrideAccess: true,
      })

      // Step 4: Re-publish the parent (triggers resaveChildren)
      await payload.update({
        id: parentDoc.id,
        collection: 'pages',
        data: {
          title: 'Version Parent Updated',
          slug: 'version-parent-updated',
          _status: 'published',
        },
        overrideAccess: true,
      })

      // Step 5: Verify the child's published version is still accessible
      const publishedChild = await payload.findByID({
        id: childDoc.id,
        collection: 'pages',
        draft: false,
        overrideAccess: true,
      })

      expect(publishedChild).toBeDefined()
      expect(publishedChild._status).toBe('published')
      expect(publishedChild.breadcrumbs).toHaveLength(2)
      expect(publishedChild.breadcrumbs?.[0]?.url).toBe('/version-parent-updated')

      // Step 6: Verify the draft version is also still accessible
      const draftChild = await payload.findByID({
        id: childDoc.id,
        collection: 'pages',
        draft: true,
        overrideAccess: true,
      })

      expect(draftChild).toBeDefined()
      expect(draftChild.title).toBe('Version Child Draft Edit')
    })

    test('should update breadcrumbs for draft-only children when parent is saved', async ({
      payload,
    }) => {
      const parentDoc = await payload.create({
        collection: 'pages',
        data: {
          title: 'Draft Parent',
          slug: 'draft-parent',
          _status: 'published',
        },
        overrideAccess: true,
      })
      createdPageIDs.push(parentDoc.id)

      // Create a child that is never published (draft-only)
      const draftChild = await payload.create({
        collection: 'pages',
        data: {
          title: 'Draft Only Child',
          slug: 'draft-only-child',
          parent: parentDoc.id,
          _status: 'draft',
        },
        overrideAccess: true,
      })
      createdPageIDs.push(draftChild.id)

      expect(draftChild._status).toBe('draft')

      // Update the parent
      await payload.update({
        id: parentDoc.id,
        collection: 'pages',
        data: {
          title: 'Draft Parent Updated',
          slug: 'draft-parent-updated',
          _status: 'published',
        },
        overrideAccess: true,
      })

      // Draft-only child should have updated breadcrumbs
      const updatedDraftChild = await payload.findByID({
        id: draftChild.id,
        collection: 'pages',
        draft: true,
        overrideAccess: true,
      })

      expect(updatedDraftChild.breadcrumbs).toHaveLength(2)
      expect(updatedDraftChild.breadcrumbs?.[0]?.url).toBe('/draft-parent-updated')
    })

    test('should update breadcrumbs for both published and draft versions when parent changes', async ({
      payload,
    }) => {
      const parent = await payload.create({
        collection: 'pages',
        data: {
          title: 'Breadcrumb Parent',
          slug: 'breadcrumb-parent',
          _status: 'published',
        },
        overrideAccess: true,
      })
      createdPageIDs.push(parent.id)

      const child = await payload.create({
        collection: 'pages',
        data: {
          title: 'Breadcrumb Child',
          slug: 'breadcrumb-child',
          parent: parent.id,
          _status: 'published',
        },
        overrideAccess: true,
      })
      createdPageIDs.push(child.id)

      // Create draft edit on child
      await payload.update({
        id: child.id,
        collection: 'pages',
        data: {
          title: 'Breadcrumb Child Draft',
        },
        draft: true,
        overrideAccess: true,
      })

      // Update parent slug
      await payload.update({
        id: parent.id,
        collection: 'pages',
        data: {
          slug: 'breadcrumb-parent-updated',
          _status: 'published',
        },
        overrideAccess: true,
      })

      // Published child has updated breadcrumbs and is accessible
      const published = await payload.findByID({
        id: child.id,
        collection: 'pages',
        draft: false,
        overrideAccess: true,
      })

      expect(published._status).toBe('published')
      expect(published.breadcrumbs?.[0]?.url).toBe('/breadcrumb-parent-updated')

      // Draft child also has updated breadcrumbs
      const draft = await payload.findByID({
        id: child.id,
        collection: 'pages',
        draft: true,
        overrideAccess: true,
      })

      expect(draft._status).toBe('draft')
      expect(draft.title).toBe('Breadcrumb Child Draft')
      expect(draft.breadcrumbs?.[0]?.url).toBe('/breadcrumb-parent-updated')
    })
  })

  test.describe('scheduled publish', () => {
    test('should allow scheduled publish on a collection with a nested-docs breadcrumbs field', async ({
      payload,
    }) => {
      const draft = await payload.create({
        collection: 'pages',
        data: {
          title: 'Scheduled Page',
          slug: 'scheduled-page',
        },
        draft: true,
        overrideAccess: true,
      })

      expect(draft._status).toBe('draft')

      // The scheduled job publishes every locale, so each one needs a title and slug.
      for (const locale of ['de', 'es'] as const) {
        await payload.update({
          id: draft.id,
          collection: 'pages',
          data: { slug: 'scheduled-page', title: 'Scheduled Page' },
          draft: true,
          locale,
          overrideAccess: true,
        })
      }

      const currentDate = new Date()

      await payload.jobs.queue({
        input: {
          doc: {
            relationTo: 'pages',
            // The real schedule-publish UI always sends this as a string
            // (it comes from client-side form/relationship-picker state),
            // regardless of the collection's actual ID type. Cast explicitly
            // here to reproduce that instead of relying on the incidental
            // JS type of `draft.id` in a Local API call.
            value: String(draft.id),
          },
        },
        task: 'schedulePublish',
        waitUntil: new Date(currentDate.getTime() + 3000),
        overrideAccess: true,
      })

      await wait(4000)

      await payload.jobs.run({ overrideAccess: true })

      const retrieved = await payload.findByID({
        id: draft.id,
        collection: 'pages',
        draft: false,
        overrideAccess: true,
      })

      expect(retrieved._status).toBe('published')

      await payload.delete({ collection: 'pages', id: draft.id, overrideAccess: true })
    })
  })

  test.describe('overrides', () => {
    let collection
    test.beforeEach(({ payload }) => {
      collection = payload.config.collections.find(({ slug }) => slug === 'categories')
    })

    test('should allow overriding breadcrumbs field', () => {
      const breadcrumbField = collection.fields.find(
        (field) => field.type === 'array' && field.name === 'categorization',
      ) as ArrayField
      const customField = breadcrumbField.fields.find(
        (field) => field.type === 'text' && field.name === 'test',
      ) as ArrayField

      expect(breadcrumbField.admin.description).toStrictEqual('custom')
      expect(customField).toBeDefined()
      expect(breadcrumbField.admin.readOnly).toStrictEqual(true)
      expect(breadcrumbField.admin.readOnly).toStrictEqual(true)
    })

    test('should allow overriding parent field', () => {
      const parentField = collection.fields.find(
        (field) => field.type === 'relationship' && field.name === 'owner',
      ) as RelationshipField

      expect(parentField.admin.description).toStrictEqual('custom')
    })

    test('should allow custom breadcrumb and parent slugs', async ({ payload }) => {
      const parent = await payload.create({
        collection: 'categories',
        data: {
          name: 'Archive',
        },
        overrideAccess: true,
      })
      const child = await payload.create({
        collection: 'categories',
        data: {
          name: 'child',
          owner: parent.id,
        },
        overrideAccess: true,
      })
      const grandchild = await payload.create({
        collection: 'categories',
        data: {
          name: 'grandchild',
          owner: child.id,
        },
        overrideAccess: true,
      })

      expect(grandchild.categorization[0].doc).toStrictEqual(parent.id)
      expect(grandchild.categorization[0].label).toStrictEqual('Archive')
      expect(grandchild.categorization[1].doc).toStrictEqual(child.id)
      expect(grandchild.categorization[1].label).toStrictEqual('child')
      expect(grandchild.categorization[2].label).toStrictEqual('grandchild')
      const req = await createPayloadRequest({ payload, user: await getEditor({ payload }) })
      const collection = payload.collections.categories!.config
      const populatedChild = { ...child, owner: parent }
      const parents = await getParents(req, { parentFieldSlug: 'owner' }, collection, {
        ...grandchild,
        owner: populatedChild,
      })
      expect.soft(parents).toEqual([parent, populatedChild])
      const args = {
        collection,
        context: req.context,
        operation: 'update' as const,
        originalDoc: grandchild,
        overrideAccess: false,
        req,
      }
      const config = {
        collections: ['categories' as const],
        parentFieldSlug: 'owner',
        breadcrumbsFieldSlug: 'categorization',
        generateURL: (docs: Record<string, unknown>[]) =>
          docs.reduce((url, doc) => `${url}/${String(doc.name)}`, ''),
      }
      const checked = await populateBreadcrumbsBeforeChange(config)({ ...args, data: {} })
      const legacy = await populateBreadcrumbsBeforeChange({ ...config, overrideAccess: true })({
        ...args,
        data: {},
      })
      expect(checked.categorization.map(({ doc }: { doc: unknown }) => doc)).toEqual([
        child.id,
        grandchild.id,
      ])
      expect(legacy.categorization.map(({ doc }: { doc: unknown }) => doc)).toEqual([
        parent.id,
        child.id,
        grandchild.id,
      ])
      expect(legacy.categorization.at(-1).url).toBe('/Archive/child/grandchild')
    })
  })

  test.describe('circular parent relationships', () => {
    // Writes the parent straight to the database, skipping hooks and validation, the way a
    // migration or a direct adapter write would
    const setOwnerWithoutHooks = async ({
      id,
      ownerID,
      payload,
    }: {
      id: number | string
      ownerID: null | number | string
      payload: Payload
    }) => {
      await payload.db.updateOne({
        id,
        collection: 'categories',
        data: { owner: ownerID },
      })
    }

    // The parent field's own filterOptions also throw a ValidationError, so match the loop message
    const expectLoopError = async ({
      operation,
      path,
    }: {
      operation: Promise<unknown>
      path: string
    }) => {
      const error = await operation.then(
        () => undefined,
        (err: unknown) => err,
      )

      expect(error).toBeInstanceOf(ValidationError)
      expect(error).toMatchObject({
        data: { errors: [{ message: expect.stringContaining('loop'), path }] },
      })
    }

    const createLoop = async ({ payload }: { payload: Payload }) => {
      const first = await payload.create({
        collection: 'categories',
        data: { name: 'first' },
        overrideAccess: true,
      })
      const second = await payload.create({
        collection: 'categories',
        data: { name: 'second', owner: first.id },
        overrideAccess: true,
      })

      await setOwnerWithoutHooks({ id: first.id, ownerID: second.id, payload })

      return { first, second }
    }

    test('should reject a parent that closes a loop through another locale', async ({
      payload,
    }) => {
      const first = await payload.create({
        collection: 'categories',
        data: { name: 'first' },
        overrideAccess: true,
      })
      const second = await payload.create({
        collection: 'categories',
        data: { name: 'second', owner: first.id },
        locale: 'de',
        overrideAccess: true,
      })

      await expectLoopError({
        operation: payload.update({
          id: first.id,
          collection: 'categories',
          data: { owner: second.id },
          locale: 'en',
          overrideAccess: true,
        }),
        path: 'owner',
      })

      const storedFirst = await payload.findByID({
        id: first.id,
        collection: 'categories',
        overrideAccess: true,
      })

      expect(storedFirst.owner).toBeFalsy()
    })

    test('should reject saving a document that is already part of a stored loop', async ({
      payload,
    }) => {
      const { first } = await createLoop({ payload })

      await expectLoopError({
        operation: payload.update({
          id: first.id,
          collection: 'categories',
          data: { name: 'first updated' },
          overrideAccess: true,
        }),
        path: 'owner',
      })

      const storedFirst = await payload.findByID({
        id: first.id,
        collection: 'categories',
        overrideAccess: true,
      })

      expect(storedFirst.name).toBe('first')
    })

    test('should stop building breadcrumbs when an ancestor loop is reached', async ({
      payload,
    }) => {
      const { first, second } = await createLoop({ payload })

      const child = await payload.create({
        collection: 'categories',
        data: { name: 'child', owner: first.id },
        overrideAccess: true,
      })

      const storedChild = await payload.findByID({
        id: child.id,
        collection: 'categories',
        overrideAccess: true,
      })

      expect(storedChild.categorization.map((crumb) => crumb.doc)).toStrictEqual([
        second.id,
        first.id,
        child.id,
      ])
    })

    test('should break a stored loop when the parent is cleared', async ({ payload }) => {
      const { first, second } = await createLoop({ payload })

      await payload.update({
        id: first.id,
        collection: 'categories',
        data: { owner: null },
        overrideAccess: true,
      })

      const storedSecond = await payload.findByID({
        id: second.id,
        collection: 'categories',
        overrideAccess: true,
      })

      expect(storedSecond.categorization.map((crumb) => crumb.doc)).toStrictEqual([
        first.id,
        second.id,
      ])
    })

    test('should publish a parent when a child draft points back at it', async ({ payload }) => {
      const child = await payload.create({
        collection: 'pages',
        data: { slug: 'child', _status: 'published', title: 'child' },
        overrideAccess: true,
      })
      const parent = await payload.create({
        collection: 'pages',
        data: { slug: 'parent', _status: 'published', title: 'parent' },
        overrideAccess: true,
      })

      await payload.update({
        id: child.id,
        collection: 'pages',
        data: { _status: 'draft', parent: parent.id },
        draft: true,
        overrideAccess: true,
      })

      const publishedParent = await payload.update({
        id: parent.id,
        collection: 'pages',
        data: { _status: 'published', parent: child.id },
        overrideAccess: true,
      })

      expect(publishedParent.parent).toBeTruthy()

      // Publishing the child's draft now would close the loop
      await expectLoopError({
        operation: payload.update({
          id: child.id,
          collection: 'pages',
          data: { _status: 'published' },
          overrideAccess: true,
        }),
        path: 'parent',
      })
    })

    test('should save a draft whose new parent is still published under it', async ({
      payload,
    }) => {
      const parent = await payload.create({
        collection: 'pages',
        data: { slug: 'parent', _status: 'published', title: 'parent' },
        overrideAccess: true,
      })
      const child = await payload.create({
        collection: 'pages',
        data: { slug: 'child', _status: 'published', parent: parent.id, title: 'child' },
        overrideAccess: true,
      })

      await payload.update({
        id: child.id,
        collection: 'pages',
        data: { _status: 'draft', parent: null },
        draft: true,
        overrideAccess: true,
      })

      const draftParent = await payload.update({
        id: parent.id,
        collection: 'pages',
        data: { _status: 'draft', parent: child.id },
        draft: true,
        overrideAccess: true,
      })

      expect(draftParent.parent).toBeTruthy()

      // The child is still published under the parent, so publishing the parent's draft is a loop
      await expectLoopError({
        operation: payload.update({
          id: parent.id,
          collection: 'pages',
          data: { _status: 'published' },
          overrideAccess: true,
        }),
        path: 'parent',
      })
    })
  })
})
