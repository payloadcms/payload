import { expect } from 'vitest'

import { test } from '../__helpers/int/vitest.js'
import { devUser } from '../credentials.js'
import { postsSlug } from './collections/Posts/index.js'

let token: string

const { email, password } = devUser

test.suite('Admin (Root) Tests', { config: './config.ts' }, () => {
  // --__--__--__--__--__--__--__--__--__
  // Boilerplate test setup/teardown
  // --__--__--__--__--__--__--__--__--__
  test.beforeEach(async ({ restClient }) => {
    const data = await restClient
      .POST('/users/login', {
        body: JSON.stringify({
          email,
          password,
        }),
      })
      .then((res) => res.json())

    token = data.token
  })

  // --__--__--__--__--__--__--__--__--__
  // You can run tests against the local API or the REST API
  // use the tests below as a guide
  // --__--__--__--__--__--__--__--__--__

  test('local API example', async ({ payload }) => {
    const newPost = await payload.create({
      collection: postsSlug,
      data: {
        text: 'LOCAL API EXAMPLE',
      },
      overrideAccess: true,
    })

    expect(newPost.text).toEqual('LOCAL API EXAMPLE')
  })

  test('rest API example', async ({ restClient }) => {
    const data = await restClient
      .POST(`/${postsSlug}`, {
        body: JSON.stringify({
          text: 'REST API EXAMPLE',
        }),
        headers: {
          Authorization: `JWT ${token}`,
        },
      })
      .then((res) => res.json())

    expect(data.doc.text).toEqual('REST API EXAMPLE')
  })

  test('should fall back to default icon in /api/og when custom graphics.Icon is configured and importMap is undefined', async ({
    payload,
    restClient,
  }) => {
    const defaultResponse = await restClient.GET('/og', {
      auth: false,
      query: { title: 'Custom Icon Fallback' },
    })

    expect(defaultResponse.status).toBe(200)
    const defaultImage = Buffer.from(await defaultResponse.arrayBuffer())

    const previousGraphics = payload.config.admin.components?.graphics
    const hasImportMap = 'importMap' in payload && payload.importMap !== undefined
    const previousImportMap = payload.importMap

    payload.config.admin.components = {
      ...payload.config.admin.components,
      graphics: {
        ...previousGraphics,
        Icon: '/components/Icon#Icon',
      },
    }
    Reflect.deleteProperty(payload, 'importMap')

    try {
      const response = await restClient.GET('/og', {
        auth: false,
        query: { title: 'Custom Icon Fallback' },
      })

      expect(response.status).toBe(200)
      expect(response.headers.get('Content-Type')).toBe('image/png')

      const image = Buffer.from(await response.arrayBuffer())
      expect(image.equals(defaultImage)).toBe(true)
    } finally {
      if (hasImportMap) {
        payload.importMap = previousImportMap
      }
      if (previousGraphics === undefined) {
        delete payload.config.admin.components.graphics
      } else {
        payload.config.admin.components.graphics = previousGraphics
      }
    }
  })
})
