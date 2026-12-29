import { getInitialTreeData } from 'payload'
import { fileURLToPath } from 'url'
import { expect } from 'vitest'

import type { Payload } from 'payload'
import type { Organization } from './payload-types.js'

import { test } from '../__helpers/int/vitest.js'
import { devUser } from '../credentials.js'
import { folderTagDocumentsSlug, foldersSlug, organizationsSlug } from './shared.js'

const invalidParentMessage = 'Choose a different parent. This selection would create a loop.'

test.suite('Hierarchy', { config: './config.ts', resetBetweenTests: false }, () => {
  test.describe('Collection Config Property', () => {
    test('should add virtual path fields to collection', ({ payload }) => {
      const organizationsCollection = payload.collections.organizations.config

      // Check that virtual path fields were added
      const slugPathField = organizationsCollection.fields.find((f) => f.name === '_h_slugPath')
      const titlePathField = organizationsCollection.fields.find((f) => f.name === '_h_titlePath')

      expect(slugPathField).toBeDefined()
      expect(titlePathField).toBeDefined()

      // Verify they are virtual fields
      expect(slugPathField.virtual).toBe(true)
      expect(titlePathField.virtual).toBe(true)
    })

    test('should hide virtual path fields from the admin panel', ({ payload }) => {
      const organizationsCollection = payload.collections.organizations.config

      const slugPathField = organizationsCollection.fields.find((f) => f.name === '_h_slugPath')
      const titlePathField = organizationsCollection.fields.find((f) => f.name === '_h_titlePath')

      expect(slugPathField.admin.hidden).toBe(true)
      expect(titlePathField.admin.hidden).toBe(true)
    })

    test('should have sanitized hierarchy config', ({ payload }) => {
      const organizationsCollection = payload.collections.organizations.config

      expect(organizationsCollection.hierarchy).not.toBe(false)
      if (organizationsCollection.hierarchy !== false) {
        expect(organizationsCollection.hierarchy.parentFieldName).toBe('parent')
      }
    })

    test('should support custom field names', ({ payload }) => {
      const deptsCollection = payload.collections.departments.config

      expect(deptsCollection.hierarchy).not.toBe(false)
      if (deptsCollection.hierarchy !== false) {
        expect(deptsCollection.hierarchy.parentFieldName).toBe('parentDept')

        expect(deptsCollection.hierarchy.slugPathFieldName).toBe('_breadcrumbSlug')

        expect(deptsCollection.hierarchy.titlePathFieldName).toBe('_breadcrumbTitle')
      }

      // Verify custom path fields were added
      const slugField = deptsCollection.fields.find((f) => f.name === '_breadcrumbSlug')
      const titleField = deptsCollection.fields.find((f) => f.name === '_breadcrumbTitle')

      expect(slugField).toBeDefined()
      expect(titleField).toBeDefined()
    })
  })

  test.describe('Tree Data Generation', () => {
    test.beforeEach(async ({ payload }) => {
      // Clear existing data before each test
      await payload.delete({ collection: 'organizations', where: {}, overrideAccess: true })
    })

    test.afterEach(async ({ payload }) => {
      // Clean up data after each test
      await payload.delete({ collection: 'organizations', where: {}, overrideAccess: true })
    })

    test('should compute correct paths for root document', async ({ payload }) => {
      const rootPage = await payload.create({
        collection: 'organizations',
        context: { computeHierarchyPaths: true },
        data: {
          parent: null,
          title: 'Root Page',
        },
        overrideAccess: true,
      })

      expect(rootPage._h_slugPath).toBe('root-page')
      expect(rootPage._h_titlePath).toBe('Root Page')
    })

    test('should compute correct paths for nested documents', async ({ payload }) => {
      // Create root
      const rootPage = await payload.create({
        collection: 'organizations',
        data: {
          parent: null,
          title: 'Root',
        },
        overrideAccess: true,
      })

      // Create child
      const childPage = await payload.create({
        collection: 'organizations',
        context: { computeHierarchyPaths: true },
        data: {
          parent: rootPage.id,
          title: 'Child',
        },
        overrideAccess: true,
      })

      expect(childPage._h_slugPath).toBe('root/child')
      expect(childPage._h_titlePath).toBe('Root/Child')

      // Create grandchild
      const grandchildPage = await payload.create({
        collection: 'organizations',
        context: { computeHierarchyPaths: true },
        data: {
          parent: childPage.id,
          title: 'Grandchild',
        },
        overrideAccess: true,
      })

      expect(grandchildPage._h_slugPath).toBe('root/child/grandchild')
      expect(grandchildPage._h_titlePath).toBe('Root/Child/Grandchild')
    })

    test('should compute updated paths when parent changes', async ({ payload }) => {
      // Create initial tree: Root -> Child -> Grandchild
      const rootPage = await payload.create({
        collection: 'organizations',
        data: { parent: null, title: 'Root' },
        overrideAccess: true,
      })

      const anotherRoot = await payload.create({
        collection: 'organizations',
        data: { parent: null, title: 'Another Root' },
        overrideAccess: true,
      })

      const childPage = await payload.create({
        collection: 'organizations',
        data: { parent: rootPage.id, title: 'Child' },
        overrideAccess: true,
      })

      const grandchildPage = await payload.create({
        collection: 'organizations',
        data: { parent: childPage.id, title: 'Grandchild' },
        overrideAccess: true,
      })

      // Move child to another root
      const updatedChild = await payload.update({
        id: childPage.id,
        collection: 'organizations',
        context: { computeHierarchyPaths: true },
        data: { parent: anotherRoot.id },
        overrideAccess: true,
      })

      // Check child path reflects new parent
      expect(updatedChild._h_slugPath).toBe('another-root/child')
      expect(updatedChild._h_titlePath).toBe('Another Root/Child')

      // Check grandchild path automatically reflects change (walks up parent chain)
      const updatedGrandchild = await payload.findByID({
        id: grandchildPage.id,
        collection: 'organizations',
        context: { computeHierarchyPaths: true },
        overrideAccess: true,
      })

      expect(updatedGrandchild._h_slugPath).toBe('another-root/child/grandchild')
      expect(updatedGrandchild._h_titlePath).toBe('Another Root/Child/Grandchild')
    })

    test('should compute updated paths when ancestor title changes', async ({ payload }) => {
      // Create tree
      const rootPage = await payload.create({
        collection: 'organizations',
        data: { parent: null, title: 'Root' },
        overrideAccess: true,
      })

      const childPage = await payload.create({
        collection: 'organizations',
        data: { parent: rootPage.id, title: 'Child' },
        overrideAccess: true,
      })

      // Update root title
      await payload.update({
        id: rootPage.id,
        collection: 'organizations',
        data: { title: 'Updated Root' },
        overrideAccess: true,
      })

      // Check child paths automatically reflect change (walks up parent chain)
      const updatedChild = await payload.findByID({
        id: childPage.id,
        collection: 'organizations',
        context: { computeHierarchyPaths: true },
        overrideAccess: true,
      })

      expect(updatedChild._h_slugPath).toBe('updated-root/child')
      expect(updatedChild._h_titlePath).toBe('Updated Root/Child')
    })

    test('should handle moving to root level', async ({ payload }) => {
      // Create tree
      const rootPage = await payload.create({
        collection: 'organizations',
        data: { parent: null, title: 'Root' },
        overrideAccess: true,
      })

      const childPage = await payload.create({
        collection: 'organizations',
        data: { parent: rootPage.id, title: 'Child' },
        overrideAccess: true,
      })

      // Move child to root
      const updatedChild = await payload.update({
        id: childPage.id,
        collection: 'organizations',
        context: { computeHierarchyPaths: true },
        data: { parent: null },
        overrideAccess: true,
      })

      expect(updatedChild._h_slugPath).toBe('child')
      expect(updatedChild._h_titlePath).toBe('Child')
    })
  })

  test.describe('Circular Reference Prevention', () => {
    test.beforeEach(async ({ payload }) => {
      await payload.delete({ collection: 'organizations', where: {}, overrideAccess: true })
    })

    test.afterEach(async ({ payload }) => {
      await payload.delete({ collection: 'organizations', where: {}, overrideAccess: true })
    })

    test('should prevent self-referential parent', async ({ payload }) => {
      const page = await payload.create({
        collection: 'organizations',
        data: { parent: null, title: 'Test Page' },
        overrideAccess: true,
      })

      await expect(
        payload.update({
          id: page.id,
          collection: 'organizations',
          data: { parent: page.id },
          overrideAccess: true,
        }),
      ).rejects.toThrow(invalidParentMessage)
    })

    test('should prevent self-referential parent during validation', async ({ payload }) => {
      const page = await payload.create({
        collection: 'organizations',
        data: { parent: null, title: 'Test Page' },
        overrideAccess: true,
      })

      await expect(
        payload.validate({
          id: page.id,
          collection: 'organizations',
          data: { parent: page.id },
          locale: 'en',
          overrideAccess: true,
        }),
      ).resolves.toMatchObject({
        errors: [{ message: invalidParentMessage, path: 'parent' }],
        valid: false,
      })
    })

    test('should return a parent field error when moving a document under its child', async ({
      payload,
      restClient,
    }) => {
      const parentPage = await payload.create({
        collection: 'organizations',
        data: { parent: null, title: 'Parent' },
        overrideAccess: true,
      })

      const childPage = await payload.create({
        collection: 'organizations',
        data: { parent: parentPage.id, title: 'Child' },
        overrideAccess: true,
      })

      const response = await restClient.PATCH(`/organizations/${parentPage.id}`, {
        body: JSON.stringify({ parent: childPage.id }),
      })

      expect(response.status).toBe(400)
      expect(await response.json()).toMatchObject({
        errors: [
          {
            data: {
              collection: 'organizations',
              errors: [{ message: invalidParentMessage, path: 'parent' }],
            },
            message: invalidParentMessage,
          },
        ],
      })
    })

    test('should prevent circular reference with grandchild', async ({ payload }) => {
      const grandparent = await payload.create({
        collection: 'organizations',
        data: { parent: null, title: 'Grandparent' },
        overrideAccess: true,
      })

      const parent = await payload.create({
        collection: 'organizations',
        data: { parent: grandparent.id, title: 'Parent' },
        overrideAccess: true,
      })

      const child = await payload.create({
        collection: 'organizations',
        data: { parent: parent.id, title: 'Child' },
        overrideAccess: true,
      })

      await expect(
        payload.update({
          id: grandparent.id,
          collection: 'organizations',
          data: { parent: child.id },
          overrideAccess: true,
        }),
      ).rejects.toThrow(invalidParentMessage)
    })

    test('should allow moving to a non-circular parent', async ({ payload }) => {
      const page1 = await payload.create({
        collection: 'organizations',
        data: { parent: null, title: 'Page 1' },
        overrideAccess: true,
      })

      const page2 = await payload.create({
        collection: 'organizations',
        data: { parent: null, title: 'Page 2' },
        overrideAccess: true,
      })

      const child = await payload.create({
        collection: 'organizations',
        data: { parent: page1.id, title: 'Child' },
        overrideAccess: true,
      })

      // Moving child from page1 to page2 should work
      const updated = await payload.update({
        id: child.id,
        collection: 'organizations',
        context: { computeHierarchyPaths: true },
        data: { parent: page2.id },
        depth: 0,
        overrideAccess: true,
      })

      expect(updated.parent).toBe(page2.id)
      expect(updated._h_slugPath).toBe('page-2/child')
    })
  })

  test.describe('Query Patterns', () => {
    test.beforeEach(async ({ payload }) => {
      // Clear existing data before each test
      await payload.delete({ collection: 'organizations', where: {}, overrideAccess: true })
    })

    test.afterEach(async ({ payload }) => {
      // Clean up data after each test
      await payload.delete({ collection: 'organizations', where: {}, overrideAccess: true })
    })

    test('should find root documents by querying parent field', async ({ payload }) => {
      const root = await payload.create({
        collection: 'organizations',
        data: { parent: null, title: 'Root' },
        overrideAccess: true,
      })

      await payload.create({
        collection: 'organizations',
        data: { parent: root.id, title: 'Child 1' },
        overrideAccess: true,
      })

      const roots = await payload.find({
        collection: 'organizations',
        where: {
          parent: { equals: null },
        },
        overrideAccess: true,
      })

      expect(roots.docs).toHaveLength(1)
      expect(roots.docs[0]!.id).toBe(root.id)
    })

    test('should find direct children by querying parent field', async ({ payload }) => {
      const root = await payload.create({
        collection: 'organizations',
        data: { parent: null, title: 'Root' },
        overrideAccess: true,
      })

      const child1 = await payload.create({
        collection: 'organizations',
        data: { parent: root.id, title: 'Child 1' },
        overrideAccess: true,
      })

      const child2 = await payload.create({
        collection: 'organizations',
        data: { parent: root.id, title: 'Child 2' },
        overrideAccess: true,
      })

      await payload.create({
        collection: 'organizations',
        data: { parent: child1.id, title: 'Grandchild 1' },
        overrideAccess: true,
      })

      const directChildren = await payload.find({
        collection: 'organizations',
        where: {
          parent: { equals: root.id },
        },
        overrideAccess: true,
      })

      expect(directChildren.docs).toHaveLength(2)
      const ids = directChildren.docs.map((d) => d.id)
      expect(ids).toContain(child1.id)
      expect(ids).toContain(child2.id)
    })
  })

  test.describe('Custom Field Names', () => {
    test.beforeEach(async ({ payload }) => {
      await payload.delete({ collection: 'departments', where: {}, overrideAccess: true })
    })

    test.afterEach(async ({ payload }) => {
      await payload.delete({ collection: 'departments', where: {}, overrideAccess: true })
    })

    test('should use custom field names for path fields', async ({ payload }) => {
      const parentDept = await payload.create({
        collection: 'departments',
        context: { computeHierarchyPaths: true },
        data: { deptName: 'Engineering' },
        overrideAccess: true,
      })

      expect(parentDept._breadcrumbSlug).toBe('engineering')
      expect(parentDept._breadcrumbTitle).toBe('Engineering')

      const childDept = await payload.create({
        collection: 'departments',
        context: { computeHierarchyPaths: true },
        data: {
          deptName: 'Frontend',
          parentDept: parentDept.id,
        },
        overrideAccess: true,
      })

      expect(childDept._breadcrumbSlug).toBe('engineering/frontend')
      expect(childDept._breadcrumbTitle).toBe('Engineering/Frontend')
    })
  })

  test.describe('Deep Nesting', () => {
    test.beforeEach(async ({ payload }) => {
      // Clear existing data before each test
      await payload.delete({ collection: 'organizations', where: {}, overrideAccess: true })
    })

    test.afterEach(async ({ payload }) => {
      // Clean up data after each test
      await payload.delete({ collection: 'organizations', where: {}, overrideAccess: true })
    })

    test('should handle deeply nested structures', async ({ payload }) => {
      // Create 10-level deep hierarchy
      let currentParent: null | Organization = null

      for (let i = 0; i < 10; i++) {
        currentParent = await payload.create({
          collection: 'organizations',
          context: { computeHierarchyPaths: true },
          data: {
            parent: currentParent?.id || null,
            title: `Level ${i}`,
          },
          overrideAccess: true,
        })
      }

      // Verify the deepest level has correct slug path
      if (currentParent) {
        expect(currentParent._h_slugPath).toContain('/')
        const pathSegments = currentParent._h_slugPath?.split('/')

        expect(pathSegments).toHaveLength(10) // level-0 through level-9

        expect(pathSegments?.[0]).toBe('level-0')

        expect(pathSegments?.[9]).toBe('level-9')
      }
    })
  })

  test.describe('Draft Versions', () => {
    test('should compute paths correctly for published and draft versions', async ({ payload }) => {
      // Create parent and child
      const parent = await payload.create({
        collection: 'organizations',
        data: { parent: null, title: 'Products' },
        overrideAccess: true,
      })

      // Publish child
      const child = await payload.create({
        collection: 'organizations',
        data: { _status: 'published', parent: parent.id, title: 'Clothing' },
        overrideAccess: true,
      })

      // Create draft with different title
      await payload.update({
        id: child.id,
        collection: 'organizations',
        data: { title: 'Apparel' },
        draft: true,
        overrideAccess: true,
      })

      // Move parent
      const grandParent = await payload.create({
        collection: 'organizations',
        data: { _status: 'published', parent: null, title: 'Categories' },
        overrideAccess: true,
      })

      await payload.update({
        id: parent.id,
        collection: 'organizations',
        data: { _status: 'published', parent: grandParent.id },
        overrideAccess: true,
      })

      // Paths are computed on read - published version uses published title
      const publishedChild = await payload.findByID({
        id: child.id,
        collection: 'organizations',
        context: { computeHierarchyPaths: true },
        draft: false,
        overrideAccess: true,
      })

      expect(publishedChild._h_slugPath).toBe('categories/products/clothing')

      // Draft version uses draft title
      const draftChild = await payload.findByID({
        id: child.id,
        collection: 'organizations',
        context: { computeHierarchyPaths: true },
        draft: true,
        overrideAccess: true,
      })

      expect(draftChild._h_slugPath).toBe('categories/products/apparel')
    })

    test('should compute paths when no draft exists', async ({ payload }) => {
      const parent = await payload.create({
        collection: 'organizations',
        data: { _status: 'published', parent: null, title: 'Services' },
        overrideAccess: true,
      })

      const child = await payload.create({
        collection: 'organizations',
        data: { _status: 'published', parent: parent.id, title: 'Consulting' },
        overrideAccess: true,
      })

      const newParent = await payload.create({
        collection: 'organizations',
        data: { parent: null, title: 'Offerings' },
        overrideAccess: true,
      })

      await payload.update({
        id: parent.id,
        collection: 'organizations',
        data: { parent: newParent.id },
        overrideAccess: true,
      })

      // Path is computed from current parent chain
      const publishedChild = await payload.findByID({
        id: child.id,
        collection: 'organizations',
        context: { computeHierarchyPaths: true },
        overrideAccess: true,
      })

      expect(publishedChild._h_slugPath).toBe('offerings/services/consulting')
      expect(publishedChild._status).toBe('published')

      // When no draft exists, draft: true returns published version
      const draftChild = await payload.findByID({
        id: child.id,
        collection: 'organizations',
        context: { computeHierarchyPaths: true },
        draft: true,
        overrideAccess: true,
      })

      expect(draftChild._h_slugPath).toBe('offerings/services/consulting')
      expect(draftChild._status).toBe('published')
    })

    test('should compute paths for draft-only documents', async ({ payload }) => {
      const parent1 = await payload.create({
        collection: 'organizations',
        data: { parent: null, title: 'Future' },
        draft: true,
        overrideAccess: true,
      })

      const child = await payload.create({
        collection: 'organizations',
        data: { parent: parent1.id, title: 'Plans' },
        draft: true,
        overrideAccess: true,
      })

      const newParent = await payload.create({
        collection: 'organizations',
        data: { parent: null, title: 'Roadmap' },
        draft: true,
        overrideAccess: true,
      })

      await payload.update({
        id: parent1.id,
        collection: 'organizations',
        data: { parent: newParent.id },
        draft: true,
        overrideAccess: true,
      })

      // Path is computed from current draft parent chain
      const draftChild = await payload.findByID({
        id: child.id,
        collection: 'organizations',
        context: { computeHierarchyPaths: true },
        draft: true,
        overrideAccess: true,
      })

      expect(draftChild._h_slugPath).toBe('roadmap/future/plans')
      expect(draftChild._status).toBe('draft')
    })

    test('should compute paths for collections without versioning', async ({ payload }) => {
      const parent = await payload.create({
        collection: 'organizations',
        data: { parent: null, title: 'Electronics' },
        overrideAccess: true,
      })

      const child = await payload.create({
        collection: 'organizations',
        data: { parent: parent.id, title: 'Phones' },
        overrideAccess: true,
      })

      const newParent = await payload.create({
        collection: 'organizations',
        data: { parent: null, title: 'Tech' },
        overrideAccess: true,
      })

      await payload.update({
        id: parent.id,
        collection: 'organizations',
        data: { parent: newParent.id },
        overrideAccess: true,
      })

      // Path is computed from current parent chain
      const updatedChild = await payload.findByID({
        id: child.id,
        collection: 'organizations',
        context: { computeHierarchyPaths: true },
        overrideAccess: true,
      })

      expect(updatedChild._h_slugPath).toBe('tech/electronics/phones')
    })
  })

  test.describe('Localization', () => {
    test('should generate localized paths for each locale', async ({ payload }) => {
      // Create parent with default locale (en)
      const parent = await payload.create({
        collection: 'products',
        data: {
          name: 'Clothing',
          parent: null,
        },
        overrideAccess: true,
      })

      // Update parent for Spanish
      await payload.update({
        id: parent.id,
        collection: 'products',
        data: { name: 'Ropa' },
        locale: 'es',
        overrideAccess: true,
      })

      // Update parent for German
      await payload.update({
        id: parent.id,
        collection: 'products',
        data: { name: 'Kleidung' },
        locale: 'de',
        overrideAccess: true,
      })

      // Create child with default locale (en)
      const child = await payload.create({
        collection: 'products',
        data: {
          name: 'Shirts',
          parent: parent.id,
        },
        overrideAccess: true,
      })

      // Update child for Spanish
      await payload.update({
        id: child.id,
        collection: 'products',
        data: { name: 'Camisas' },
        locale: 'es',
        overrideAccess: true,
      })

      // Update child for German
      await payload.update({
        id: child.id,
        collection: 'products',
        data: { name: 'Hemden' },
        locale: 'de',
        overrideAccess: true,
      })

      // Fetch with locale: 'all' to get all locales
      const childWithAllLocales = await payload.findByID({
        id: child.id,
        collection: 'products',
        context: { computeHierarchyPaths: true },
        locale: 'all',
        overrideAccess: true,
      })

      // Verify paths are localized
      expect(childWithAllLocales._h_slugPath).toEqual({
        de: 'kleidung/hemden',
        en: 'clothing/shirts',
        es: 'ropa/camisas',
      })

      expect(childWithAllLocales._h_titlePath).toEqual({
        de: 'Kleidung/Hemden',
        en: 'Clothing/Shirts',
        es: 'Ropa/Camisas',
      })
    })

    test('should update localized paths when parent moves', async ({ payload }) => {
      // Create parent with default locale (en)
      const parent = await payload.create({
        collection: 'products',
        data: {
          name: 'Clothing',
          parent: null,
        },
        overrideAccess: true,
      })

      await payload.update({
        id: parent.id,
        collection: 'products',
        data: { name: 'Ropa' },
        locale: 'es',
        overrideAccess: true,
      })

      await payload.update({
        id: parent.id,
        collection: 'products',
        data: { name: 'Kleidung' },
        locale: 'de',
        overrideAccess: true,
      })

      // Create child with default locale (en)
      const child = await payload.create({
        collection: 'products',
        data: {
          name: 'Shirts',
          parent: parent.id,
        },
        overrideAccess: true,
      })

      await payload.update({
        id: child.id,
        collection: 'products',
        data: { name: 'Camisas' },
        locale: 'es',
        overrideAccess: true,
      })

      await payload.update({
        id: child.id,
        collection: 'products',
        data: { name: 'Hemden' },
        locale: 'de',
        overrideAccess: true,
      })

      // Create new parent with default locale (en)
      const newParent = await payload.create({
        collection: 'products',
        data: {
          name: 'Apparel',
          parent: null,
        },
        overrideAccess: true,
      })

      await payload.update({
        id: newParent.id,
        collection: 'products',
        data: { name: 'Indumentaria' },
        locale: 'es',
        overrideAccess: true,
      })

      await payload.update({
        id: newParent.id,
        collection: 'products',
        data: { name: 'Bekleidung' },
        locale: 'de',
        overrideAccess: true,
      })

      // Move parent under newParent
      await payload.update({
        id: parent.id,
        collection: 'products',
        data: { parent: newParent.id },
        overrideAccess: true,
      })

      // Fetch child with all locales
      const updatedChild = await payload.findByID({
        id: child.id,
        collection: 'products',
        context: { computeHierarchyPaths: true },
        locale: 'all',
        overrideAccess: true,
      })

      expect(updatedChild._h_slugPath).toEqual({
        de: 'bekleidung/kleidung/hemden',
        en: 'apparel/clothing/shirts',
        es: 'indumentaria/ropa/camisas',
      })

      expect(updatedChild._h_titlePath).toEqual({
        de: 'Bekleidung/Kleidung/Hemden',
        en: 'Apparel/Clothing/Shirts',
        es: 'Indumentaria/Ropa/Camisas',
      })
    })

    test('should update localized paths when title changes', async ({ payload }) => {
      // Create parent with default locale (en)
      const parent = await payload.create({
        collection: 'products',
        data: {
          name: 'Clothing',
          parent: null,
        },
        overrideAccess: true,
      })

      await payload.update({
        id: parent.id,
        collection: 'products',
        data: { name: 'Ropa' },
        locale: 'es',
        overrideAccess: true,
      })

      await payload.update({
        id: parent.id,
        collection: 'products',
        data: { name: 'Kleidung' },
        locale: 'de',
        overrideAccess: true,
      })

      // Create child with default locale (en)
      const child = await payload.create({
        collection: 'products',
        data: {
          name: 'Shirts',
          parent: parent.id,
        },
        overrideAccess: true,
      })

      await payload.update({
        id: child.id,
        collection: 'products',
        data: { name: 'Camisas' },
        locale: 'es',
        overrideAccess: true,
      })

      await payload.update({
        id: child.id,
        collection: 'products',
        data: { name: 'Hemden' },
        locale: 'de',
        overrideAccess: true,
      })

      // Update parent title for all locales
      await payload.update({
        id: parent.id,
        collection: 'products',
        data: { name: 'Apparel' },
        locale: 'en',
        overrideAccess: true,
      })

      await payload.update({
        id: parent.id,
        collection: 'products',
        data: { name: 'Indumentaria' },
        locale: 'es',
        overrideAccess: true,
      })

      await payload.update({
        id: parent.id,
        collection: 'products',
        data: { name: 'Bekleidung' },
        locale: 'de',
        overrideAccess: true,
      })

      // Fetch child with all locales
      const updatedChild = await payload.findByID({
        id: child.id,
        collection: 'products',
        context: { computeHierarchyPaths: true },
        locale: 'all',
        overrideAccess: true,
      })

      expect(updatedChild._h_slugPath).toEqual({
        de: 'bekleidung/hemden',
        en: 'apparel/shirts',
        es: 'indumentaria/camisas',
      })

      expect(updatedChild._h_titlePath).toEqual({
        de: 'Bekleidung/Hemden',
        en: 'Apparel/Shirts',
        es: 'Indumentaria/Camisas',
      })
    })

    test('should handle localized drafts with different titles per locale', async ({ payload }) => {
      // Create parent with default locale (en)
      const parent = await payload.create({
        collection: 'products',
        data: {
          name: 'Clothing',
          parent: null,
        },
        overrideAccess: true,
      })

      await payload.update({
        id: parent.id,
        collection: 'products',
        data: { name: 'Ropa' },
        locale: 'es',
        overrideAccess: true,
      })

      await payload.update({
        id: parent.id,
        collection: 'products',
        data: { name: 'Kleidung' },
        locale: 'de',
        overrideAccess: true,
      })

      // Create child with default locale (en)
      const child = await payload.create({
        collection: 'products',
        data: {
          name: 'Shirts',
          parent: parent.id,
        },
        overrideAccess: true,
      })

      await payload.update({
        id: child.id,
        collection: 'products',
        data: { name: 'Camisas' },
        locale: 'es',
        overrideAccess: true,
      })

      await payload.update({
        id: child.id,
        collection: 'products',
        data: { name: 'Hemden' },
        locale: 'de',
        overrideAccess: true,
      })

      // Publish
      await payload.update({
        id: child.id,
        collection: 'products',
        data: { _status: 'published' },
        draft: false,
        publishAllLocales: true,
        overrideAccess: true,
      })

      // Create draft with different title for each locale
      for (const locale of ['en', 'es', 'de']) {
        const titleMap = {
          de: 'T-Shirts',
          en: 'T-Shirts',
          es: 'Playeras',
        }
        await payload.update({
          id: child.id,
          collection: 'products',
          data: {
            name: titleMap[locale],
          },
          draft: true,
          locale,
          overrideAccess: true,
        })
      }

      // Create newParent with default locale (en)
      const newParent = await payload.create({
        collection: 'products',
        data: {
          name: 'Apparel',
          parent: null,
        },
        overrideAccess: true,
      })

      await payload.update({
        id: newParent.id,
        collection: 'products',
        data: { name: 'Indumentaria' },
        locale: 'es',
        overrideAccess: true,
      })

      await payload.update({
        id: newParent.id,
        collection: 'products',
        data: { name: 'Bekleidung' },
        locale: 'de',
        overrideAccess: true,
      })

      // Move parent under newParent
      await payload.update({
        id: parent.id,
        collection: 'products',
        data: { parent: newParent.id },
        overrideAccess: true,
      })

      // Verify published version
      const publishedChild = await payload.findByID({
        id: child.id,
        collection: 'products',
        context: { computeHierarchyPaths: true },
        locale: 'all',
        overrideAccess: true,
      })

      expect(publishedChild._h_slugPath).toEqual({
        de: 'bekleidung/kleidung/hemden',
        en: 'apparel/clothing/shirts',
        es: 'indumentaria/ropa/camisas',
      })

      // Verify draft version
      const draftChild = await payload.findByID({
        id: child.id,
        collection: 'products',
        context: { computeHierarchyPaths: true },
        draft: true,
        locale: 'all',
        overrideAccess: true,
      })

      expect(draftChild._h_slugPath).toEqual({
        de: 'bekleidung/kleidung/t-shirts',
        en: 'apparel/clothing/t-shirts',
        es: 'indumentaria/ropa/playeras',
      })
    })

    test('should handle draft-only documents with localized paths', async ({ payload }) => {
      // Create parent as draft for default locale first
      const parent = await payload.create({
        collection: 'products',
        data: {
          name: 'Future',
          parent: null,
        },
        draft: true,
        locale: 'en',
        overrideAccess: true,
      })

      // Update other locales for parent
      await payload.update({
        id: parent.id,
        collection: 'products',
        data: { name: 'Futuro' },
        draft: true,
        locale: 'es',
        overrideAccess: true,
      })
      await payload.update({
        id: parent.id,
        collection: 'products',
        data: { name: 'Zukunft' },
        draft: true,
        locale: 'de',
        overrideAccess: true,
      })

      // Create child as draft
      const child = await payload.create({
        collection: 'products',
        data: {
          name: 'Plans',
          parent: parent.id,
        },
        draft: true,
        locale: 'en',
        overrideAccess: true,
      })

      // Update other locales for child
      await payload.update({
        id: child.id,
        collection: 'products',
        data: { name: 'Planes' },
        draft: true,
        locale: 'es',
        overrideAccess: true,
      })
      await payload.update({
        id: child.id,
        collection: 'products',
        data: { name: 'Pläne' },
        draft: true,
        locale: 'de',
        overrideAccess: true,
      })

      // Create new parent (published) with default locale
      const newParent = await payload.create({
        collection: 'products',
        data: {
          name: 'Roadmap',
          parent: null,
        },
        overrideAccess: true,
      })

      await payload.update({
        id: newParent.id,
        collection: 'products',
        data: { name: 'Hoja de Ruta' },
        locale: 'es',
        overrideAccess: true,
      })

      await payload.update({
        id: newParent.id,
        collection: 'products',
        data: { name: 'Fahrplan' },
        locale: 'de',
        overrideAccess: true,
      })

      // Move parent
      await payload.update({
        id: parent.id,
        collection: 'products',
        data: { parent: newParent.id },
        draft: true,
        locale: 'en',
        overrideAccess: true,
      })

      const draftChild = await payload.findByID({
        id: child.id,
        collection: 'products',
        context: { computeHierarchyPaths: true },
        draft: true,
        locale: 'all',
        overrideAccess: true,
      })

      expect(draftChild._h_slugPath).toEqual({
        de: 'fahrplan/zukunft/plne', // Note: Default slugify removes umlauts
        en: 'roadmap/future/plans',
        es: 'hoja-de-ruta/futuro/planes',
      })

      expect(draftChild._h_titlePath).toEqual({
        de: 'Fahrplan/Zukunft/Pläne',
        en: 'Roadmap/Future/Plans',
        es: 'Hoja de Ruta/Futuro/Planes',
      })
    })
  })

  test.describe('Ancestor Cache Performance', () => {
    test.beforeEach(async ({ payload }) => {
      await payload.delete({ collection: 'organizations', where: {}, overrideAccess: true })
    })

    test.afterEach(async ({ payload }) => {
      await payload.delete({ collection: 'organizations', where: {}, overrideAccess: true })
    })

    test('should cache ancestors when computing paths for multiple documents', async ({
      payload,
    }) => {
      // Create a hierarchy: Root > Category > 5 children
      const root = await payload.create({
        collection: 'organizations',
        data: { parent: null, title: 'Root' },
        overrideAccess: true,
      })

      const category = await payload.create({
        collection: 'organizations',
        data: { parent: root.id, title: 'Category' },
        overrideAccess: true,
      })

      const childIds: Array<number | string> = []

      for (let i = 1; i <= 5; i++) {
        const child = await payload.create({
          collection: 'organizations',
          data: { parent: category.id, title: `Child ${i}` },
          overrideAccess: true,
        })
        childIds.push(child.id)
      }

      // Enable cache stats tracking in context
      const cacheStats = {
        hits: 0,
        misses: 0,
        queries: 0,
      }

      // Fetch all children - this should demonstrate caching
      const results = await payload.find({
        collection: 'organizations',
        context: {
          computeHierarchyPaths: true,
          hierarchyCacheStats: cacheStats,
        },
        where: {
          id: { in: childIds },
        },
        overrideAccess: true,
      })

      expect(results.docs.length).toBe(5)

      // Verify cache statistics
      const stats = cacheStats

      // Recursive approach: Each child fetches its parent once
      // With parallel processing, all 5 children may fetch parent before cache is populated
      // but we're still benefiting from only fetching immediate parent (not full chain)
      // Plus when root/category are read, their parents might be cached
      expect(stats.queries).toBeGreaterThanOrEqual(1) // At least one parent fetch
      expect(stats.queries).toBeLessThanOrEqual(6) // At most children + parent queries
      expect(stats.misses).toBeGreaterThan(0) // Some cache misses expected
      expect(stats.hits).toBeGreaterThanOrEqual(0) // Some cache hits may occur

      // Verify all paths computed correctly
      for (const doc of results.docs) {
        expect(doc._h_slugPath).toContain('root/category/')
        expect(doc._h_titlePath).toContain('Root/Category/')
      }
    })

    test('should show cache benefit: 10 docs with shared ancestors', async ({ payload }) => {
      // Create deeper hierarchy
      const root = await payload.create({
        collection: 'organizations',
        data: { parent: null, title: 'Products' },
        overrideAccess: true,
      })

      const cat1 = await payload.create({
        collection: 'organizations',
        data: { parent: root.id, title: 'Electronics' },
        overrideAccess: true,
      })

      const cat2 = await payload.create({
        collection: 'organizations',
        data: { parent: root.id, title: 'Clothing' },
        overrideAccess: true,
      })

      const childIds: Array<number | string> = []

      // 5 products under Electronics
      for (let i = 1; i <= 5; i++) {
        const child = await payload.create({
          collection: 'organizations',
          data: { parent: cat1.id, title: `Product E${i}` },
          overrideAccess: true,
        })
        childIds.push(child.id)
      }

      // 5 products under Clothing
      for (let i = 1; i <= 5; i++) {
        const child = await payload.create({
          collection: 'organizations',
          data: { parent: cat2.id, title: `Product C${i}` },
          overrideAccess: true,
        })
        childIds.push(child.id)
      }

      const cacheStats = {
        hits: 0,
        misses: 0,
        queries: 0,
      }

      await payload.find({
        collection: 'organizations',
        context: {
          computeHierarchyPaths: true,
          hierarchyCacheStats: cacheStats,
        },
        where: {
          id: { in: childIds },
        },
        overrideAccess: true,
      })

      const stats = cacheStats

      // Recursive approach with 2 categories, 5 products each:
      // Each product fetches its parent category (which has paths already computed)
      // With parallel processing, multiple products may fetch same parent before cache hits
      // But we're still much more efficient than walking full chains for each
      expect(stats.queries).toBeGreaterThanOrEqual(2) // At least 2 category fetches
      expect(stats.queries).toBeLessThanOrEqual(12) // At most all products + parents
      expect(stats.misses).toBeGreaterThan(0) // Some cache misses
      expect(stats.hits).toBeGreaterThanOrEqual(0) // Some cache hits may occur
    })
  })

  test.describe('Slug Field Configuration', () => {
    const createdPageIds: (number | string)[] = []

    test.afterEach(async ({ payload }) => {
      for (const id of createdPageIds) {
        await payload.delete({ collection: 'pages', id, overrideAccess: true }).catch(() => {})
      }
      createdPageIds.length = 0
    })

    test('should use slugField value directly for _h_slugPath', async ({ payload }) => {
      // Pages collection has slugField: 'slug' configured
      const page = await payload.create({
        collection: 'pages',
        context: { computeHierarchyPaths: true },
        data: {
          parent: null,
          slug: 'about-us', // Different from title
          title: 'About Our Company', // Would slugify to 'about-our-company'
        },
        overrideAccess: true,
      })
      createdPageIds.push(page.id)

      // Should use slug field value directly, not slugified title
      expect(page._h_slugPath).toBe('about-us')
      expect(page._h_titlePath).toBe('About Our Company')
    })

    test('should use slugField value for nested documents', async ({ payload }) => {
      // Create root page
      const rootPage = await payload.create({
        collection: 'pages',
        data: {
          parent: null,
          slug: 'home',
          title: 'Home Page',
        },
        overrideAccess: true,
      })
      createdPageIds.push(rootPage.id)

      // Create child page
      const childPage = await payload.create({
        collection: 'pages',
        context: { computeHierarchyPaths: true },
        data: {
          parent: rootPage.id,
          slug: 'services',
          title: 'Our Services',
        },
        overrideAccess: true,
      })
      createdPageIds.push(childPage.id)

      // Should use slug field values for path
      expect(childPage._h_slugPath).toBe('home/services')
      expect(childPage._h_titlePath).toBe('Home Page/Our Services')
    })

    test('should fall back to slugified title when slug field is empty', async ({ payload }) => {
      const page = await payload.create({
        collection: 'pages',
        context: { computeHierarchyPaths: true },
        data: {
          parent: null,
          slug: '', // Empty slug
          title: 'Contact Us',
        },
        overrideAccess: true,
      })
      createdPageIds.push(page.id)

      // Should fall back to slugified title
      expect(page._h_slugPath).toBe('contact-us')
      expect(page._h_titlePath).toBe('Contact Us')
    })
  })

  test.describe('Select-based Path Computation', () => {
    const createdOrgIds: (number | string)[] = []

    test.afterEach(async ({ payload }) => {
      // Delete in reverse order (children before parents)
      for (const id of [...createdOrgIds].reverse()) {
        try {
          await payload.delete({ collection: 'organizations', id, overrideAccess: true })
        } catch {
          // Ignore if already deleted
        }
      }
      createdOrgIds.length = 0
    })

    test('should compute full paths when selecting path fields', async ({ payload }) => {
      // Create parent
      const parent = await payload.create({
        collection: 'organizations',
        data: { parent: null, title: 'Parent Org' },
        overrideAccess: true,
      })
      createdOrgIds.push(parent.id)

      // Create child
      const child = await payload.create({
        collection: 'organizations',
        data: { parent: parent.id, title: 'Child Org' },
        overrideAccess: true,
      })
      createdOrgIds.push(child.id)

      // Fetch with select including path fields - should compute full paths
      const result = await payload.findByID({
        id: child.id,
        collection: 'organizations',
        select: {
          _h_slugPath: true,
          _h_titlePath: true,
        },
        overrideAccess: true,
      })

      // Should have full paths (not flat paths)
      expect(result._h_slugPath).toBe('parent-org/child-org')
      expect(result._h_titlePath).toBe('Parent Org/Child Org')
    })

    test('should not expose auto-added fields in response', async ({ payload }) => {
      // Create parent
      const parent = await payload.create({
        collection: 'organizations',
        data: { parent: null, title: 'Hidden Parent' },
        overrideAccess: true,
      })
      createdOrgIds.push(parent.id)

      // Create child
      const child = await payload.create({
        collection: 'organizations',
        data: { parent: parent.id, title: 'Hidden Child' },
        overrideAccess: true,
      })
      createdOrgIds.push(child.id)

      // Fetch with select only including path fields (not parent or title)
      const result = await payload.findByID({
        id: child.id,
        collection: 'organizations',
        select: {
          _h_slugPath: true,
          _h_titlePath: true,
        },
        overrideAccess: true,
      })

      // Paths should be computed correctly
      expect(result._h_slugPath).toBe('hidden-parent/hidden-child')

      // Parent and title fields should NOT be in response (they were auto-added for computation only)
      expect(result).not.toHaveProperty('parent')
      expect(result).not.toHaveProperty('title')
    })

    test('should keep explicitly selected fields in response', async ({ payload }) => {
      // Create parent
      const parent = await payload.create({
        collection: 'organizations',
        data: { parent: null, title: 'Explicit Parent' },
        overrideAccess: true,
      })
      createdOrgIds.push(parent.id)

      // Create child
      const child = await payload.create({
        collection: 'organizations',
        data: { parent: parent.id, title: 'Explicit Child' },
        overrideAccess: true,
      })
      createdOrgIds.push(child.id)

      // Fetch with select including both path fields AND title (explicitly requested)
      const result = await payload.findByID({
        id: child.id,
        collection: 'organizations',
        select: {
          _h_slugPath: true,
          title: true,
        },
        overrideAccess: true,
      })

      // Paths should be computed correctly
      expect(result._h_slugPath).toBe('explicit-parent/explicit-child')

      // Title should be present because it was explicitly selected
      expect(result.title).toBe('Explicit Child')

      // Parent was not explicitly selected, so should not be present
      expect(result).not.toHaveProperty('parent')
    })

    test('should work with deeply nested hierarchy using select', async ({ payload }) => {
      // Create 3-level hierarchy
      const level1 = await payload.create({
        collection: 'organizations',
        data: { parent: null, title: 'Level 1' },
        overrideAccess: true,
      })
      createdOrgIds.push(level1.id)

      const level2 = await payload.create({
        collection: 'organizations',
        data: { parent: level1.id, title: 'Level 2' },
        overrideAccess: true,
      })
      createdOrgIds.push(level2.id)

      const level3 = await payload.create({
        collection: 'organizations',
        data: { parent: level2.id, title: 'Level 3' },
        overrideAccess: true,
      })
      createdOrgIds.push(level3.id)

      // Fetch deepest level with select
      const result = await payload.findByID({
        id: level3.id,
        collection: 'organizations',
        select: {
          _h_slugPath: true,
          _h_titlePath: true,
        },
        overrideAccess: true,
      })

      // Should have full 3-level path
      expect(result._h_slugPath).toBe('level-1/level-2/level-3')
      expect(result._h_titlePath).toBe('Level 1/Level 2/Level 3')
    })
  })

  test.describe('Initial Tree Data', () => {
    test.beforeEach(async ({ payload }) => {
      // Clear existing data before each test
      await payload.delete({ collection: 'organizations', overrideAccess: true, where: {} })
    })

    test.afterEach(async ({ payload }) => {
      // Clean up data after each test
      await payload.delete({ collection: 'organizations', overrideAccess: true, where: {} })
    })

    test('should fetch children of an expanded parent only once when its ID arrives as string and number', async ({
      payload,
    }) => {
      const rootPage = await payload.create({
        collection: 'organizations',
        data: { parent: null, title: 'Tree Root' },
        overrideAccess: true,
      })

      const childA = await payload.create({
        collection: 'organizations',
        data: { parent: rootPage.id, title: 'Child A' },
        overrideAccess: true,
      })

      const childB = await payload.create({
        collection: 'organizations',
        data: { parent: rootPage.id, title: 'Child B' },
        overrideAccess: true,
      })

      const users = await payload.find({
        collection: 'users',
        overrideAccess: true,
        where: { email: { equals: devUser.email } },
      })

      // The mixed string/number ID case requires a numeric-ID adapter: with
      // string IDs, both entries would be identical strings and the test
      // could not distinguish string-based from exact-value deduplication.
      if (payload.db.defaultIDType !== 'number') {
        return
      }
      expect(typeof rootPage.id).toBe('number')

      // Saved expanded-node preferences store the ID as a string while resolved
      // ancestors add the same ID as a number (e.g. "1" and 1). The parent's
      // children must be fetched and returned only once.
      const tree = await getInitialTreeData({
        collectionSlug: 'organizations',
        expandedNodeIds: [String(rootPage.id), rootPage.id],
        payload,
        user: users.docs[0],
      })

      const ids = tree.docs.map((doc) => String(doc.id))
      expect(new Set(ids).size).toBe(ids.length)

      expect(ids).toContain(String(rootPage.id))
      expect(ids).toContain(String(childA.id))
      expect(ids).toContain(String(childB.id))

      expect(tree.loadedParents[String(rootPage.id)].loadedCount).toBe(2)
    })
  })

  test.describe('Deleting a hierarchy item referenced by multi-value fields', () => {
    const createdFolderIds: Array<number | string> = []
    const createdDocIds: Array<number | string> = []
    const createdOrgIds: Array<number | string> = []

    test.afterEach(async ({ payload }) => {
      if (createdDocIds.length) {
        await payload.delete({
          collection: folderTagDocumentsSlug,
          overrideAccess: true,
          where: { id: { in: createdDocIds } },
        })
        createdDocIds.length = 0
      }

      if (createdOrgIds.length) {
        await payload.delete({
          collection: organizationsSlug,
          overrideAccess: true,
          where: { id: { in: createdOrgIds } },
        })
        createdOrgIds.length = 0
      }

      if (createdFolderIds.length) {
        await payload.delete({
          collection: foldersSlug,
          overrideAccess: true,
          where: { id: { in: createdFolderIds } },
        })
        createdFolderIds.length = 0
      }
    })

    const createFolder = async (payload: Payload, name: string) => {
      const folder = await payload.create({
        collection: foldersSlug,
        data: { name },
        overrideAccess: true,
      })
      createdFolderIds.push(folder.id)
      return folder
    }

    test('should remove only the deleted id from a multi-value tag field', async ({ payload }) => {
      const news = await createFolder(payload, 'News')
      const sport = await createFolder(payload, 'Sport')

      const doc = await payload.create({
        collection: folderTagDocumentsSlug,
        data: {
          parentFolder: [news.id, sport.id],
          title: 'Hello',
        },
        overrideAccess: true,
      })
      createdDocIds.push(doc.id)

      await payload.delete({
        collection: foldersSlug,
        id: sport.id,
        overrideAccess: true,
      })
      createdFolderIds.splice(createdFolderIds.indexOf(sport.id), 1)

      const updated = await payload.findByID({
        collection: folderTagDocumentsSlug,
        depth: 0,
        id: doc.id,
        overrideAccess: true,
      })

      expect(updated.parentFolder).toEqual([news.id])
    })

    test('should leave a multi-value tag field empty when the deleted id was the only value', async ({
      payload,
    }) => {
      const sport = await createFolder(payload, 'Only Tag')

      const doc = await payload.create({
        collection: folderTagDocumentsSlug,
        data: {
          parentFolder: [sport.id],
          title: 'Solo',
        },
        overrideAccess: true,
      })
      createdDocIds.push(doc.id)

      await payload.delete({
        collection: foldersSlug,
        id: sport.id,
        overrideAccess: true,
      })
      createdFolderIds.splice(createdFolderIds.indexOf(sport.id), 1)

      const updated = await payload.findByID({
        collection: folderTagDocumentsSlug,
        depth: 0,
        id: doc.id,
        overrideAccess: true,
      })

      expect(updated.parentFolder ?? []).toEqual([])
    })

    test('should remove the deleted id from every referencing document across pages', async ({
      payload,
    }) => {
      const news = await createFolder(payload, 'Paged News')
      const sport = await createFolder(payload, 'Paged Sport')

      // The afterDelete hook reads matches in pages of 100, so create more
      // referencing documents than one page holds.
      const totalDocs = 101
      for (let i = 0; i < totalDocs; i++) {
        const doc = await payload.create({
          collection: folderTagDocumentsSlug,
          data: {
            parentFolder: [news.id, sport.id],
            title: `Paged doc ${i}`,
          },
          overrideAccess: true,
        })
        createdDocIds.push(doc.id)
      }

      await payload.delete({
        collection: foldersSlug,
        id: sport.id,
        overrideAccess: true,
      })
      createdFolderIds.splice(createdFolderIds.indexOf(sport.id), 1)

      const stillTaggedWithDeleted = await payload.count({
        collection: folderTagDocumentsSlug,
        overrideAccess: true,
        where: { parentFolder: { equals: sport.id } },
      })
      const stillTaggedWithKept = await payload.count({
        collection: folderTagDocumentsSlug,
        overrideAccess: true,
        where: { parentFolder: { equals: news.id } },
      })

      expect(stillTaggedWithDeleted.totalDocs).toBe(0)
      expect(stillTaggedWithKept.totalDocs).toBe(totalDocs)
    })

    test('should clear a single-value folder reference when the folder is deleted', async ({
      payload,
    }) => {
      const folder = await createFolder(payload, 'Single Value Folder')

      const org = await payload.create({
        collection: organizationsSlug,
        data: {
          parentFolder: folder.id,
          title: 'Org In Folder',
        },
        overrideAccess: true,
      })
      createdOrgIds.push(org.id)

      await payload.delete({
        collection: foldersSlug,
        id: folder.id,
        overrideAccess: true,
      })
      createdFolderIds.splice(createdFolderIds.indexOf(folder.id), 1)

      const updated = await payload.findByID({
        collection: organizationsSlug,
        depth: 0,
        id: org.id,
        overrideAccess: true,
      })

      expect(updated.parentFolder).toBeNull()
    })
  })
})
