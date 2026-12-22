import type { ArrayField, DataFromCollectionSlug, Payload, RelationshipField, Where } from 'payload'

import { getParents } from '@payloadcms/plugin-nested-docs'
import path from 'path'
import { createLocalReq, ValidationError } from 'payload'
import { wait } from 'payload/shared'
import { fileURLToPath } from 'url'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'

import type { GenerateURL } from '../../packages/plugin-nested-docs/src/types.js'
import type { Page } from './payload-types.js'

import { populateBreadcrumbsBeforeChange } from '../../packages/plugin-nested-docs/src/hooks/populateBreadcrumbsBeforeChange.js'
import { resaveChildren } from '../../packages/plugin-nested-docs/src/hooks/resaveChildren.js'
import { initPayloadInt } from '../__helpers/shared/initPayloadInt.js'
import { editor } from './shared.js'

let payload: Payload

const filename = fileURLToPath(import.meta.url)
const dirname = path.dirname(filename)

describe('@payloadcms/plugin-nested-docs', () => {
  let user: Awaited<ReturnType<typeof getEditor>>
  const createdCategoryIDs: DataFromCollectionSlug<'categories'>['id'][] = []
  const getEditor = async () => {
    const {
      docs: [doc],
    } = await payload.find({ collection: 'users', where: { email: { equals: editor.email } } })
    return { ...doc, collection: 'users' as const }
  }
  afterEach(async () => {
    for (const id of createdCategoryIDs.reverse()) {
      await payload.delete({ collection: 'categories', id })
    }
    createdCategoryIDs.length = 0
  })
  beforeAll(async () => {
    ;({ payload } = await initPayloadInt(dirname))
    user = await getEditor()
  })

  afterAll(async () => {
    await payload.destroy()
  })

  describe('seed', () => {
    it('should populate two levels of breadcrumbs', async () => {
      const query = await payload.find({
        collection: 'pages',
        where: {
          slug: {
            equals: 'child-page',
          },
        },
      })

      expect(query.docs[0].breadcrumbs).toHaveLength(2)
    })

    it('should populate three levels of breadcrumbs', async () => {
      const query = await payload.find({
        collection: 'pages',
        where: {
          slug: {
            equals: 'grandchild-page',
          },
        },
      })

      expect(query.docs[0].breadcrumbs).toHaveLength(3)
      expect(query.docs[0].breadcrumbs[0].url).toStrictEqual('/parent-page')
      expect(query.docs[0].breadcrumbs[1].url).toStrictEqual('/parent-page/child-page')
      expect(query.docs[0].breadcrumbs[2].url).toStrictEqual(
        '/parent-page/child-page/grandchild-page',
      )
    })

    it('should update more than 10 (default limit) breadcrumbs', async () => {
      // create a parent doc
      const parentDoc = await payload.create({
        collection: 'pages',
        data: {
          title: '11 children',
          slug: '11-children',
        },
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
      })

      const firstUpdatedChildBreadcrumbs = docs[0]?.breadcrumbs
      const lastUpdatedChildBreadcrumbs = docs[10]?.breadcrumbs

      expect(firstUpdatedChildBreadcrumbs).toHaveLength(2)
      // @ts-ignore
      expect(firstUpdatedChildBreadcrumbs[0].url).toStrictEqual('/11-children-updated')

      expect(firstUpdatedChildBreadcrumbs).toBeDefined()
      // @ts-ignore
      expect(lastUpdatedChildBreadcrumbs[0].url).toStrictEqual('/11-children-updated')
    })

    it('should return breadcrumbs as an array of objects', async () => {
      const parentDoc = await payload.create({
        collection: 'pages',
        data: {
          title: 'parent doc',
          slug: 'parent-doc',
          _status: 'published',
        },
      })

      const childDoc = await payload.create({
        collection: 'pages',
        data: {
          title: 'child doc',
          slug: 'child-doc',
          parent: parentDoc.id,
          _status: 'published',
        },
      })

      // expect breadcrumbs to be an array
      expect(childDoc.breadcrumbs).toBeInstanceOf(Array)
      expect(childDoc.breadcrumbs).toBeDefined()

      // expect each to be objects
      childDoc.breadcrumbs?.map((breadcrumb) => {
        expect(breadcrumb).toBeInstanceOf(Object)
      })
    })

    it('should update child doc breadcrumb without affecting any other data', async () => {
      const parentDoc = await payload.create({
        collection: 'pages',
        data: {
          title: 'parent doc',
          slug: 'parent',
        },
      })

      const childDoc = await payload.create({
        collection: 'pages',
        data: {
          title: 'child doc',
          slug: 'child',
          parent: parentDoc.id,
          _status: 'published',
        },
      })

      await payload.update({
        collection: 'pages',
        id: parentDoc.id,
        data: {
          title: 'parent updated',
          slug: 'parent-updated',
          _status: 'published',
        },
      })

      const updatedChild = await payload
        .find({
          collection: 'pages',
          where: {
            id: {
              equals: childDoc.id,
            },
          },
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

  describe('breadcrumb access', () => {
    it('should exclude descendants after a restricted save without exposing hidden IDs', async () => {
      const create = async (name: string, owner?: DataFromCollectionSlug<'categories'>['id']) => {
        const doc = await payload.create({ collection: 'categories', data: { name, owner } })
        createdCategoryIDs.push(doc.id)
        return doc
      }
      const root = await create('Archive')
      const section = await create('Guides', root.id)
      const article = await create('Article', section.id)
      const req = await createLocalReq({ user }, payload)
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
      const parent = payload.collections.categories.config.fields.find(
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

    it('should leave unreadable descendants unchanged during an editor refresh', async () => {
      const create = async (name: string, owner?: DataFromCollectionSlug<'categories'>['id']) => {
        const doc = await payload.create({ collection: 'categories', data: { name, owner } })
        createdCategoryIDs.push(doc.id)
        return doc
      }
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
        user,
      })
      expect((await read(hidden.id)).categorization).toEqual(beforeHidden.categorization)
      expect((await read(leaf.id)).categorization).toEqual(beforeLeaf.categorization)
    })
  })

  describe('versions', () => {
    const createdPageIDs: (number | string)[] = []

    afterEach(async () => {
      vi.restoreAllMocks()

      // Clean up in reverse order (children before parents)
      for (const id of [...createdPageIDs].reverse()) {
        await payload.delete({ collection: 'pages', id })
      }
      createdPageIDs.length = 0
    })

    const createPage = async ({ slug, parent }: { parent?: Page['id']; slug: string }) => {
      const page = await payload.create({
        collection: 'pages',
        data: { slug, _status: 'published', parent, title: slug },
        depth: 0,
      })

      createdPageIDs.push(page.id)

      return page
    }

    const createTree = async () => {
      const parent = await createPage({ slug: 'parent' })
      const child = await createPage({ slug: 'child', parent: parent.id })
      const grandchild = await createPage({ slug: 'grandchild', parent: child.id })

      return { child, grandchild, parent }
    }

    const createStaleBranches = async () => {
      const { grandchild, parent } = await createTree()
      const sibling = await createPage({ slug: 'sibling', parent: parent.id })
      const other = await createPage({ slug: 'other', parent: sibling.id })

      for (const { id } of [grandchild, other]) {
        await payload.db.updateOne({ id, collection: 'pages', data: { slug: 'imported' } })
      }

      return { grandchild, other, parent }
    }

    const refreshChildren = async (parent: Page, generateURL: GenerateURL) => {
      const refresh = resaveChildren({
        collections: ['pages'],
        generateLabel: (_, doc) => doc.title as string,
        generateURL,
      })
      const req = await createLocalReq({}, payload)

      await refresh({
        collection: payload.collections.pages.config,
        context: req.context,
        data: {},
        doc: parent,
        operation: 'update',
        overrideAccess: true,
        previousDoc: parent,
        req,
      })
    }

    const getPageState = async ({ id }: Page) => {
      const page = await payload.findByID({ id, collection: 'pages', depth: 0 })
      const { totalDocs } = await payload.findVersions({
        collection: 'pages',
        depth: 0,
        where: { parent: { equals: id } },
      })

      return { updatedAt: page.updatedAt, versions: totalDocs }
    }

    it('should preserve descendant timestamps and versions when breadcrumbs are unchanged', async () => {
      const { child, grandchild, parent } = await createTree()

      await payload.update({
        id: child.id,
        collection: 'pages',
        data: { title: 'Pending edit' },
        draft: true,
      })

      const childBefore = await getPageState(child)
      const grandchildBefore = await getPageState(grandchild)

      await payload.update({
        id: parent.id,
        collection: 'pages',
        data: { _status: 'published', title: parent.title },
      })

      expect(await getPageState(child)).toEqual(childBefore)
      expect(await getPageState(grandchild)).toEqual(grandchildBefore)
    })

    it('should repair a stale grandchild through an unchanged child and keep its newer draft', async () => {
      const { child, grandchild, parent } = await createTree()

      // Simulate an import that changed the published slug without running hooks.
      await payload.db.updateOne({
        id: grandchild.id,
        collection: 'pages',
        data: { slug: 'imported' },
      })

      await payload.update({
        id: grandchild.id,
        collection: 'pages',
        data: { slug: 'grandchild', title: 'Pending edit' },
        draft: true,
      })

      const before = await getPageState(child)

      await payload.update({
        id: parent.id,
        collection: 'pages',
        data: { _status: 'published' },
      })

      const published = await payload.findByID({ id: grandchild.id, collection: 'pages', depth: 0 })
      const pending = await payload.findByID({
        id: grandchild.id,
        collection: 'pages',
        draft: true,
      })

      expect(await getPageState(child)).toEqual(before)
      expect(published.breadcrumbs?.at(-1)?.url).toBe('/parent/child/imported')
      expect(pending).toMatchObject({ _status: 'draft', title: 'Pending edit' })
    })

    it.each(['parent', 'old-parent'])(
      'should keep a moved draft latest when its published copy is repaired deeper in the tree (draft ancestor: %s)',
      async (slug) => {
        const { child, grandchild, parent } = await createTree()

        // Only the draft sees the temporary ancestor slug. The published child still matches.
        await payload.db.updateOne({ id: parent.id, collection: 'pages', data: { slug } })
        await payload.update({
          id: grandchild.id,
          collection: 'pages',
          data: { slug: 'draft', parent: parent.id, title: 'Pending edit' },
          draft: true,
        })
        await payload.db.updateOne({
          id: grandchild.id,
          collection: 'pages',
          data: { slug: 'imported' },
        })

        await payload.update({
          id: parent.id,
          collection: 'pages',
          data: { slug: 'parent', _status: 'published' },
        })

        const query = { id: grandchild.id, collection: 'pages', depth: 0 } as const
        const published = await payload.findByID(query)
        const pending = await payload.findByID({ ...query, draft: true })

        expect(published.parent).toBe(child.id)
        expect(published.breadcrumbs?.at(-1)?.url).toBe('/parent/child/imported')
        expect(pending).toMatchObject({
          _status: 'draft',
          parent: parent.id,
          title: 'Pending edit',
        })
        expect(pending.breadcrumbs?.at(-1)?.url).toBe('/parent/draft')
      },
    )

    it('should refresh a moved draft when an afterRead hook populates its parent', async () => {
      const { child } = await createTree()
      const destination = await createPage({ slug: 'destination' })

      await payload.update({
        id: child.id,
        collection: 'pages',
        data: { parent: destination.id },
        draft: true,
      })

      const { afterRead } = payload.collections.pages.config.hooks

      afterRead.push(async ({ doc, req }) => {
        if (doc.id === child.id && doc._status === 'draft') {
          doc.parent = await payload.findByID({
            id: destination.id,
            collection: 'pages',
            depth: 0,
            req,
          })
        }

        return doc
      })

      try {
        await payload.update({
          id: destination.id,
          collection: 'pages',
          data: { slug: 'moved', _status: 'published' },
        })
      } finally {
        afterRead.pop()
      }

      const draft = await payload.findByID({ id: child.id, collection: 'pages', draft: true })

      expect(draft.breadcrumbs?.at(-1)?.url).toBe('/moved/child')
    })

    it('should leave both versions untouched when generating the draft breadcrumb fails', async () => {
      const { child, parent } = await createTree()
      const failure = new Error('Could not generate draft URL')
      const logged = vi.spyOn(payload.logger, 'error').mockImplementation(() => {})

      await payload.update({
        id: child.id,
        collection: 'pages',
        data: { title: 'Pending edit' },
        draft: true,
      })
      await payload.db.updateOne({ id: child.id, collection: 'pages', data: { slug: 'imported' } })

      const before = await getPageState(child)

      await refreshChildren(parent, (docs, doc) => {
        if (doc._status === 'draft') {
          throw failure
        }

        return docs.map(({ slug }) => `/${String(slug)}`).join('')
      })

      const draft = await payload.findByID({ id: child.id, collection: 'pages', draft: true })

      expect(logged).toHaveBeenCalledWith(failure)
      expect(draft).toMatchObject({ _status: 'draft', title: 'Pending edit' })
      expect(await getPageState(child)).toEqual(before)
    })

    it('should repair a sibling branch when generating a grandchild breadcrumb fails', async () => {
      const { grandchild, other, parent } = await createStaleBranches()
      const failure = new Error('Could not generate URL')
      const logged = vi.spyOn(payload.logger, 'error').mockImplementation(() => {})
      let failedID: unknown

      await refreshChildren(parent, (docs, doc) => {
        // Fail the first branch regardless of the database's document order.
        if (docs.length === 3 && !failedID) {
          failedID = doc.id
          throw failure
        }

        return docs.map(({ slug }) => `/${String(slug)}`).join('')
      })

      const repaired = await payload.findByID({
        id: failedID === grandchild.id ? other.id : grandchild.id,
        collection: 'pages',
        depth: 0,
      })

      expect(logged).toHaveBeenCalledWith(failure)
      expect(repaired.breadcrumbs?.at(-1)?.url).toMatch(/\/imported$/)
    })

    it('should isolate a failed grandchild lookup outside a transaction', async () => {
      const { grandchild, other, parent } = await createStaleBranches()
      const failure = new Error('Could not look up grandchildren')
      const logged = vi.spyOn(payload.logger, 'error').mockImplementation(() => {})
      const { beforeRead } = payload.collections.pages.config.hooks

      beforeRead.push(({ doc }) => {
        if (doc.id === grandchild.id) {
          throw failure
        }

        return doc
      })

      try {
        await payload.update({
          id: parent.id,
          collection: 'pages',
          data: { _status: 'published' },
          disableTransaction: true,
        })
      } finally {
        beforeRead.pop()
      }

      const repaired = await payload.findByID({ id: other.id, collection: 'pages', depth: 0 })

      expect(logged).toHaveBeenCalledWith(failure)
      expect(repaired.breadcrumbs?.at(-1)?.url).toBe('/parent/sibling/imported')
    })

    it.for(['read', 'write'])(
      'should stop sibling repairs when a descendant %s rolls back the parent transaction',
      async (operation, { skip }) => {
        const { grandchild, other, parent } = await createStaleBranches()
        const failure = new Error('Descendant operation failed')
        const { beforeChange, beforeRead } = payload.collections.pages.config.hooks
        const req = await createLocalReq({}, payload)
        let failed = false

        vi.spyOn(payload.logger, 'error').mockImplementation(() => {})

        const before = [await getPageState(grandchild), await getPageState(other)]
        const transactionID = await payload.db.beginTransaction()

        if (transactionID == null) {
          return skip('This adapter has transactions disabled')
        }

        req.transactionID = transactionID

        beforeRead.push(({ doc }) => {
          if (operation === 'read' && doc.id === grandchild.id) {
            throw failure
          }

          return doc
        })
        beforeChange.push(({ data, originalDoc }) => {
          if (operation === 'write' && originalDoc.id !== parent.id && !failed) {
            failed = true
            throw failure
          }

          return data
        })

        try {
          await expect(
            payload.update({
              id: parent.id,
              collection: 'pages',
              data: { _status: 'published' },
              req,
            }),
          ).rejects.toThrow(failure)
        } finally {
          beforeChange.pop()
          beforeRead.pop()

          if (req.transactionID) {
            await payload.db.rollbackTransaction(transactionID)
          }
        }

        expect([await getPageState(grandchild), await getPageState(other)]).toEqual(before)
      },
    )

    it.each(['parent', 'renamed'])(
      'should report an invalid grandchild even when the parent slug becomes "%s"',
      async (slug) => {
        const { grandchild, parent } = await createTree()
        const { beforeChange } = payload.collections.pages.config.hooks

        vi.spyOn(payload.logger, 'error').mockImplementation(() => {})
        await payload.db.updateOne({
          id: grandchild.id,
          collection: 'pages',
          data: { slug: 'imported' },
        })

        beforeChange.push(({ data, originalDoc }) => {
          if (originalDoc.id === grandchild.id) {
            throw new ValidationError({
              collection: 'pages',
              errors: [{ message: 'Invalid title', path: 'title' }],
            })
          }

          return data
        })

        try {
          await expect(
            payload.update({
              id: parent.id,
              collection: 'pages',
              data: { slug, _status: 'published' },
            }),
          ).rejects.toMatchObject({
            message: 'Could not publish or save changes: One or more children are invalid.',
            status: 400,
          })
        } finally {
          beforeChange.pop()
        }
      },
    )

    it('should update descendant labels when only the parent title changes', async () => {
      const { grandchild, parent } = await createTree()

      await payload.update({
        id: parent.id,
        collection: 'pages',
        data: { title: 'Renamed' },
      })

      const updated = await payload.findByID({ id: grandchild.id, collection: 'pages', depth: 0 })

      expect(updated.breadcrumbs?.[0]).toMatchObject({ label: 'Renamed', url: '/parent' })
    })

    it('should update descendant URLs when only the parent slug changes', async () => {
      const { grandchild, parent } = await createTree()

      await payload.update({
        id: parent.id,
        collection: 'pages',
        data: { slug: 'renamed' },
      })

      const updated = await payload.findByID({ id: grandchild.id, collection: 'pages', depth: 0 })

      expect(updated.breadcrumbs?.map((row) => row.url)).toEqual([
        '/renamed',
        '/renamed/child',
        '/renamed/child/grandchild',
      ])
    })

    it('should update ancestor IDs after a move even when labels and URLs are identical', async () => {
      const first = await createPage({ slug: 'section' })
      const second = await createPage({ slug: 'section' })
      const parent = await createPage({ slug: 'parent', parent: first.id })
      const child = await createPage({ slug: 'child', parent: parent.id })

      await payload.update({
        id: parent.id,
        collection: 'pages',
        data: { parent: second.id },
      })

      const updated = await payload.findByID({ id: child.id, collection: 'pages', depth: 0 })

      expect(updated.breadcrumbs?.map((row) => row.doc)).toEqual([second.id, parent.id, child.id])
    })

    it('should preserve published version of child when parent is saved and child has unpublished draft', async () => {
      // Step 1: Create parent page and publish it
      const parentDoc = await payload.create({
        collection: 'pages',
        data: {
          title: 'Version Parent',
          slug: 'version-parent',
          _status: 'published',
        },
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
      })
      createdPageIDs.push(childDoc.id)

      // Verify initial published state
      const initialPublished = await payload.findByID({
        id: childDoc.id,
        collection: 'pages',
        draft: false,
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
      })

      // Step 5: Verify the child's published version is still accessible
      const publishedChild = await payload.findByID({
        id: childDoc.id,
        collection: 'pages',
        draft: false,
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
      })

      expect(draftChild).toBeDefined()
      expect(draftChild.title).toBe('Version Child Draft Edit')
    })

    it('should update breadcrumbs for draft-only children when parent is saved', async () => {
      const parentDoc = await payload.create({
        collection: 'pages',
        data: {
          title: 'Draft Parent',
          slug: 'draft-parent',
          _status: 'published',
        },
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
      })

      // Draft-only child should have updated breadcrumbs
      const updatedDraftChild = await payload.findByID({
        id: draftChild.id,
        collection: 'pages',
        draft: true,
      })

      expect(updatedDraftChild.breadcrumbs).toHaveLength(2)
      expect(updatedDraftChild.breadcrumbs?.[0]?.url).toBe('/draft-parent-updated')
    })

    it('should update breadcrumbs for both published and draft versions when parent changes', async () => {
      const parent = await payload.create({
        collection: 'pages',
        data: {
          title: 'Breadcrumb Parent',
          slug: 'breadcrumb-parent',
          _status: 'published',
        },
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
      })

      // Update parent slug
      await payload.update({
        id: parent.id,
        collection: 'pages',
        data: {
          slug: 'breadcrumb-parent-updated',
          _status: 'published',
        },
      })

      // Published child has updated breadcrumbs and is accessible
      const published = await payload.findByID({
        id: child.id,
        collection: 'pages',
        draft: false,
      })

      expect(published._status).toBe('published')
      expect(published.breadcrumbs?.[0]?.url).toBe('/breadcrumb-parent-updated')

      // Draft child also has updated breadcrumbs
      const draft = await payload.findByID({
        id: child.id,
        collection: 'pages',
        draft: true,
      })

      expect(draft._status).toBe('draft')
      expect(draft.title).toBe('Breadcrumb Child Draft')
      expect(draft.breadcrumbs?.[0]?.url).toBe('/breadcrumb-parent-updated')
    })
  })

  describe('scheduled publish', () => {
    it('should allow scheduled publish on a collection with a nested-docs breadcrumbs field', async () => {
      const draft = await payload.create({
        collection: 'pages',
        data: {
          title: 'Scheduled Page',
          slug: 'scheduled-page',
        },
        draft: true,
      })

      expect(draft._status).toBe('draft')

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
      })

      await wait(4000)

      await payload.jobs.run()

      const retrieved = await payload.findByID({
        id: draft.id,
        collection: 'pages',
        draft: false,
      })

      expect(retrieved._status).toBe('published')

      await payload.delete({ collection: 'pages', id: draft.id })
    })
  })

  describe('overrides', () => {
    let collection
    beforeAll(() => {
      collection = payload.config.collections.find(({ slug }) => slug === 'categories')
    })

    it('should allow overriding breadcrumbs field', () => {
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

    it('should allow overriding parent field', () => {
      const parentField = collection.fields.find(
        (field) => field.type === 'relationship' && field.name === 'owner',
      ) as RelationshipField

      expect(parentField.admin.description).toStrictEqual('custom')
    })

    it('should allow custom breadcrumb and parent slugs', async () => {
      const parent = await payload.create({
        collection: 'categories',
        data: {
          name: 'Archive',
        },
        overrideAccess: true,
      })
      createdCategoryIDs.push(parent.id)
      const child = await payload.create({
        collection: 'categories',
        data: {
          name: 'child',
          owner: parent.id,
        },
        overrideAccess: true,
      })
      createdCategoryIDs.push(child.id)
      const grandchild = await payload.create({
        collection: 'categories',
        data: {
          name: 'grandchild',
          owner: child.id,
        },
        overrideAccess: true,
      })
      createdCategoryIDs.push(grandchild.id)

      expect(grandchild.categorization[0].doc).toStrictEqual(parent.id)
      expect(grandchild.categorization[0].label).toStrictEqual('Archive')
      expect(grandchild.categorization[1].doc).toStrictEqual(child.id)
      expect(grandchild.categorization[1].label).toStrictEqual('child')
      expect(grandchild.categorization[2].label).toStrictEqual('grandchild')
      const req = await createLocalReq({ user }, payload)
      const collection = payload.collections.categories.config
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

  describe('circular parent relationships', () => {
    const createdCategoryIDs: (number | string)[] = []
    const createdPageIDs: (number | string)[] = []

    afterEach(async () => {
      for (const id of createdPageIDs) {
        await payload.delete({ id, collection: 'pages' })
      }

      createdPageIDs.length = 0

      // Clear every parent first so deleting a document never walks a loop
      for (const id of createdCategoryIDs) {
        await setOwnerWithoutHooks({ id, ownerID: null })
      }

      for (const id of createdCategoryIDs) {
        await payload.delete({ id, collection: 'categories' })
      }

      createdCategoryIDs.length = 0
    })

    // Writes the parent straight to the database, skipping hooks and validation, the way a
    // migration or a direct adapter write would
    const setOwnerWithoutHooks = async ({
      id,
      ownerID,
    }: {
      id: number | string
      ownerID: null | number | string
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

    const createCategory = async ({
      name,
      locale,
      owner,
    }: {
      locale?: 'de' | 'en' | 'es'
      name: string
      owner?: number | string
    }) => {
      const category = await payload.create({
        collection: 'categories',
        data: { name, owner },
        locale,
      })

      createdCategoryIDs.push(category.id)

      return category
    }

    const createLoop = async () => {
      const first = await createCategory({ name: 'first' })
      const second = await createCategory({ name: 'second', owner: first.id })

      await setOwnerWithoutHooks({ id: first.id, ownerID: second.id })

      return { first, second }
    }

    it('should reject a parent that closes a loop through another locale', async () => {
      const first = await createCategory({ name: 'first' })
      const second = await createCategory({ name: 'second', locale: 'de', owner: first.id })

      await expectLoopError({
        operation: payload.update({
          id: first.id,
          collection: 'categories',
          data: { owner: second.id },
          locale: 'en',
        }),
        path: 'owner',
      })

      const storedFirst = await payload.findByID({ id: first.id, collection: 'categories' })

      expect(storedFirst.owner).toBeFalsy()
    })

    it('should reject saving a document that is already part of a stored loop', async () => {
      const { first } = await createLoop()

      await expectLoopError({
        operation: payload.update({
          id: first.id,
          collection: 'categories',
          data: { name: 'first updated' },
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

    it('should stop building breadcrumbs when an ancestor loop is reached', async () => {
      const { first, second } = await createLoop()
      const child = await createCategory({ name: 'child', owner: first.id })

      const storedChild = await payload.findByID({ id: child.id, collection: 'categories' })

      expect(storedChild.categorization.map((crumb) => crumb.doc)).toStrictEqual([
        second.id,
        first.id,
        child.id,
      ])
    })

    it('should break a stored loop when the parent is cleared', async () => {
      const { first, second } = await createLoop()

      await payload.update({
        id: first.id,
        collection: 'categories',
        data: { owner: null },
      })

      const storedSecond = await payload.findByID({ id: second.id, collection: 'categories' })

      expect(storedSecond.categorization.map((crumb) => crumb.doc)).toStrictEqual([
        first.id,
        second.id,
      ])
    })

    it('should publish a parent when a child draft points back at it', async () => {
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

      createdPageIDs.push(child.id, parent.id)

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

    it('should save a draft whose new parent is still published under it', async () => {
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

      createdPageIDs.push(parent.id, child.id)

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
