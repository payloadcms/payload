import type { Payload } from 'payload'

import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { getTestSuiteDir } from '../__helpers/shared/getTestSuiteDir.js'
import { devUser, regularUser } from '../credentials.js'
import { seedEditions } from './seedEditions.js'

const uploadsSuite = getTestSuiteDir({
  fallbackDir: path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../uploads'),
  suitePath: 'uploads',
})

export async function seed(payload: Payload) {
  const north = await payload.create({
    overrideAccess: true,
    collection: 'tenants',
    data: { name: 'North Studio' },
  })
  const south = await payload.create({
    overrideAccess: true,
    collection: 'tenants',
    data: { name: 'South Studio' },
  })
  for (const { email, password, tenants } of [
    { ...devUser, tenants: [] },
    { ...regularUser, tenants: [{ tenant: north.id }] },
    {
      email: 'south@payloadcms.com',
      password: regularUser.password,
      tenants: [{ tenant: south.id }],
    },
  ]) {
    await payload.create({
      collection: 'users',
      data: { email, password, tenants },
      overrideAccess: true,
    })
  }
  const cover = await payload.create({
    collection: 'media',
    data: { title: 'Field notes cover' },
    filePath: path.resolve(uploadsSuite, 'image.jpg'),
    overrideAccess: true,
  })
  await payload.create({
    collection: 'media',
    data: { title: 'Alternate cover' },
    filePath: path.resolve(uploadsSuite, 'image.png'),
    overrideAccess: true,
  })
  await payload.create({
    collection: 'articles',
    data: {
      _status: 'published',
      body: {
        root: {
          type: 'root',
          children: [
            {
              type: 'block',
              version: 2,
              format: '',
              fields: {
                id: '670000000000000000000001',
                blockType: 'photo',
                blockName: 'Opening photo',
                image: cover.id,
              },
            },
          ],
          direction: null,
          format: '',
          indent: 0,
          version: 1,
        },
      },
      gallery: [{ image: cover.id }],
      hero: cover.id,
      title: 'Field notes',
    },
    overrideAccess: true,
  })
  await payload.updateGlobal({ slug: 'settings', data: { logo: cover.id }, overrideAccess: true })
  await seedEditions({ cover, north, payload, south, uploadsSuite })
  await payload.reindexReferences()
}
