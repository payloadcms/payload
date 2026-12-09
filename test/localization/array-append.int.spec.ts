import { expect } from 'vitest'

import { test } from '../__helpers/int/vitest.js'

test.suite('Localized array appends', { config: './config.ts' }, () => {
  test.options(
    'keeps localized array append positions and child values independent',
    { db: 'drizzle' },
    async ({ payload }) => {
      const collection = 'nested-field-tables'
      const row = (id: string, value: number) => ({ id, number: [value], text: [id] })
      const en = [row('first', 10)]
      const es = [row('primero', 20), row('segundo', 30)]
      const { id } = await payload.db.create({ collection, data: { array: { en, es } } })
      const read = () => payload.findByID({ collection, id, locale: 'all', overrideAccess: true })

      const second = row('second', 40)
      await payload.db.updateOne({ collection, id, data: { array: { en: { $push: second } } } })
      expect((await read()).array).toMatchObject({ en: [...en, second], es })

      const third = row('third', 50)
      const replacement = row('replacement', 60)
      await payload.db.updateOne({
        collection,
        id,
        data: {
          array: { en: { $push: third }, es: [replacement] },
        },
      })
      expect((await read()).array).toMatchObject({
        en: [...en, second, third],
        es: [replacement],
      })

      await payload.db.updateOne({
        collection,
        id,
        data: {
          array: { en: { $push: [] }, es: [] },
        },
      })
      expect((await read()).array).toMatchObject({ en: [...en, second, third] })
    },
  )
})
