import type { Payload } from 'payload'

import { fileURLToPath } from 'node:url'
import { afterAll, afterEach, beforeAll, expect, it } from 'vitest'

import { describe } from '../__helpers/int/vitest.js'
import { initPayloadInt } from '../__helpers/shared/initPayloadInt.js'

const dirname = fileURLToPath(new URL('.', import.meta.url))

describe('Select array rows', { db: 'drizzle' }, () => {
  let payload: Payload
  const createdDocs: { collection: 'rels' | 'select-array-rows'; id: number | string }[] = []

  beforeAll(async () => {
    const initialized = await initPayloadInt(dirname)

    payload = initialized.payload
  })

  afterEach(async () => {
    for (const doc of createdDocs.splice(0)) {
      await payload.delete(doc)
    }
  })

  afterAll(async () => {
    await payload?.destroy()
  })

  async function createArrayRows() {
    const relation = await payload.create({
      collection: 'rels',
      data: { text: 'Related' },
      overrideAccess: true,
    })

    createdDocs.unshift({ id: relation.id, collection: 'rels' })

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

    createdDocs.unshift({ id: created.id, collection: 'select-array-rows' })

    const common = {
      id: created.id,
      collection: 'select-array-rows',
      depth: 0,
      overrideAccess: true,
    } as const

    return { common, row: { ...row, id: created.rows?.[0]?.id } }
  }

  it('should read side-table fields when selecting whole array rows', async () => {
    const { common, row } = await createArrayRows()
    const full = await payload.findByID(common)

    expect(full.rows).toMatchObject([row])

    const included = await payload.findByID({ ...common, select: { rows: true } })
    const excluded = await payload.findByID({ ...common, select: { title: false } })

    expect([included.rows, excluded.rows]).toStrictEqual([full.rows, full.rows])
    expect(included).not.toHaveProperty('title')
    expect(excluded).not.toHaveProperty('title')
  })

  it('should omit side-table fields when selecting only the row label', async () => {
    const { common, row } = await createArrayRows()
    const selected = await payload.findByID({ ...common, select: { rows: { label: true } } })

    expect(row.id).toBeTypeOf('string')
    expect(selected.rows).toStrictEqual([{ id: row.id, label: row.label }])
  })
})
