import { expect } from 'vitest'

import { test } from '../__helpers/int/vitest.js'

test.suite('Select array rows', { config: './config.ts' }, () => {
  test.options(
    'should read side-table fields when selecting whole array rows',
    { db: 'drizzle' },
    async ({ payload }) => {
      const relation = await payload.create({
        collection: 'rels',
        data: { text: 'Related' },
        overrideAccess: true,
      })
      const row = {
        label: 'Home',
        link: { relationTo: 'rels' as const, value: relation.id },
        links: [relation.id],
        tags: ['navigation', 'primary'],
        weights: [1, 2],
      }
      const created = await payload.create({
        collection: 'select-array-rows',
        data: { rows: [row], title: 'Menu' },
        depth: 0,
        overrideAccess: true,
      })

      const common = {
        id: created.id,
        collection: 'select-array-rows',
        depth: 0,
        overrideAccess: true,
      } as const
      const full = await payload.findByID(common)
      expect(full.rows).toMatchObject([row])

      const included = await payload.findByID({ ...common, select: { rows: true } })
      const excluded = await payload.findByID({ ...common, select: { title: false } })
      expect([included.rows, excluded.rows]).toStrictEqual([full.rows, full.rows])
      expect(included).not.toHaveProperty('title')
      expect(excluded).not.toHaveProperty('title')
    },
  )
})
