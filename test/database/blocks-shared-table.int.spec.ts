import type { Payload, Where } from 'payload'

import { expect } from 'vitest'

import { test } from '../__helpers/int/vitest.js'

const slug = 'blocks-same-table'

// `blocksAbove` and `blocksBelow` both allow the same block, so the drizzle adapters store their
// rows in one `blocks-same-table_blocks_shared_callout` table, told apart by the `_path` column.
// A `where` on one field must match only that field's rows, and two such fields must be combinable
// with `and` / `or` without reusing the same (unaliased) table in one query.
const seed = async (payload: Payload) => {
  for (const [title, above, below] of [
    ['above', 'x', null],
    ['below', null, 'x'],
    ['both', 'x', 'y'],
  ] as const) {
    await payload.create({
      collection: slug,
      data: {
        blocksAbove: above ? [{ blockType: 'sharedCallout', text: above }] : [],
        blocksBelow: below ? [{ blockType: 'sharedCallout', text: below }] : [],
        title,
      },
      overrideAccess: true,
    })
  }
}

const findTitles = async (payload: Payload, where: Where) => {
  const result = await payload.find({
    collection: slug,
    depth: 0,
    overrideAccess: true,
    sort: 'title',
    where,
  })

  expect(result.totalDocs).toBe(result.docs.length)

  return result.docs.map((doc) => doc.title)
}

test.suite('Blocks fields sharing a table', { config: './config.ts' }, () => {
  test('a where on one blocks field ignores a sibling field sharing the table', async ({
    payload,
  }) => {
    await seed(payload)

    await expect(findTitles(payload, { 'blocksBelow.text': { equals: 'x' } })).resolves.toEqual([
      'below',
    ])
  })

  test('an or across two blocks fields sharing a table does not reuse the table alias', async ({
    payload,
  }) => {
    await seed(payload)

    await expect(
      findTitles(payload, {
        or: [{ 'blocksAbove.text': { equals: 'x' } }, { 'blocksBelow.text': { equals: 'x' } }],
      }),
    ).resolves.toEqual(['above', 'below', 'both'])
  })

  test('an and across two blocks fields sharing a table resolves each field independently', async ({
    payload,
  }) => {
    await seed(payload)

    await expect(
      findTitles(payload, {
        and: [{ 'blocksAbove.text': { equals: 'x' } }, { 'blocksBelow.text': { equals: 'y' } }],
      }),
    ).resolves.toEqual(['both'])
  })

  // `getTableColumnFromPath` aliases a block table per field. The joins reached through that alias
  // — a localized field's locales join, a nested localized group's locales join, and an array's
  // hasMany `_texts` join — must each stay bound to that alias and keep hasMany rows owned by the
  // document, rather than collapsing onto a sibling field or binding to the block row. These run on
  // the drizzle adapters, which store blocks in these relational tables.
  test.options(
    'resolves a localized field on each of two blocks fields sharing a table',
    { db: 'drizzle' },
    async ({ payload }) => {
      await payload.create({
        collection: slug,
        data: {
          blocksAbove: [{ blockType: 'sharedCallout', localizedText: 'x' }],
          blocksBelow: [{ blockType: 'sharedCallout', localizedText: 'y' }],
          title: 'match',
        },
        locale: 'en',
        overrideAccess: true,
      })
      // Decoy: `blocksBelow.localizedText` is 'x', so it only matches if the two fields share one
      // locales join and the `blocksBelow` predicate reads the `blocksAbove` locale row.
      await payload.create({
        collection: slug,
        data: {
          blocksAbove: [{ blockType: 'sharedCallout', localizedText: 'x' }],
          blocksBelow: [{ blockType: 'sharedCallout', localizedText: 'x' }],
          title: 'decoy',
        },
        locale: 'en',
        overrideAccess: true,
      })

      await expect(
        findTitles(payload, {
          and: [
            { 'blocksAbove.localizedText': { equals: 'x' } },
            { 'blocksBelow.localizedText': { equals: 'y' } },
          ],
        }),
      ).resolves.toEqual(['match'])
    },
  )

  test.options(
    'resolves a localized group field nested in a blocks field',
    { db: 'drizzle' },
    async ({ payload }) => {
      await payload.create({
        collection: slug,
        data: {
          nested: [{ blockType: 'nestedCallout', details: { label: 'hello' } }],
          title: 'match',
        },
        locale: 'en',
        overrideAccess: true,
      })
      await payload.create({
        collection: slug,
        data: {
          nested: [{ blockType: 'nestedCallout', details: { label: 'other' } }],
          title: 'other',
        },
        locale: 'en',
        overrideAccess: true,
      })

      await expect(
        findTitles(payload, { 'nested.details.label': { equals: 'hello' } }),
      ).resolves.toEqual(['match'])
    },
  )

  test.options(
    'resolves a hasMany field inside an array nested in a blocks field',
    { db: 'drizzle' },
    async ({ payload }) => {
      await payload.create({
        collection: slug,
        data: {
          nested: [{ blockType: 'nestedCallout', items: [{ tags: ['red', 'blue'] }] }],
          title: 'match',
        },
        overrideAccess: true,
      })
      await payload.create({
        collection: slug,
        data: {
          nested: [{ blockType: 'nestedCallout', items: [{ tags: ['green'] }] }],
          title: 'other',
        },
        overrideAccess: true,
      })

      await expect(
        findTitles(payload, { 'nested.items.tags': { equals: 'red' } }),
      ).resolves.toEqual(['match'])
    },
  )

  test('resolves an array inside each of two blocks fields sharing a table', async ({
    payload,
  }) => {
    for (const [title, above, below] of [
      ['match', 'x', 'y'],
      ['decoy', 'x', 'x'],
    ]) {
      await payload.create({
        collection: slug,
        data: {
          blocksAbove: [{ blockType: 'sharedCallout', items: [{ title: above }] }],
          blocksBelow: [{ blockType: 'sharedCallout', items: [{ title: below }] }],
          title,
        },
        overrideAccess: true,
      })
    }

    await expect(
      findTitles(payload, {
        and: [
          { 'blocksAbove.items.title': { equals: 'x' } },
          { 'blocksBelow.items.title': { equals: 'y' } },
        ],
      }),
    ).resolves.toEqual(['match'])
  })

  test('resolves a hasMany select inside each of two blocks fields sharing a table', async ({
    payload,
  }) => {
    for (const [title, above, below] of [
      ['match', 'red', 'blue'],
      ['decoy', 'red', 'red'],
    ] as const) {
      await payload.create({
        collection: slug,
        data: {
          blocksAbove: [{ blockType: 'sharedCallout', colors: [above] }],
          blocksBelow: [{ blockType: 'sharedCallout', colors: [below] }],
          title,
        },
        overrideAccess: true,
      })
    }

    await expect(
      findTitles(payload, {
        and: [
          { 'blocksAbove.colors': { equals: 'red' } },
          { 'blocksBelow.colors': { equals: 'blue' } },
        ],
      }),
    ).resolves.toEqual(['match'])
  })

  // A document whose field has no blocks has no row to compare, so a null query must still match
  // it, even when a sibling field sharing the table has rows.
  test('a null query matches a blocks field with no blocks', async ({ payload }) => {
    await payload.create({
      collection: slug,
      data: { blocksBelow: [{ blockType: 'sharedCallout', text: 'x' }], title: 'empty' },
      overrideAccess: true,
    })
    await payload.create({
      collection: slug,
      data: { blocksAbove: [{ blockType: 'sharedCallout', text: 'a' }], title: 'filled' },
      overrideAccess: true,
    })

    await expect(findTitles(payload, { 'blocksAbove.text': { equals: null } })).resolves.toEqual([
      'empty',
    ])
    await expect(findTitles(payload, { 'blocksAbove.text': { exists: false } })).resolves.toEqual([
      'empty',
    ])
  })

  test('keeps the field scope of a blocks field reached through a relationship in a block', async ({
    payload,
  }) => {
    const belowOnly = await payload.create({
      collection: slug,
      data: { blocksBelow: [{ blockType: 'sharedCallout', text: 'x' }], title: 'below-only' },
      overrideAccess: true,
    })
    const aboveOnly = await payload.create({
      collection: slug,
      data: { blocksAbove: [{ blockType: 'sharedCallout', text: 'x' }], title: 'above-only' },
      overrideAccess: true,
    })

    for (const [title, target] of [
      ['decoy', belowOnly.id],
      ['match', aboveOnly.id],
    ]) {
      await payload.create({
        collection: slug,
        data: { nested: [{ blockType: 'nestedCallout', target }], title },
        overrideAccess: true,
      })
    }

    await expect(
      findTitles(payload, { 'nested.target.blocksAbove.text': { equals: 'x' } }),
    ).resolves.toEqual(['match'])
  })

  test.options(
    'resolves localized and hasMany fields of a relationship in each of two blocks fields',
    { db: 'drizzle' },
    async ({ payload }) => {
      const red = await payload.create({
        collection: slug,
        data: { label: 'x', tags: ['red'], title: 'red' },
        locale: 'en',
        overrideAccess: true,
      })
      const blue = await payload.create({
        collection: slug,
        data: { label: 'y', tags: ['blue'], title: 'blue' },
        locale: 'en',
        overrideAccess: true,
      })

      for (const [title, below] of [
        ['match', blue.id],
        ['decoy', red.id],
      ]) {
        await payload.create({
          collection: slug,
          data: {
            blocksAbove: [{ blockType: 'sharedCallout', target: red.id }],
            blocksBelow: [{ blockType: 'sharedCallout', target: below }],
            title,
          },
          overrideAccess: true,
        })
      }

      await expect(
        findTitles(payload, {
          and: [
            { 'blocksAbove.target.label': { equals: 'x' } },
            { 'blocksBelow.target.label': { equals: 'y' } },
          ],
        }),
      ).resolves.toEqual(['match'])
      await expect(
        findTitles(payload, {
          and: [
            { 'blocksAbove.target.tags': { equals: 'red' } },
            { 'blocksBelow.target.tags': { equals: 'blue' } },
          ],
        }),
      ).resolves.toEqual(['match'])
    },
  )

  test('resolves relationship and join fields of a relationship in each of two blocks fields', async ({
    payload,
  }) => {
    const p = await payload.create({ collection: slug, data: { title: 'p' }, overrideAccess: true })
    const q = await payload.create({ collection: slug, data: { title: 'q' }, overrideAccess: true })
    const red = await payload.create({
      collection: slug,
      data: { friends: [p.id], title: 'red' },
      overrideAccess: true,
    })
    const blue = await payload.create({
      collection: slug,
      data: { friends: [q.id], title: 'blue' },
      overrideAccess: true,
    })
    // `friendOf` and `partnerOf` join back to `red` and `blue` from these.
    for (const [title, target] of [
      ['r1', red.id],
      ['r2', blue.id],
    ] as const) {
      await payload.create({
        collection: slug,
        data: { friends: [target], partner: target, title },
        overrideAccess: true,
      })
    }

    for (const [title, below] of [
      ['match', blue.id],
      ['decoy', red.id],
    ]) {
      await payload.create({
        collection: slug,
        data: {
          blocksAbove: [{ blockType: 'sharedCallout', target: red.id }],
          blocksBelow: [{ blockType: 'sharedCallout', target: below }],
          title,
        },
        overrideAccess: true,
      })
    }

    for (const [path, above, below] of [
      ['friends', p.id, q.id],
      ['friendOf.title', 'r1', 'r2'],
      ['partnerOf.title', 'r1', 'r2'],
    ]) {
      await expect(
        findTitles(payload, {
          and: [
            { [`blocksAbove.target.${path}`]: { equals: above } },
            { [`blocksBelow.target.${path}`]: { equals: below } },
          ],
        }),
      ).resolves.toEqual(['match'])
    }
  })

  test.options(
    'resolves each locale of a localized blocks field in one query',
    { db: 'drizzle' },
    async ({ payload }) => {
      for (const [title, es] of [
        ['match', 'y'],
        ['decoy', 'x'],
      ]) {
        const doc = await payload.create({
          collection: slug,
          data: { localizedBlocks: [{ blockType: 'localizedCallout', text: 'x' }], title },
          locale: 'en',
          overrideAccess: true,
        })
        await payload.update({
          id: doc.id,
          collection: slug,
          data: { localizedBlocks: [{ blockType: 'localizedCallout', text: es }] },
          locale: 'es',
          overrideAccess: true,
        })
      }

      await expect(
        findTitles(payload, {
          and: [
            { 'localizedBlocks.en.text': { equals: 'x' } },
            { 'localizedBlocks.es.text': { equals: 'y' } },
          ],
        }),
      ).resolves.toEqual(['match'])
    },
  )

  // Each block row is a separate join row, so the page must hold one entry per document.
  test('paginates by document when filtering and sorting on a blocks field', async ({
    payload,
  }) => {
    for (const [title, texts] of [
      ['a', ['x', 'a', 'b']],
      ['c', ['x', 'c']],
      ['z', ['z']],
    ] as const) {
      await payload.create({
        collection: slug,
        data: {
          blocksAbove: texts.map((text) => ({ blockType: 'sharedCallout' as const, text })),
          title,
        },
        overrideAccess: true,
      })
    }

    const result = await payload.find({
      collection: slug,
      depth: 0,
      limit: 2,
      overrideAccess: true,
      sort: 'blocksAbove.text',
      where: { 'blocksAbove.text': { equals: 'x' } },
    })

    // both sort on the filtered `x` row, so their order is a tie
    expect(result.docs.map((doc) => doc.title).sort()).toEqual(['a', 'c'])
  })
})
