import type { ArrayField, RelationshipField } from 'payload'

import { wait } from 'payload/shared'
import { fileURLToPath } from 'url'
import { expect } from 'vitest'

import { test } from '../__helpers/int/vitest.js'

test.suite('@payloadcms/plugin-nested-docs', { config: './config.ts' }, () => {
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

  test.describe('re-saving children', () => {
    test('should not re-save children whose breadcrumbs do not change', async ({ payload }) => {
      const parent = await payload.create({
        collection: 'pages',
        data: { _status: 'published', slug: 'unchanged-parent', title: 'unchanged parent' },
        overrideAccess: true,
      })
      const child = await payload.create({
        collection: 'pages',
        data: {
          _status: 'published',
          parent: parent.id,
          slug: 'unchanged-child',
          title: 'unchanged child',
        },
        overrideAccess: true,
      })
      const grandchild = await payload.create({
        collection: 'pages',
        data: {
          _status: 'published',
          parent: child.id,
          slug: 'unchanged-grandchild',
          title: 'unchanged grandchild',
        },
        overrideAccess: true,
      })

      const versionsBefore = await payload.countVersions({
        collection: 'pages',
        overrideAccess: true,
        where: { parent: { in: [child.id, grandchild.id] } },
      })

      // Publishing the parent again without a change to its title or slug.
      await payload.update({
        id: parent.id,
        collection: 'pages',
        data: { _status: 'published' },
        overrideAccess: true,
      })

      const versionsAfter = await payload.countVersions({
        collection: 'pages',
        overrideAccess: true,
        where: { parent: { in: [child.id, grandchild.id] } },
      })

      expect(versionsAfter.totalDocs).toBe(versionsBefore.totalDocs)

      for (const id of [grandchild.id, child.id, parent.id]) {
        await payload.delete({ id, collection: 'pages', overrideAccess: true })
      }
    })
  })

  test.describe('re-saving grandchildren', () => {
    test('should fix stale breadcrumbs of a grandchild under an unchanged child', async ({
      payload,
    }) => {
      const parent = await payload.create({
        collection: 'pages',
        data: { _status: 'published', slug: 'stale-parent', title: 'stale parent' },
        overrideAccess: true,
      })
      const child = await payload.create({
        collection: 'pages',
        data: {
          _status: 'published',
          parent: parent.id,
          slug: 'stale-child',
          title: 'stale child',
        },
        overrideAccess: true,
      })
      const grandchild = await payload.create({
        collection: 'pages',
        data: {
          _status: 'published',
          parent: child.id,
          slug: 'stale-grandchild',
          title: 'stale grandchild',
        },
        overrideAccess: true,
      })

      // As if an earlier re-save wrote the child and stopped before the grandchild, which is
      // what is left without transactions.
      await payload.db.updateOne({
        id: grandchild.id,
        collection: 'pages',
        // Breadcrumbs are localized, so they are stored per locale.
        data: {
          breadcrumbs: { en: [{ doc: parent.id, label: 'old parent', url: '/old-parent' }] },
        },
        returning: false,
      })

      await payload.update({
        id: parent.id,
        collection: 'pages',
        data: { _status: 'published' },
        overrideAccess: true,
      })

      const fixed = await payload.findByID({
        id: grandchild.id,
        collection: 'pages',
        depth: 0,
        overrideAccess: true,
      })

      expect(fixed.breadcrumbs?.map(({ url }) => url)).toEqual([
        '/stale-parent',
        '/stale-parent/stale-child',
        '/stale-parent/stale-child/stale-grandchild',
      ])

      for (const id of [grandchild.id, child.id, parent.id]) {
        await payload.delete({ id, collection: 'pages', overrideAccess: true })
      }
    })
  })

  test.describe('re-saving a child with a pending draft', () => {
    test('should keep the pending draft of a child latest when its published breadcrumbs are fixed', async ({
      payload,
    }) => {
      const parent = await payload.create({
        collection: 'pages',
        data: { _status: 'published', slug: 'draft-parent', title: 'draft parent' },
        overrideAccess: true,
      })
      const child = await payload.create({
        collection: 'pages',
        data: {
          _status: 'published',
          parent: parent.id,
          slug: 'draft-child',
          title: 'published child',
        },
        overrideAccess: true,
      })

      await payload.update({
        id: child.id,
        collection: 'pages',
        data: { title: 'pending child' },
        draft: true,
        overrideAccess: true,
      })

      // The published child is left with stale breadcrumbs, its newer draft has correct ones.
      await payload.db.updateOne({
        id: child.id,
        collection: 'pages',
        data: {
          breadcrumbs: { en: [{ doc: parent.id, label: 'old parent', url: '/old-parent' }] },
          // Keep the published child older than its draft, as a real stale snapshot is
          updatedAt: child.updatedAt,
        },
        returning: false,
      })

      await payload.update({
        id: parent.id,
        collection: 'pages',
        data: { _status: 'published' },
        overrideAccess: true,
      })

      const latest = await payload.findByID({
        id: child.id,
        collection: 'pages',
        depth: 0,
        draft: true,
        overrideAccess: true,
      })
      const published = await payload.findByID({
        id: child.id,
        collection: 'pages',
        depth: 0,
        overrideAccess: true,
      })

      expect(latest.title).toBe('pending child')
      expect(published.breadcrumbs?.map(({ url }) => url)).toEqual([
        '/draft-parent',
        '/draft-parent/draft-child',
      ])

      for (const id of [child.id, parent.id]) {
        await payload.delete({ id, collection: 'pages', overrideAccess: true })
      }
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
          name: 'parent',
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
      expect(grandchild.categorization[0].label).toStrictEqual('parent')
      expect(grandchild.categorization[1].doc).toStrictEqual(child.id)
      expect(grandchild.categorization[1].label).toStrictEqual('child')
      expect(grandchild.categorization[2].label).toStrictEqual('grandchild')
    })
  })
})
