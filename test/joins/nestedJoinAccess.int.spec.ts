import { expect } from 'vitest'

import { test } from '../__helpers/int/vitest.js'

test.suite('Nested joins with drafts access', { config: './config.ts' }, () => {
  test('queries a join.relationship.relationship path when access restricts read to published', async ({
    payload,
  }) => {
    const venue = await payload.create({
      collection: 'nested-venues',
      data: { name: 'Venue', _status: 'published' },
      overrideAccess: true,
    })
    const venueWithDraftPerformance = await payload.create({
      collection: 'nested-venues',
      data: { name: 'Draft venue', _status: 'published' },
      overrideAccess: true,
    })
    const genre = await payload.create({
      collection: 'nested-genres',
      data: { name: 'Genre', _status: 'published' },
      overrideAccess: true,
    })
    const event = await payload.create({
      collection: 'nested-events',
      data: { title: 'Event', genres: [genre.id], _status: 'published' },
      overrideAccess: true,
    })
    await payload.create({
      collection: 'nested-performances',
      data: {
        name: 'Performance',
        event: event.id,
        venue: venue.id,
        _status: 'published',
      },
      overrideAccess: true,
    })
    await payload.create({
      collection: 'nested-performances',
      data: {
        name: 'Draft performance',
        event: event.id,
        venue: venueWithDraftPerformance.id,
        _status: 'draft',
      },
      overrideAccess: true,
    })

    const result = await payload.find({
      collection: 'nested-venues',
      depth: 0,
      overrideAccess: false,
      where: { 'performances.event.genres': { exists: true } },
    })

    expect(result.docs.map(({ id }) => id)).toEqual([venue.id])
  })
})
