import type { MongooseAdapter, MongooseOperatorHandler } from '@payloadcms/db-mongodb'
import type { Payload, SanitizedConfig, Where } from 'payload'

import { mongooseAccentInsensitive, mongooseAdapter } from '@payloadcms/db-mongodb'
import { BasePayload, buildConfig } from 'payload'
import { mergeListSearchAndWhere } from 'payload/shared'
import { expect } from 'vitest'

import { test } from '../__helpers/int/vitest.js'
import { getMongoUrl } from '../dbAdapters.js'

const url = getMongoUrl()

const getAccentCollections = () => [
  {
    slug: 'accent-users' as const,
    auth: true,
    fields: [],
    versions: false,
  },
  {
    slug: 'accent-items' as const,
    admin: { useAsTitle: 'title' },
    fields: [
      { name: 'title', type: 'text' as const },
      { name: 'summary', type: 'textarea' as const },
      { name: 'snippet', type: 'code' as const },
      { name: 'localizedTitle', type: 'text' as const, localized: true },
      {
        name: 'group',
        type: 'group' as const,
        fields: [{ name: 'note', type: 'text' as const }],
      },
      {
        name: 'tags',
        type: 'array' as const,
        fields: [{ name: 'value', type: 'text' as const }],
      },
      {
        name: 'sections',
        type: 'blocks' as const,
        blocks: [{ slug: 'textBlock', fields: [{ name: 'value', type: 'text' as const }] }],
      },
      { name: 'tagsText', type: 'text' as const, hasMany: true },
      { name: 'meta', type: 'json' as const },
    ],
    versions: false,
  },
]

const initPayload = async (config: Promise<SanitizedConfig>): Promise<Payload> =>
  new BasePayload().init({ config: await config })

const buildAccentConfig = (operatorHandlers?: MongooseOperatorHandler[]) =>
  buildConfig({
    db: mongooseAdapter({
      // Like the suite's own adapter: creates collections and indexes before the first write.
      ensureIndexes: true,
      url,
      ...(operatorHandlers ? { query: { operatorHandlers } } : {}),
    }),
    collections: getAccentCollections(),
    localization: { defaultLocale: 'en', locales: ['en', 'es'] },
    secret: 'secret',
  })

const findIDs = async (payload: Payload, { locale, where }: { locale?: string; where: Where }) =>
  (
    await payload.find({
      collection: 'accent-items',
      locale,
      overrideAccess: true,
      pagination: false,
      where,
    })
  ).docs.map(({ id }) => id)

test.suite('mongodb operator handlers', { db: (adapter) => adapter.startsWith('mongodb') }, () => {
  const activePayloads: Payload[] = []

  test.afterEach(async () => {
    while (activePayloads.length) {
      await activePayloads.pop()?.destroy()
    }
  })

  test('rejects a handler targeting an operator the adapter does not build as a regex', () => {
    expect(() =>
      mongooseAdapter({
        url,
        query: {
          operatorHandlers: [
            {
              name: 'fake-equals',
              // @ts-expect-error - testing an unsupported operator
              operators: ['equals'],
              transformRegex: ({ pattern }) => pattern,
            },
          ],
        },
      }),
    ).toThrow(/fake-equals.*"equals"/)
  })

  test('defaults operatorHandlers to an empty array when no query option is supplied', async () => {
    const payload = await initPayload(buildAccentConfig())
    activePayloads.push(payload)

    expect((payload.db as MongooseAdapter).query).toEqual({ operatorHandlers: [] })
  })

  test('keeps MongoDB accent-sensitive by default, without any handler configured', async () => {
    const payload = await initPayload(buildAccentConfig())
    activePayloads.push(payload)

    await payload.create({
      collection: 'accent-items',
      overrideAccess: true,
      data: { title: 'Ácido' },
    })

    expect(await findIDs(payload, { where: { title: { contains: 'acido' } } })).toHaveLength(0)
  })

  test('passes the escaped pattern through matching handlers in configuration order', async () => {
    const calls: string[] = []
    const payload = await initPayload(
      buildAccentConfig([
        {
          name: 'first',
          operators: ['like'],
          transformRegex: ({ field, operator, path, pattern, value }) => {
            calls.push(`first:${operator}:${field.name}:${path}:${value}:${pattern}`)
            return pattern
          },
        },
        {
          name: 'skipped-by-field-type',
          fieldTypes: ['textarea'],
          operators: ['like'],
          transformRegex: () => 'never-used',
        },
        {
          name: 'second',
          operators: ['like'],
          transformRegex: ({ pattern }) => {
            calls.push(`second:${pattern}`)
            return `^${pattern}`
          },
        },
      ]),
    )
    activePayloads.push(payload)

    const prefix = await payload.create({
      collection: 'accent-items',
      overrideAccess: true,
      data: { title: 'a.b c' },
    })
    await payload.create({
      collection: 'accent-items',
      overrideAccess: true,
      data: { title: 'x a.b' },
    })
    await payload.create({
      collection: 'accent-items',
      overrideAccess: true,
      data: { title: 'axb' },
    })

    expect(await findIDs(payload, { where: { title: { like: 'a.b' } } })).toEqual([prefix.id])
    // A paginated find may build the same query more than once.
    expect([...new Set(calls)]).toEqual(['first:like:title:title:a.b:a\\.b', 'second:a\\.b'])
  })

  test('runs a handler without fieldTypes on JSON fields, and the preset only on text fields', async () => {
    const fieldTypes: string[] = []
    const payload = await initPayload(
      buildAccentConfig([
        {
          name: 'record-field-type',
          operators: ['like'],
          transformRegex: ({ field, pattern }) => {
            fieldTypes.push(field.type)
            return pattern
          },
        },
        mongooseAccentInsensitive(),
      ]),
    )
    activePayloads.push(payload)

    const doc = await payload.create({
      collection: 'accent-items',
      overrideAccess: true,
      data: { meta: { label: 'Café' } },
    })

    expect(await findIDs(payload, { where: { 'meta.label': { like: 'Café' } } })).toEqual([doc.id])
    expect(await findIDs(payload, { where: { 'meta.label': { like: 'cafe' } } })).toHaveLength(0)
    expect(new Set(fieldTypes)).toEqual(new Set(['json']))
  })

  test('rejects a handler that changes the pattern before the preset', async () => {
    const payload = await initPayload(
      buildAccentConfig([
        {
          name: 'prefix',
          operators: ['like'],
          transformRegex: ({ pattern }) => `^${pattern}`,
        },
        mongooseAccentInsensitive(),
      ]),
    )
    activePayloads.push(payload)

    await expect(findIDs(payload, { where: { title: { like: 'cafe' } } })).rejects.toThrow(
      'must be listed before handlers that change the pattern',
    )
  })

  test('lets a handler after the preset add syntax around each letter', async () => {
    const payload = await initPayload(
      buildAccentConfig([
        mongooseAccentInsensitive(),
        {
          name: 'whole-value-repeating-last-letter',
          operators: ['like'],
          transformRegex: ({ pattern }) => `\\A${pattern}+\\z`,
        },
      ]),
    )
    activePayloads.push(payload)

    const ids: Record<string, number | string> = {}
    for (const title of ['Café', 'Caféé', 'Cafés', 'Um café']) {
      ids[title] = (
        await payload.create({ collection: 'accent-items', overrideAccess: true, data: { title } })
      ).id
    }

    expect((await findIDs(payload, { where: { title: { like: 'cafe' } } })).sort()).toEqual(
      [ids['Café'], ids['Caféé']].sort(),
    )
  })

  test.describe('with mongooseAccentInsensitive() configured', () => {
    let payload: Payload
    let seeded: Record<string, number | string>
    let richDoc: { id: number | string }

    test.beforeAll(async () => {
      payload = await initPayload(buildAccentConfig([mongooseAccentInsensitive()]))

      seeded = {}
      for (const title of ['Ácido', 'Äpfel', 'Café', 'Niño', 'Sílvia', 'Apple', 'Silvio']) {
        seeded[title] = (
          await payload.create({
            collection: 'accent-items',
            overrideAccess: true,
            data: { title },
          })
        ).id
      }

      // Letters with diacritics the variant table does not list, stored composed and decomposed.
      for (const title of ['Šárka', 'Việt']) {
        for (const [form, stored] of [
          ['NFC', title],
          ['NFD', title.normalize('NFD')],
        ]) {
          seeded[`${title}:${form}`] = (
            await payload.create({
              collection: 'accent-items',
              overrideAccess: true,
              data: { title: stored },
            })
          ).id
        }
      }

      // Same text stored decomposed (NFD): base letter followed by a combining accent.
      seeded['NFD'] = (
        await payload.create({
          collection: 'accent-items',
          overrideAccess: true,
          data: { title: 'Graduac\u0327a\u0303o' },
        })
      ).id

      richDoc = await payload.create({
        collection: 'accent-items',
        overrideAccess: true,
        data: {
          title: 'Ácido Apple',
          summary: 'Pós-graduação em São Paulo',
          snippet: 'const café = 1',
          group: { note: 'Ácido nota' },
          sections: [{ blockType: 'textBlock', value: 'Ácido block text' }],
          tags: [{ value: 'Ácido tag' }],
          tagsText: ['Ácido hasMany tag', 'Extensão'],
        },
      })

      await payload.update({
        collection: 'accent-items',
        overrideAccess: true,
        id: richDoc.id,
        data: { localizedTitle: 'Ácido' },
        locale: 'es',
      })
    })

    test.afterAll(async () => {
      await payload.destroy()
    })

    test('makes contains match accent-insensitively', async () => {
      expect(await findIDs(payload, { where: { title: { contains: 'acido' } } })).toEqual(
        expect.arrayContaining([seeded['Ácido'], richDoc.id]),
      )
    })

    test('makes like match accent-insensitively', async () => {
      expect(await findIDs(payload, { where: { title: { like: 'nino' } } })).toEqual([
        seeded['Niño'],
      ])
    })

    test('matches an accented search against unaccented and accented values alike', async () => {
      expect(await findIDs(payload, { where: { title: { like: 'cáfe' } } })).toEqual([
        seeded['Café'],
      ])
    })

    test('makes not_like exclude the accented match while including the others', async () => {
      const ids = await findIDs(payload, { where: { title: { not_like: 'nino' } } })

      expect(ids).not.toContain(seeded['Niño'])
      expect(ids).toEqual(expect.arrayContaining([seeded['Ácido'], seeded['Äpfel']]))
    })

    test('remains case-insensitive together with accent normalization', async () => {
      expect(await findIDs(payload, { where: { title: { contains: 'ACIDO' } } })).toEqual(
        expect.arrayContaining([seeded['Ácido']]),
      )
    })

    test('does not match different letters', async () => {
      expect(await findIDs(payload, { where: { title: { like: 'silvia' } } })).toEqual([
        seeded['Sílvia'],
      ])
    })

    test('matches text stored decomposed (NFD)', async () => {
      expect(await findIDs(payload, { where: { title: { contains: 'graduacao' } } })).toEqual([
        seeded['NFD'],
      ])
    })

    test('keeps matching accented letters outside the variant table, composed or decomposed', async () => {
      for (const title of ['Šárka', 'Việt']) {
        for (const search of [title, title.normalize('NFD')]) {
          expect(await findIDs(payload, { where: { title: { contains: search } } })).toEqual(
            expect.arrayContaining([seeded[`${title}:NFC`], seeded[`${title}:NFD`]]),
          )
        }
      }

      expect(await findIDs(payload, { where: { title: { like: 'sarka' } } })).toEqual(
        expect.arrayContaining([seeded['Šárka:NFC'], seeded['Šárka:NFD']]),
      )
    })

    test('matches a partly composed letter typed or stored in any equivalent form', async () => {
      // `ẹ` + U+0302 + U+0301 is canonically `ệ` + U+0301, `ế` + U+0323, and the NFD sequence.
      const forms = ['ẹ\u0302\u0301', 'ệ\u0301', 'ế\u0323', 'e\u0323\u0302\u0301']
      const stored: (number | string)[] = []

      for (const form of forms) {
        stored.push(
          (
            await payload.create({
              collection: 'accent-items',
              overrideAccess: true,
              data: { title: `Vi${form}tnam` },
            })
          ).id,
        )
      }

      for (const form of forms) {
        expect(await findIDs(payload, { where: { title: { contains: `Vi${form}tnam` } } })).toEqual(
          expect.arrayContaining(stored),
        )
      }
    })

    test('transforms every word of a multi-word like query', async () => {
      expect(await findIDs(payload, { where: { title: { like: 'acido apple' } } })).toEqual([
        richDoc.id,
      ])
    })

    test('keeps regular expression metacharacters literal', async () => {
      expect(await findIDs(payload, { where: { title: { like: '.*' } } })).toHaveLength(0)
      expect(await findIDs(payload, { where: { title: { contains: 'C(a' } } })).toHaveLength(0)
    })

    test('keeps queries valid for long values, whether transformed or not', async () => {
      // 80 letters fit the 16 KiB limit with the largest groups; 4096 fall back to the default.
      for (const value of ['o'.repeat(80), 'Ö'.repeat(80), 'o'.repeat(4096)]) {
        await expect(findIDs(payload, { where: { title: { contains: value } } })).resolves.toEqual(
          [],
        )
      }
    })

    test('matches stacked diacritics and singleton equivalents on MongoDB', async () => {
      const titles = ['Vie\u0323\u0323\u0323\u0323\u0302t'.normalize('NFC'), 'Lab \u8c48']
      const ids: (number | string)[] = []

      for (const title of titles) {
        ids.push(
          (
            await payload.create({
              collection: 'accent-items',
              overrideAccess: true,
              data: { title },
            })
          ).id,
        )
      }

      expect(
        await findIDs(payload, {
          where: { title: { contains: 'Vie\u0323\u0323\u0323\u0323\u0302t' } },
        }),
      ).toContain(ids[0])
      expect(await findIDs(payload, { where: { title: { contains: 'lab \uf900' } } })).toEqual([
        ids[1],
      ])
    })

    test('keeps ignored marks case-sensitive and matches bare letters stored with marks', async () => {
      // Under the `i` option, U+0345 folds to Greek iota; `q` has no precomposed variants.
      const [plain, iota, markedQ] = await Promise.all(
        ['Zab', 'Za\u03b9b', 'Zq\u0301x'].map((title) =>
          payload.create({ collection: 'accent-items', overrideAccess: true, data: { title } }),
        ),
      )

      expect(await findIDs(payload, { where: { title: { contains: 'zab' } } })).toEqual([plain!.id])
      expect(await findIDs(payload, { where: { title: { like: 'za\u03b9b' } } })).toEqual([
        iota!.id,
      ])
      expect(await findIDs(payload, { where: { title: { contains: 'zqx' } } })).toEqual([
        markedQ!.id,
      ])
    })

    test('leaves equals exact', async () => {
      expect(await findIDs(payload, { where: { title: { equals: 'Acido' } } })).toHaveLength(0)
    })

    test('matches textarea content', async () => {
      expect(await findIDs(payload, { where: { summary: { like: 'pos-graduacao sao' } } })).toEqual(
        [richDoc.id],
      )
    })

    test('leaves field types outside fieldTypes unchanged', async () => {
      expect(await findIDs(payload, { where: { snippet: { contains: 'cafe' } } })).toHaveLength(0)
    })

    test('matches localized text content for the requested locale', async () => {
      expect(
        await findIDs(payload, { locale: 'es', where: { localizedTitle: { contains: 'acido' } } }),
      ).toEqual([richDoc.id])
    })

    test('matches nested group text content', async () => {
      expect(await findIDs(payload, { where: { 'group.note': { contains: 'acido' } } })).toEqual([
        richDoc.id,
      ])
    })

    test('matches array sub-field text content', async () => {
      expect(await findIDs(payload, { where: { 'tags.value': { like: 'acido' } } })).toEqual([
        richDoc.id,
      ])
    })

    test('matches blocks sub-field text content', async () => {
      expect(
        await findIDs(payload, { where: { 'sections.value': { contains: 'acido' } } }),
      ).toEqual([richDoc.id])
    })

    test('matches a hasMany text field value accent-insensitively', async () => {
      expect(await findIDs(payload, { where: { tagsText: { contains: 'extensao' } } })).toEqual([
        richDoc.id,
      ])
      expect(
        await findIDs(payload, { where: { tagsText: { contains: ['nothing', 'acido'] } } }),
      ).toEqual([richDoc.id])
    })

    test('applies to the admin list search', async () => {
      const where = mergeListSearchAndWhere({
        collectionConfig: payload.collections['accent-items'].config,
        search: 'cafe',
      })

      expect(await findIDs(payload, { where })).toEqual([seeded['Café']])
    })
  })
})
