import type { Payload } from 'payload'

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

const findTitles = async (payload: Payload, where: Record<string, unknown>) => {
  const result = await payload.find({ collection: slug, depth: 0, overrideAccess: true, sort: 'title', where })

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
})
