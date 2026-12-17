import type { MongooseAdapter } from '@payloadcms/db-mongodb'
import type { IndexDirection, IndexOptions, Schema } from 'mongoose'
import type { FlattenedField, Payload, SanitizedConfig } from 'payload'

import { ConnectionStates } from 'mongoose'
import assert from 'node:assert/strict'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { buildConfig, isolateObjectProperty, reload } from 'payload'
import { afterAll, afterEach, beforeAll } from 'vitest'

import type { SchemaCachePage } from './payload-types.js'

import { describe, it as test } from '../__helpers/int/vitest.js'
import { initPayloadInt } from '../__helpers/shared/initPayloadInt.js'
import {
  leafBlockSlug,
  leftBlockSlug,
  numericTargetsSlug,
  pagesSlug,
  rootBlockSlug,
} from './config.js'

const transactionAdapters = {
  db: (adapter: string) => ['documentdb', 'mongodb', 'mongodb-atlas'].includes(adapter),
}

const remapTargets = (config: SanitizedConfig): SanitizedConfig => ({
  ...config,
  collections: config.collections.map((collection) =>
    collection.slug === numericTargetsSlug ? { ...collection, dbName: 'new_targets' } : collection,
  ),
})

type NestedLayout = NonNullable<SchemaCachePage['layout']>

const filename = fileURLToPath(import.meta.url)
const dirname = path.dirname(filename)

let config: SanitizedConfig
const createdPageIDs: SchemaCachePage['id'][] = []
const createdTargetIDs: number[] = []
let nextTargetID = 100
let payload: Payload

describe('MongoDB schema build cache', { db: 'mongo' }, () => {
  beforeAll(async () => {
    ;({ config, payload } = await initPayloadInt(dirname))
  })

  afterEach(async () => {
    for (const id of createdPageIDs) {
      await payload.delete({ id, collection: pagesSlug, overrideAccess: true })
    }
    createdPageIDs.length = 0

    for (const id of createdTargetIDs) {
      await payload.delete({ id, collection: numericTargetsSlug, overrideAccess: true })
    }
    createdTargetIDs.length = 0
  })

  afterAll(async () => {
    const { connection } = payload.db

    await payload.destroy()
    assert.equal(connection.readyState, ConnectionStates.disconnected)
  })

  test('should create and read nested referenced blocks', async () => {
    const target = await createTarget({ payload })
    const page = await payload.create({
      collection: pagesSlug,
      data: {
        layout: createNestedLayout({ targetID: target.id, value: 'initial value' }),
        title: 'Nested blocks',
      },
      depth: 0,
      locale: 'en',
      overrideAccess: true,
    })
    createdPageIDs.push(page.id)

    const result = await payload.findByID({
      id: page.id,
      collection: pagesSlug,
      depth: 0,
      locale: 'en',
      overrideAccess: true,
    })
    const leaf = getFirstLeaf(result.layout)

    assert.equal(leaf.value, 'initial value')
    assert.equal(leaf.localizedText, 'English leaf')
    assert.deepEqual(leaf.location, [10, 20])
  })

  test('should update a value inside a nested referenced block', async () => {
    const target = await createTarget({ payload })
    const page = await payload.create({
      collection: pagesSlug,
      data: {
        layout: createNestedLayout({ targetID: target.id, value: 'before update' }),
        title: 'Update nested blocks',
      },
      depth: 0,
      locale: 'en',
      overrideAccess: true,
    })
    createdPageIDs.push(page.id)

    const result = await payload.update({
      id: page.id,
      collection: pagesSlug,
      data: {
        layout: createNestedLayout({ targetID: target.id, value: 'after update' }),
      },
      depth: 0,
      locale: 'en',
      overrideAccess: true,
    })

    assert.equal(getFirstLeaf(result.layout).value, 'after update')
  })

  test('should keep localized nested blocks independent in en and de', async () => {
    const target = await createTarget({ payload })
    const page = await payload.create({
      collection: pagesSlug,
      data: {
        localizedLayout: createNestedLayout({
          localizedText: 'English localized leaf',
          targetID: target.id,
          value: 'English value',
        }),
        title: 'Localized nested blocks',
      },
      locale: 'en',
      overrideAccess: true,
    })
    createdPageIDs.push(page.id)

    await payload.update({
      id: page.id,
      collection: pagesSlug,
      data: {
        localizedLayout: createNestedLayout({
          localizedText: 'German localized leaf',
          targetID: target.id,
          value: 'German value',
        }),
      },
      locale: 'de',
      overrideAccess: true,
    })

    const result = await payload.findByID({
      id: page.id,
      collection: pagesSlug,
      depth: 0,
      locale: 'all',
      overrideAccess: true,
    })
    const localizedLayout = result.localizedLayout as unknown as {
      de: NestedLayout
      en: NestedLayout
    }

    assert.equal(getFirstLeaf(localizedLayout.en).localizedText, 'English localized leaf')
    assert.equal(getFirstLeaf(localizedLayout.de).localizedText, 'German localized leaf')
  })

  test('should create and read a version with nested referenced blocks', async () => {
    const target = await createTarget({ payload })
    const page = await payload.create({
      collection: pagesSlug,
      data: {
        layout: createNestedLayout({ targetID: target.id, value: 'version value' }),
        title: 'Versioned nested blocks',
      },
      depth: 0,
      draft: true,
      locale: 'en',
      overrideAccess: true,
    })
    createdPageIDs.push(page.id)

    const versions = await payload.findVersions({
      collection: pagesSlug,
      depth: 0,
      locale: 'en',
      overrideAccess: true,
      where: {
        parent: {
          equals: page.id,
        },
      },
    })

    assert.ok(versions.docs.length > 0)
    assert.equal(getFirstLeaf(versions.docs[0]!.version.layout).value, 'version value')
  })

  test('should preserve numeric relationship values inside cached blocks', async () => {
    const target = await createTarget({ payload })
    const page = await payload.create({
      collection: pagesSlug,
      data: {
        layout: createNestedLayout({ targetID: target.id, value: 'numeric relationship' }),
        title: 'Numeric relationship',
      },
      depth: 0,
      locale: 'en',
      overrideAccess: true,
    })
    createdPageIDs.push(page.id)

    assert.equal(typeof target.id, 'number')
    assert.equal(getFirstLeaf(page.layout).target, target.id)
    assert.equal(typeof getFirstLeaf(page.layout).target, 'number')
  })

  test('should preserve unique and geospatial index definitions', () => {
    const leafSchema = getCompiledLeafSchema({ payload })
    const indexes = leafSchema.indexes() as [Record<string, IndexDirection>, IndexOptions][]
    const indexesByPath = Object.fromEntries(
      indexes.map(([definition, options]) => [Object.keys(definition)[0], { definition, options }]),
    )

    assert.deepEqual(indexesByPath.uniqueText?.definition, { uniqueText: 1 })
    assert.equal(indexesByPath.uniqueText?.options.sparse, true)
    assert.equal(indexesByPath.uniqueText?.options.unique, true)
    assert.deepEqual(indexesByPath.location?.definition, { location: '2dsphere' })
  })

  test('should keep an active MongoDB session usable while rebuilding models on reload', async () => {
    const client = payload.db.connection.getClient()
    const model = payload.db.collections[pagesSlug]

    await client.withSession(async (session) => {
      await client.db().command({ ping: 1 }, { session })
      await reload(payload.config, payload, true)

      await client.db().command({ ping: 1 }, { session })
      assert.ok(payload.db.connection.getClient() === client)
      assert.ok(payload.db.collections[pagesSlug])
      assert.notEqual(payload.db.collections[pagesSlug], model)
      assert.equal(payload.db.connection.get('autoIndex'), false)
    })
  })

  test(
    'should invalidate transactions only when a collection binding changes',
    transactionAdapters,
    async () => {
      const updated = remapTargets(config)
      const req: { transactionID?: number | string } = {}
      const write = (transactionID: number | string) => {
        req.transactionID = transactionID

        return payload.db.create({
          collection: numericTargetsSlug,
          data: { id: 123, title: 'In flight' },
          req,
        })
      }

      let transactionID = await payload.db.beginTransaction()

      assert.ok(transactionID)

      try {
        await reload(updated, payload, true)
        assert.equal(payload.db.collections[numericTargetsSlug]?.collection.name, 'new_targets')
        await assert.rejects(write(transactionID), /collection binding changed/i)
        await payload.db.rollbackTransaction(transactionID)

        transactionID = await payload.db.beginTransaction()
        assert.ok(transactionID)
        await reload(updated, payload, true)

        const doc = await write(transactionID)
        assert.equal(doc.title, 'In flight')
        await payload.db.commitTransaction(transactionID)
        assert.equal(payload.db.sessions[transactionID], undefined)

        const committed = await payload.db.connection
          .collection('new_targets')
          .findOne({ title: 'In flight' })
        assert.ok(committed)
      } finally {
        if (transactionID) {
          await payload.db.rollbackTransaction(transactionID)
        }

        await payload.db.connection.collection('new_targets').deleteOne({ title: 'In flight' })
        await reload(config, payload, true)
      }
    },
  )

  test(
    'should reject a transaction when only the global version binding changes',
    transactionAdapters,
    async () => {
      const { globals } = await buildConfig({
        db: config.db,
        globals: [{ slug: 'settings', fields: [{ name: 'title', type: 'text' }], versions: true }],
        secret: config.secret,
      })
      const settings = globals[0]
      assert.ok(settings)

      await reload({ ...config, globals }, payload, true)
      const transactionID = await payload.db.beginTransaction()
      assert.ok(transactionID)

      try {
        await reload(
          { ...config, globals: [{ ...settings, dbName: 'new_settings' }] },
          payload,
          true,
        )
        assert.equal(payload.db.versions.settings?.collection.name, '_new_settings_versions')
        await assert.rejects(
          payload.db.findGlobalVersions({ global: settings.slug, req: { transactionID } }),
          /collection binding changed/i,
        )
      } finally {
        await payload.db.rollbackTransaction(transactionID)
        await reload(config, payload, true)
      }
    },
  )

  test(
    'should roll back a pending write if its collection changes before commit',
    transactionAdapters,
    async () => {
      const transactionID = await payload.db.beginTransaction()
      assert.ok(transactionID)

      try {
        await payload.db.create({
          collection: numericTargetsSlug,
          data: { id: 124, title: 'Pending' },
          req: { transactionID },
        })
        await reload(remapTargets(config), payload, true)
        await assert.rejects(
          payload.db.commitTransaction(transactionID),
          /collection binding changed/i,
        )
        assert.equal(payload.db.sessions[transactionID], undefined)
      } finally {
        await payload.db.rollbackTransaction(transactionID)
        await reload(config, payload, true)
      }

      const { totalDocs } = await payload.count({
        collection: numericTargetsSlug,
        overrideAccess: true,
        where: { id: { equals: 124 } },
      })
      assert.equal(totalDocs, 0)
    },
  )

  for (const requestType of ['shared', 'localized']) {
    test(
      `should reject an outer write after rollback through a ${requestType} request`,
      transactionAdapters,
      async () => {
        const updated = remapTargets(config)
        const target = updated.collections.find(({ slug }) => slug === numericTargetsSlug)

        assert.ok(target)

        let nestedRejected = false

        target.hooks = {
          ...target.hooks,
          beforeChange: [
            async ({ data, req }) => {
              await reload(config, payload, true)
              await assert.rejects(
                payload.create({
                  collection: numericTargetsSlug,
                  data: { id: 125, title: 'Nested' },
                  overrideAccess: true,
                  req:
                    requestType === 'shared'
                      ? req
                      : isolateObjectProperty(req, ['fallbackLocale', 'locale']),
                }),
                /collection binding changed/i,
              )
              nestedRejected = true
              return data
            },
          ],
        }

        try {
          await reload(updated, payload, true)
          await assert.rejects(
            payload.create({
              collection: numericTargetsSlug,
              data: { id: 126, title: 'Outer' },
              overrideAccess: true,
            }),
            /collection binding changed/i,
          )
          assert.ok(nestedRejected)
        } finally {
          await reload(config, payload, true)
        }
      },
    )
  }

  test('should block Local API calls while rebuilding the models', async () => {
    const original = payload.db.afterCreateConnection
    let checked = false

    payload.db.afterCreateConnection = async () => {
      await assert.rejects(
        payload.count({ collection: numericTargetsSlug, overrideAccess: true }),
        /reload/i,
      )
      checked = true
    }

    try {
      await reload(remapTargets(config), payload, true)
      assert.ok(checked)
    } finally {
      payload.db.afterCreateConnection = original
      await reload(config, payload, true)
    }
  })

  test('should keep existing callers out until reconnection finishes', async () => {
    const original = payload.db.afterOpenConnection
    const count = () => payload.count({ collection: numericTargetsSlug, overrideAccess: true })
    let release!: () => void
    const paused = new Promise<void>((resolve) => {
      release = resolve
    })
    const entered = new Promise<void>((resolve) => {
      payload.db.afterOpenConnection = async () => {
        await count()
        resolve()
        await paused
      }
    })

    const pending = reload(config, payload, true)

    try {
      await Promise.race([entered, pending])
      await assert.rejects(count(), /reload/i)
    } finally {
      release()
      payload.db.afterOpenConnection = original
      await pending
    }

    await count()
  })

  for (const operation of ['count', 'migrate']) {
    test(`should allow ${operation} in a connection hook while recovering from a failed reload`, async () => {
      const original = payload.db.afterOpenConnection
      let recovered = false

      payload.db.afterOpenConnection = () => {
        throw new Error('Connection interrupted')
      }

      try {
        await assert.rejects(reload(config, payload, true), /Connection interrupted/)

        payload.db.afterOpenConnection = async (adapter) => {
          if (operation === 'migrate') {
            await adapter.migrate({ migrations: [] })
          } else {
            await adapter.payload.count({ collection: numericTargetsSlug, overrideAccess: true })
          }
          recovered = true
        }

        await reload(config, payload, true)
        assert.ok(recovered)
      } finally {
        payload.db.afterOpenConnection = original
        await reload(config, payload, true)
      }
    })
  }

  test('should block writes on an existing instance after a failed reload until retry', async () => {
    const updated = remapTargets(config)
    const fail = () => {
      throw new Error('Reload interrupted')
    }

    const original = payload.db.afterCreateConnection
    payload.db.afterCreateConnection = fail

    try {
      await assert.rejects(reload(updated, payload, true), /Reload interrupted/)
      await assert.rejects(
        payload.create({
          collection: numericTargetsSlug,
          data: { id: 127, title: 'After failure' },
          overrideAccess: true,
        }),
        /Reload interrupted/,
      )
    } finally {
      payload.db.afterCreateConnection = original
      await reload(config, payload, true)
    }

    const { totalDocs } = await payload.count({
      collection: numericTargetsSlug,
      overrideAccess: true,
      where: { id: { equals: 127 } },
    })
    assert.equal(totalDocs, 0)
  })

  test('should rebuild block templates after a configuration reload', async () => {
    const secondConfigField: FlattenedField = { name: 'secondConfigValue', type: 'text' }
    const alternateConfig: SanitizedConfig = {
      ...config,
      blocks: (config.blocks ?? []).map((block) =>
        block.slug === leafBlockSlug
          ? {
              ...block,
              fields: [...block.fields, secondConfigField],
              flattenedFields: [...block.flattenedFields, secondConfigField],
            }
          : block,
      ),
    }

    try {
      await reload(alternateConfig, payload, true, {
        config: alternateConfig,
        disableDBConnect: true,
      })

      assert.ok(getCompiledLeafSchema({ payload }).path('secondConfigValue'))
    } finally {
      await reload(config, payload, true, { config, disableDBConnect: true })
    }
  })
})

const createNestedLayout = ({
  localizedText = 'English leaf',
  targetID,
  value,
}: {
  localizedText?: string
  targetID: number
  value: string
}): NestedLayout => [
  {
    blockType: rootBlockSlug,
    branches: [
      {
        blockType: leftBlockSlug,
        leaves: [
          {
            blockType: leafBlockSlug,
            localizedText,
            location: [10, 20],
            target: targetID,
            uniqueText: `${value} unique`,
            value,
          },
        ],
      },
    ],
  },
]

const createTarget = async ({
  payload,
}: {
  payload: Parameters<typeof getCompiledLeafSchema>[0]['payload']
}) => {
  const target = await payload.create({
    collection: numericTargetsSlug,
    data: {
      id: nextTargetID++,
      title: 'Numeric target',
    },
    overrideAccess: true,
  })

  createdTargetIDs.push(target.id)

  return target
}

const getFirstLeaf = (layout: NestedLayout | null | undefined) => {
  const root = layout?.[0]

  if (!root || root.blockType !== rootBlockSlug) {
    throw new Error('Expected the first layout item to be the root block.')
  }

  const branch = root.branches?.[0]

  if (!branch || branch.blockType !== leftBlockSlug) {
    throw new Error('Expected the first branch to be the left block.')
  }

  const leaf = branch.leaves?.[0]

  if (!leaf || leaf.blockType !== leafBlockSlug) {
    throw new Error('Expected the first nested item to be the leaf block.')
  }

  return leaf
}

const getCompiledLeafSchema = ({ payload }: { payload: Payload }): Schema => {
  const pagesModel = (payload.db as unknown as MongooseAdapter).collections[pagesSlug]

  if (!pagesModel) {
    throw new Error(`Expected a compiled model for ${pagesSlug}.`)
  }

  const pagesSchema = pagesModel.schema
  const rootSchema = getDiscriminator({ slug: rootBlockSlug, path: 'layout', schema: pagesSchema })
  const leftSchema = getDiscriminator({ slug: leftBlockSlug, path: 'branches', schema: rootSchema })

  return getDiscriminator({ slug: leafBlockSlug, path: 'leaves', schema: leftSchema })
}

const getDiscriminator = ({
  slug,
  path,
  schema,
}: {
  path: string
  schema: Schema
  slug: string
}): Schema => {
  const discriminator = (
    schema.path(path) as unknown as {
      schema: { discriminators?: Record<string, Schema> }
    }
  ).schema.discriminators?.[slug]

  if (!discriminator) {
    throw new Error(`Expected ${slug} discriminator at ${path}.`)
  }

  return discriminator
}
