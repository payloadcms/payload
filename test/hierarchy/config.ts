import { fileURLToPath } from 'node:url'
import path from 'path'

const filename = fileURLToPath(import.meta.url)
const dirname = path.dirname(filename)

import type { CollectionConfig } from 'payload'

import { createFolderField, createTagField } from 'payload'

import { buildConfigWithDefaults } from '../buildConfigWithDefaults.js'
import { devUser } from '../credentials.js'
import { joinedCollections } from './collections/joined.js'
import { seed } from './seed.js'
import { foldersSlug, folderTagDocumentsSlug } from './shared.js'

// Categories collection with sidebar tab disabled (should appear in nav, not as tab)
export const Categories: CollectionConfig = {
  slug: 'categories',
  admin: {
    useAsTitle: 'name',
  },
  fields: [
    {
      name: 'name',
      type: 'text',
      required: true,
    },
  ],
  hierarchy: {
    admin: {
      components: {
        Icon: {
          clientProps: { color: '#39FF14' }, // Neon Green
          path: '/components/ColoredDiagramIcon.tsx#ColoredDiagramIcon',
        },
      },
      injectSidebarTab: false,
    },
    parentFieldName: 'parent',
  },
  versions: false,
}

// Pages collection with dedicated slug field (tests slugField config option)
export const Pages: CollectionConfig = {
  slug: 'pages',
  admin: {
    useAsTitle: 'title',
  },
  fields: [
    {
      name: 'title',
      type: 'text',
      required: true,
    },
    {
      name: 'slug',
      type: 'text',
    },
  ],
  hierarchy: {
    admin: {
      components: {
        Icon: {
          clientProps: { color: '#FF1493' }, // Neon Pink
          path: '/components/ColoredDiagramIcon.tsx#ColoredDiagramIcon',
        },
      },
    },
    parentFieldName: 'parent',
    slugField: 'slug', // Use dedicated slug field for _h_slugPath
  },
  versions: false,
}

// Regions collection with explicit group (should appear in BOTH nav and as sidebar tab)
export const Regions: CollectionConfig = {
  slug: 'regions',
  admin: {
    group: 'Geography',
    useAsTitle: 'name',
  },
  fields: [
    {
      name: 'name',
      type: 'text',
      required: true,
    },
  ],
  hierarchy: {
    admin: {
      components: {
        Icon: {
          clientProps: { color: '#ff0077' }, // Neon Cyan
          path: '/components/ColoredDiagramIcon.tsx#ColoredDiagramIcon',
        },
      },
    },
    parentFieldName: 'parent',
  },
  versions: false,
}

// Departments collection with custom field names
export const Departments: CollectionConfig = {
  slug: 'departments',
  admin: {
    useAsTitle: 'deptName',
  },
  fields: [
    {
      name: 'deptName',
      type: 'text',
      required: true,
    },
  ],
  hierarchy: {
    admin: {
      components: {
        Icon: {
          clientProps: { color: '#FF6600' }, // Neon Orange
          path: '/components/ColoredDiagramIcon.tsx#ColoredDiagramIcon',
        },
      },
    },
    parentFieldName: 'parentDept',
    slugPathFieldName: '_breadcrumbSlug',
    titlePathFieldName: '_breadcrumbTitle',
  },
  versions: false,
}

// Divisions collection - dedicated to tree-limit / load-more keyboard regression tests
export const Divisions: CollectionConfig = {
  slug: 'divisions',
  admin: {
    useAsTitle: 'title',
  },
  fields: [
    {
      name: 'title',
      type: 'text',
      required: true,
    },
  ],
  hierarchy: {
    admin: {
      treeLimit: 3,
    },
    parentFieldName: 'parent',
  },
  versions: false,
}

// Organizations collection with hierarchy (main test collection)
export const Organizations: CollectionConfig = {
  slug: 'organizations',
  admin: {
    useAsTitle: 'title',
  },
  fields: [
    {
      name: 'title',
      type: 'text',
      required: true,
    },
    {
      name: 'content',
      type: 'text',
    },
    createFolderField({ relationTo: 'folders' }),
    {
      name: 'restrictedFolder',
      type: 'relationship',
      admin: {
        components: { Field: '@payloadcms/ui/rsc#HierarchyField' },
        position: 'sidebar',
      },
      label: 'Restricted folder',
      relationTo: 'folders',
    },
  ],
  hierarchy: {
    admin: {
      components: {
        Icon: {
          clientProps: { color: '#00BFFF' }, // Neon Blue
          path: '/components/ColoredDiagramIcon.tsx#ColoredDiagramIcon',
        },
      },
    },
    parentFieldName: 'parent',
  },
  versions: {
    drafts: {
      autosave: {
        interval: 1000,
      },
    },
  },
}

// Folders collection with collectionSpecific (enables filter in tree search)
export const Folders: CollectionConfig = {
  slug: foldersSlug,
  access: {
    // Row-level update access: locked folders are read-only
    update: () => ({ isLocked: { not_equals: true } }),
  },
  admin: {
    defaultColumns: ['name', 'parentFolder'],
    useAsTitle: 'name',
  },
  fields: [
    {
      name: 'name',
      type: 'text',
      required: true,
    },
    {
      name: 'isLocked',
      type: 'checkbox',
    },
  ],
  folders: {
    admin: {
      components: {
        Icon: {
          clientProps: { color: '#BF00FF' }, // Neon Purple
          path: '/components/ColoredDiagramIcon.tsx#ColoredDiagramIcon',
        },
      },
    },
    collectionSpecific: { fieldName: 'allowedTypes' },
    parentFieldName: 'parentFolder',
  },
  versions: false,
}

// Test collection with a hasMany relationship to the collection-specific hierarchy
export const FolderTagDocuments: CollectionConfig = {
  slug: folderTagDocumentsSlug,
  admin: {
    useAsTitle: 'title',
  },
  fields: [
    {
      name: 'title',
      type: 'text',
      required: true,
    },
    createTagField({ relationTo: foldersSlug }),
  ],
  versions: false,
}

// Products collection with localized title field
export const Products: CollectionConfig = {
  slug: 'products',
  admin: {
    defaultColumns: ['name', 'parentFolder'],
    useAsTitle: 'name',
  },
  fields: [
    {
      name: 'name',
      type: 'text',
      localized: true,
      required: true,
    },
    {
      name: 'description',
      type: 'text',
      localized: true,
    },
    createFolderField({ relationTo: 'folders' }),
  ],
  hierarchy: {
    admin: {
      components: {
        Icon: {
          clientProps: { color: '#FFFF00' }, // Neon Yellow
          path: '/components/ColoredDiagramIcon.tsx#ColoredDiagramIcon',
        },
      },
    },
    parentFieldName: 'parent',
  },
  versions: {
    drafts: true,
  },
}

export default buildConfigWithDefaults({
  config: {
    admin: {
      importMap: {
        baseDir: path.resolve(dirname),
      },
    },
    collections: [
      Categories,
      Departments,
      Divisions,
      Folders,
      FolderTagDocuments,
      Organizations,
      Pages,
      Products,
      Regions,
      ...joinedCollections,
    ],
    debug: true,
    localization: {
      defaultLocale: 'en',
      fallback: true,
      locales: ['en', 'es', 'de'],
    },
    typescript: {
      outputFile: path.resolve(dirname, 'payload-types.ts'),
    },
  },
  seed: async (payload) => {
    await payload.create({
      collection: 'users',
      data: {
        email: devUser.email,
        password: devUser.password,
      },
      overrideAccess: true,
    })
    await seed(payload)
  },
  suite: 'hierarchy',
})
