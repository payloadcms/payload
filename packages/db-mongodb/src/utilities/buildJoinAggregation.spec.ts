import type { CollectionSlug, Config, SanitizedCollectionConfig, SanitizedConfig } from 'payload'

import { describe, beforeEach, it, expect } from 'vitest'

import { sanitizeConfig } from 'payload'

import type { MongooseAdapter } from '../index.js'

import { buildJoinAggregation } from './buildJoinAggregation.js'

let config: SanitizedConfig
let stationsConfig: SanitizedCollectionConfig

// Standard joins use the ordinary fallback; polymorphic joins preserve
// their stable relationTo and _id ordering after explicitly requested keys.
const expectedSortSpec = { featured: -1, name: 1, createdAt: -1 }
const expectedPolySort = { featured: -1, name: 1 }

const expectedProjectedSort = (property: string, direction: -1 | 1) => ({
  $let: {
    vars: { source: `$${property}` },
    in: {
      $cond: [
        { $isArray: '$$source' },
        {
          $cond: [
            { $eq: [{ $size: '$$source' }, 0] },
            { rank: 0, value: null },
            {
              rank: 1,
              value: {
                $arrayElemAt: [{ $sortArray: { input: '$$source', sortBy: direction } }, 0],
              },
            },
          ],
        },
        { rank: 1, value: { $ifNull: ['$$source', null] } },
      ],
    },
  },
})

const getAdapter = (disableFallbackSort = false): MongooseAdapter => {
  const connectionsConfig = config.collections.find((c) => c.slug === 'connections')!

  return {
    collections: {
      connections: {
        buildQuery: async () => ({}),
        collection: { name: 'connections' },
      },
    },
    disableFallbackSort,
    payload: {
      collections: {
        connections: { config: connectionsConfig },
        stations: { config: stationsConfig },
      },
      config,
    },
    useJoinAggregations: true,
    versions: {},
    // The test only builds the aggregation, without a live Mongo adapter.
  } as unknown as MongooseAdapter
}

const getLookup = (
  aggregation: Awaited<ReturnType<typeof buildJoinAggregation>>,
  as: string,
): { pipeline: Record<string, unknown>[] } => {
  const lookup = aggregation
    .filter((stage) => '$lookup' in stage)
    .map(
      (stage) =>
        (stage as { $lookup: { as: string; pipeline: Record<string, unknown>[] } }).$lookup,
    )
    .find((lookup) => lookup.as === as)

  expect(lookup).toBeDefined()

  return lookup!
}

describe('buildJoinAggregation multi-key sort', () => {
  beforeEach(() => {
    config = sanitizeConfig({
      collections: [
        {
          fields: [
            { name: 'name', type: 'text' },
            { name: 'featured', type: 'checkbox' },
            { name: 'value', type: 'number' },
            { name: '_joinSort0', type: 'number' },
            {
              name: 'items',
              type: 'array',
              fields: [{ name: 'tags', type: 'text', hasMany: true }],
            },
            { name: 'station', relationTo: 'stations', type: 'relationship' },
          ],
          slug: 'connections',
        },
        {
          fields: [
            { name: 'title', type: 'text' },
            {
              collection: 'connections',
              defaultSort: ['-featured', 'name'],
              name: 'connectionsJoin',
              on: 'station',
              type: 'join',
            },
            {
              collection: ['connections'],
              defaultSort: ['-featured', 'name'],
              name: 'connectionsPolyJoin',
              on: 'station',
              type: 'join',
            },
            {
              collection: ['connections'],
              defaultSort: ['name', '-id', '-relationTo'],
              name: 'connectionsPolyByID',
              on: 'station',
              type: 'join',
            },
          ],
          slug: 'stations',
        },
      ],
      secret: 'test-secret',
    } as Config)

    stationsConfig = config.collections.find((c) => c.slug === 'stations')!
  })

  it('should apply every key of a multi-key sort in the standard join $lookup pipeline', async () => {
    const aggregation = await buildJoinAggregation({
      adapter: getAdapter(),
      collection: 'stations' as CollectionSlug,
      collectionConfig: stationsConfig,
    })

    const lookup = getLookup(aggregation, 'connectionsJoin.docs')

    const sortStage = lookup.pipeline.find((stage) => '$sort' in stage) as {
      $sort: Record<string, 1 | -1>
    }

    expect(Object.entries(sortStage.$sort)).toStrictEqual(Object.entries(expectedSortSpec))
  })

  it('should apply every key of a multi-key sort in the polymorphic join $sort, $project and $sortArray stages', async () => {
    const aggregation = await buildJoinAggregation({
      adapter: getAdapter(),
      collection: 'stations' as CollectionSlug,
      collectionConfig: stationsConfig,
    })

    const lookup = getLookup(aggregation, 'connectionsPolyJoin.docs.connections')

    const sortStage = lookup.pipeline.find((stage) => '$sort' in stage) as {
      $sort: Record<string, 1 | -1>
    }

    expect(Object.entries(sortStage.$sort)).toStrictEqual(
      Object.entries({ ...expectedPolySort, _id: 1 }),
    )

    const projectStage = lookup.pipeline.find((stage) => '$project' in stage) as {
      $project: Record<string, unknown>
    }

    // every sort key must be projected so that $sortArray can sort on it
    expect(projectStage.$project).toStrictEqual({
      _joinSort0: expectedProjectedSort('featured', -1),
      _joinSort1: expectedProjectedSort('name', 1),
      relationTo: 1,
      value: '$_id',
    })

    const sortArrayStage = aggregation.find(
      (stage) =>
        '$set' in stage &&
        (stage as { $set: Record<string, unknown> }).$set['connectionsPolyJoin.docs'] !== undefined,
    ) as { $set: Record<string, { $sortArray: { sortBy: Record<string, 1 | -1> } }> }

    expect(
      Object.entries(sortArrayStage.$set['connectionsPolyJoin.docs']!.$sortArray.sortBy),
    ).toStrictEqual(Object.entries({ _joinSort0: -1, _joinSort1: 1, relationTo: 1, _id: 1 }))
  })

  it('should keep deterministic polymorphic pagination for a single non-unique key', async () => {
    const aggregation = await buildJoinAggregation({
      adapter: getAdapter(),
      collection: 'stations' as CollectionSlug,
      collectionConfig: stationsConfig,
      joins: { connectionsPolyJoin: { sort: 'name' } },
    })

    const lookup = getLookup(aggregation, 'connectionsPolyJoin.docs.connections')
    expect(lookup.pipeline.find((stage) => '$sort' in stage)).toStrictEqual({
      $sort: { name: 1, _id: 1 },
    })

    const sortArrayStage = aggregation.find(
      (stage) =>
        '$set' in stage &&
        (stage as { $set: Record<string, unknown> }).$set['connectionsPolyJoin.docs'] !== undefined,
    ) as { $set: Record<string, { $sortArray: { sortBy: Record<string, 1 | -1> } }> }

    expect(
      Object.entries(sortArrayStage.$set['connectionsPolyJoin.docs']!.$sortArray.sortBy),
    ).toStrictEqual(Object.entries({ _joinSort0: 1, relationTo: 1, _id: 1 }))
  })

  it('should keep explicitly requested createdAt ordering in polymorphic joins', async () => {
    const aggregation = await buildJoinAggregation({
      adapter: getAdapter(),
      collection: 'stations' as CollectionSlug,
      collectionConfig: stationsConfig,
      joins: { connectionsPolyJoin: { sort: ['name', '-createdAt'] } },
    })
    const lookup = getLookup(aggregation, 'connectionsPolyJoin.docs.connections')
    expect(lookup.pipeline.find((stage) => '$sort' in stage)).toStrictEqual({
      $sort: { name: 1, createdAt: -1, _id: 1 },
    })
  })

  it('should preserve the existing projection for a sort through a dotted path', async () => {
    const aggregation = await buildJoinAggregation({
      adapter: getAdapter(),
      collection: 'stations' as CollectionSlug,
      collectionConfig: stationsConfig,
      joins: { connectionsPolyJoin: { sort: ['name', '-items.tags'] } },
    })
    const lookup = getLookup(aggregation, 'connectionsPolyJoin.docs.connections')
    expect(lookup.pipeline.find((stage) => '$sort' in stage)).toStrictEqual({
      $sort: { name: 1, 'items.tags': -1, _id: 1 },
    })
    expect(lookup.pipeline.find((stage) => '$project' in stage)).toStrictEqual({
      $project: {
        _joinSort0: expectedProjectedSort('name', 1),
        _joinSort1: '$items.tags',
        relationTo: 1,
        value: '$_id',
      },
    })
  })

  it('should preserve explicitly requested directions for polymorphic tiebreaker keys', async () => {
    const aggregation = await buildJoinAggregation({
      adapter: getAdapter(true),
      collection: 'stations' as CollectionSlug,
      collectionConfig: stationsConfig,
    })

    const lookup = getLookup(aggregation, 'connectionsPolyByID.docs.connections')
    const sortStage = lookup.pipeline.find((stage) => '$sort' in stage) as {
      $sort: Record<string, 1 | -1>
    }
    const explicitSort = { name: 1, _id: -1, relationTo: -1 }
    expect(Object.entries(sortStage.$sort)).toStrictEqual(Object.entries(explicitSort))

    const projectStage = lookup.pipeline.find((stage) => '$project' in stage) as {
      $project: Record<string, unknown>
    }
    expect(projectStage.$project).toStrictEqual({
      _joinSort0: expectedProjectedSort('name', 1),
      relationTo: 1,
      value: '$_id',
    })

    const sortArrayStage = aggregation.find(
      (stage) =>
        '$set' in stage &&
        (stage as { $set: Record<string, unknown> }).$set['connectionsPolyByID.docs'] !== undefined,
    ) as { $set: Record<string, { $sortArray: { sortBy: Record<string, 1 | -1> } }> }
    expect(
      Object.entries(sortArrayStage.$set['connectionsPolyByID.docs']!.$sortArray.sortBy),
    ).toStrictEqual(Object.entries({ _joinSort0: 1, _id: -1, relationTo: -1 }))
  })

  it('should project a sort field whose name matches its temporary key', async () => {
    const aggregation = await buildJoinAggregation({
      adapter: getAdapter(),
      collection: 'stations' as CollectionSlug,
      collectionConfig: stationsConfig,
      joins: { connectionsPolyJoin: { sort: ['-_joinSort0', 'name'] } },
    })
    const lookup = getLookup(aggregation, 'connectionsPolyJoin.docs.connections')
    expect(lookup.pipeline.find((stage) => '$project' in stage)).toStrictEqual({
      $project: {
        _joinSort0: expectedProjectedSort('_joinSort0', -1),
        _joinSort1: expectedProjectedSort('name', 1),
        relationTo: 1,
        value: '$_id',
      },
    })
  })

  it('should not overwrite the document reference with a sortable value field or expose sort values', async () => {
    const aggregation = await buildJoinAggregation({
      adapter: getAdapter(),
      collection: 'stations' as CollectionSlug,
      collectionConfig: stationsConfig,
      joins: { connectionsPolyJoin: { sort: ['name', 'value'] } },
    })
    const lookup = getLookup(aggregation, 'connectionsPolyJoin.docs.connections')
    expect(lookup.pipeline.find((stage) => '$project' in stage)).toStrictEqual({
      $project: {
        _joinSort0: expectedProjectedSort('name', 1),
        _joinSort1: expectedProjectedSort('value', 1),
        relationTo: 1,
        value: '$_id',
      },
    })
    expect(aggregation).toContainEqual({
      $set: {
        'connectionsPolyJoin.docs': {
          $map: {
            as: 'doc',
            in: { relationTo: '$$doc.relationTo', value: '$$doc.value' },
            input: '$connectionsPolyJoin.docs',
          },
        },
      },
    })
  })
})
