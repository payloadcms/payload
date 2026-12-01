import type { CollectionConfig } from 'payload'

import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createFolderField } from 'payload'

import { buildConfigWithDefaults } from '../buildConfigWithDefaults.js'
import { devUser } from '../credentials.js'

const dirname = path.dirname(fileURLToPath(import.meta.url))

const folders: CollectionConfig = {
  slug: 'demo-folders',
  admin: { useAsTitle: 'title' },
  fields: [{ name: 'title', type: 'text', required: true }],
  folders: { parentFieldName: 'parentFolder' },
}

const documents: CollectionConfig[] = ['demo-articles', 'demo-notes'].map((slug) => ({
  slug,
  admin: { useAsTitle: 'title' },
  versions: { drafts: true },
  fields: [
    { name: 'title', type: 'text', required: true },
    createFolderField({ relationTo: folders.slug }),
  ],
}))

export default buildConfigWithDefaults({
  config: {
    collections: [folders, ...documents],
    typescript: {
      autoGenerate: false,
      outputFile: path.resolve(dirname, 'payload-types.ts'),
    },
  },
  seed: async (payload) => {
    await payload.create({
      collection: 'users',
      data: { email: devUser.email, password: devUser.password },
      overrideAccess: true,
    })
    const folder = await payload.create({
      collection: folders.slug,
      data: { title: 'Mixed collection demo' },
      overrideAccess: true,
    })
    await payload.create({
      collection: folders.slug,
      data: { title: 'Design assets', parentFolder: folder.id },
      overrideAccess: true,
    })
    for (let index = 1; index <= 14; index++) {
      await payload.create({
        collection: index % 2 ? 'demo-articles' : 'demo-notes',
        draft: true,
        overrideAccess: true,
        data: {
          title:
            index % 2 ? `Article ${index}: product launch` : `Note ${index}: planning checklist`,
          parentFolder: folder.id,
          updatedAt: new Date(Date.UTC(2026, 11, 1, 15, index)).toISOString(),
        },
      })
    }
  },
  suite: 'hierarchy-mixed',
})
