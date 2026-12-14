import type { PayloadRequest, SanitizedCollectionConfig } from 'payload'

import { parse } from 'csv-parse/sync'
import { describe, expect, it, vi } from 'vitest'

import { createExport } from './createExport.js'

const formulaPrefixedValues = [
  '=Quarterly total',
  '+Projected increase',
  '-Adjustment',
  '@Owner',
  '\tIndented value',
  '\rCarriage return value',
  '\nLine feed value',
  ' =Indented total',
  '＝Localized total',
  '＋Localized increase',
  '－Localized adjustment',
  '＠Localized owner',
]
const values = [...formulaPrefixedValues, "'=Quarterly total", 'Quarterly summary', -42]
const expectedValues = [
  ...formulaPrefixedValues.map((value) => `'${value}`),
  "'=Quarterly total",
  'Quarterly summary',
  '-42',
]

type CreateRequestArgs = {
  fieldName?: string
  fieldValues?: unknown[]
}

const createRequest = ({
  fieldName = 'title',
  fieldValues = values,
}: CreateRequestArgs = {}): PayloadRequest => {
  const flattenedFields = [{ name: fieldName, type: 'text' }]
  const collectionConfig = {
    flattenedFields,
    fields: flattenedFields,
    slug: 'posts',
  } as unknown as SanitizedCollectionConfig

  return {
    payload: {
      config: {
        collections: [collectionConfig],
      },
      count: vi.fn().mockResolvedValue({ totalDocs: fieldValues.length }),
      find: vi.fn().mockResolvedValue({
        docs: fieldValues.map((value) => ({ [fieldName]: value })),
        hasNextPage: false,
      }),
      logger: {
        debug: vi.fn(),
        error: vi.fn(),
      },
    },
    t: vi.fn(),
    user: {
      collection: 'users',
      id: 'user-id',
    },
  } as unknown as PayloadRequest
}

const parseTitles = (csv: Buffer | string): string[] => {
  const records = parse(csv, {
    bom: true,
    columns: true,
  }) as Array<{ title: string }>

  return records.map(({ title }) => title)
}

const parseColumnNames = (csv: Buffer | string): string[] => {
  const records = parse(csv, {
    bom: true,
    columns: true,
  }) as Array<Record<string, string>>

  return Object.keys(records[0]!)
}

const flattenedFields = [
  { name: 'id', type: 'text' },
  { name: 'title', type: 'text' },
  {
    name: 'array',
    type: 'array',
    fields: [
      { name: 'field1', type: 'text' },
      { name: 'field2', type: 'text' },
    ],
  },
]

const shortDoc = ({ id, title }: { id: string; title: string }) => ({
  id,
  title,
  array: [{ id: `${id}-0`, field1: 'only', field2: 'one' }],
})

const longDoc = {
  id: '3',
  title: 'long',
  array: [
    { id: '3-0', field1: 'a', field2: '1' },
    { id: '3-1', field1: 'b', field2: '2' },
    { id: '3-2', field1: 'c', field2: '3' },
  ],
}

const pages = [
  {
    docs: [shortDoc({ id: '1', title: 'short-1' }), shortDoc({ id: '2', title: 'short-2' })],
    hasNextPage: true,
  },
  { docs: [longDoc], hasNextPage: false },
]

function createReq({
  before,
  flattenedFields: fields = flattenedFields,
  pages: pageResults = pages,
}: {
  before?: (args: { data: Record<string, unknown>[] }) => Record<string, unknown>[]
  flattenedFields?: typeof flattenedFields
  pages?: Array<{ docs: Record<string, unknown>[]; hasNextPage: boolean }>
} = {}) {
  const find = vi.fn(async ({ page }: { page?: number }) => {
    return pageResults[(page ?? 1) - 1] ?? { docs: [], hasNextPage: false }
  })

  const totalDocs = pageResults.reduce((sum, page) => sum + page.docs.length, 0)

  const collectionConfig = {
    slug: 'pages',
    flattenedFields: fields,
    ...(before
      ? {
          custom: {
            'plugin-import-export': {
              exportHooks: { before },
            },
          },
        }
      : {}),
  } as unknown as SanitizedCollectionConfig

  const req = {
    payload: {
      collections: {
        pages: { config: collectionConfig },
      },
      config: {
        collections: [collectionConfig],
      },
      count: vi.fn(async () => ({ totalDocs })),
      find,
      logger: {
        debug: vi.fn(),
        error: vi.fn(),
        info: vi.fn(),
      },
    },
    user: { id: 'user-1', collection: 'users' },
  } as unknown as PayloadRequest

  return { find, req }
}

describe('createExport', () => {
  it('should preserve formula-prefixed values as text in streamed CSV files', async () => {
    const req = createRequest()

    const response = await createExport({
      collectionSlug: 'posts',
      download: true,
      exportCollection: 'exports',
      fields: ['title'],
      format: 'csv',
      id: 'export-id',
      name: 'quarterly-report',
      req,
      userCollection: '',
      userID: '',
    })

    expect(parseTitles(await response.text())).toEqual(expectedValues)
  })

  it('should preserve formula-prefixed values as text in saved CSV files', async () => {
    const req = createRequest()

    await createExport({
      collectionSlug: 'posts',
      exportCollection: 'exports',
      fields: ['title'],
      format: 'csv',
      id: '',
      name: 'quarterly-report',
      req,
      userCollection: '',
      userID: '',
    })

    expect(req.file).toBeDefined()
    expect(parseTitles(req.file!.data)).toEqual(expectedValues)
  })

  it('should preserve formula-prefixed column names as text in CSV files', async () => {
    const req = createRequest({ fieldName: '-legacy', fieldValues: ['Quarterly summary'] })

    const response = await createExport({
      collectionSlug: 'posts',
      download: true,
      exportCollection: 'exports',
      fields: ['-legacy'],
      format: 'csv',
      id: 'export-id',
      name: 'quarterly-report',
      req,
      userCollection: '',
      userID: '',
    })

    expect(parseColumnNames(await response.text())).toEqual(["'-legacy"])
  })
})

describe('createExport streamed CSV columns', () => {
  it('should include array columns from a later batch in a streamed CSV download', async () => {
    const { find, req } = createReq()

    const response = await createExport({
      id: 'export-1',
      name: 'pages',
      batchSize: 2,
      collectionSlug: 'pages',
      download: true,
      exportCollection: 'exports',
      exportDoc: { name: 'pages' },
      fields: ['id', 'title', 'array'],
      format: 'csv',
      req,
    })

    // The header is chosen before any byte is streamed, so every page is read once up front.
    expect(find).toHaveBeenCalledTimes(2)
    expect(find).toHaveBeenCalledWith(expect.objectContaining({ page: 2 }))

    const csv = await response.text()
    const rows = parse(csv, { bom: true, columns: true }) as Record<string, string>[]

    expect(rows).toHaveLength(3)
    expect(Object.keys(rows[0] ?? {})).toEqual(
      expect.arrayContaining(['array_1_field1', 'array_2_field1', 'array_2_field2']),
    )

    const longRow = rows.find((row) => row.title === 'long')
    expect(longRow?.array_0_field1).toBe('a')
    expect(longRow?.array_1_field1).toBe('b')
    expect(longRow?.array_1_field2).toBe('2')
    expect(longRow?.array_2_field1).toBe('c')
    expect(longRow?.array_2_field2).toBe('3')

    const shortRow = rows.find((row) => row.title === 'short-1')
    expect(shortRow?.array_0_field1).toBe('only')
    expect(shortRow?.array_2_field1).toBe('')
  })

  it('should keep later-batch array columns when a before hook mutates rows in place', async () => {
    const before = vi.fn((args: { data: Record<string, unknown>[] }) => {
      for (const row of args.data) {
        delete row.array_0_field2
      }
      return args.data
    })
    const { find, req } = createReq({ before })

    const response = await createExport({
      id: 'export-1',
      name: 'pages',
      batchSize: 2,
      collectionSlug: 'pages',
      download: true,
      exportCollection: 'exports',
      exportDoc: { name: 'pages' },
      fields: ['id', 'title', 'array'],
      format: 'csv',
      req,
    })

    const csv = await response.text()
    const rows = parse(csv, { bom: true, columns: true }) as Record<string, string>[]
    const header = Object.keys(rows[0] ?? {})

    expect(before).toHaveBeenCalledTimes(2)
    expect(find.mock.calls.length).toBeGreaterThanOrEqual(2)
    expect(header).not.toContain('array_0_field2')
    expect(header).toContain('array_2_field1')
    expect(rows.find((row) => row.title === 'long')?.array_2_field1).toBe('c')
  })

  it('should keep later-batch array columns when a before hook removes a first-batch column', async () => {
    const before = vi.fn((args: { data: Record<string, unknown>[] }) =>
      args.data.map((row) => {
        const { array_0_field2: _removed, ...rest } = row
        return rest
      }),
    )
    const { find, req } = createReq({ before })

    const response = await createExport({
      id: 'export-1',
      name: 'pages',
      batchSize: 2,
      collectionSlug: 'pages',
      download: true,
      exportCollection: 'exports',
      exportDoc: { name: 'pages' },
      fields: ['id', 'title', 'array'],
      format: 'csv',
      req,
    })

    const csv = await response.text()
    const rows = parse(csv, { bom: true, columns: true }) as Record<string, string>[]
    const header = Object.keys(rows[0] ?? {})

    // The hook runs once per streamed batch, not again during the column scan.
    expect(before).toHaveBeenCalledTimes(2)
    expect(find.mock.calls.length).toBeGreaterThanOrEqual(2)
    expect(header).not.toContain('array_0_field2')
    expect(header).toContain('array_2_field1')
    expect(rows.find((row) => row.title === 'long')?.array_2_field1).toBe('c')
  })

  it('should leave JSON downloads unchanged when a later document has a longer array', async () => {
    const { find, req } = createReq()

    const response = await createExport({
      id: 'export-1',
      name: 'pages',
      batchSize: 2,
      collectionSlug: 'pages',
      download: true,
      exportCollection: 'exports',
      exportDoc: { name: 'pages' },
      format: 'json',
      req,
    })

    expect(find).not.toHaveBeenCalled()

    const docs = JSON.parse(await response.text()) as {
      array: { field1: string }[]
      title: string
    }[]

    expect(find).toHaveBeenCalledTimes(2)
    expect(docs).toHaveLength(3)
    expect(docs.find((doc) => doc.title === 'long')?.array).toHaveLength(3)
    expect(docs.find((doc) => doc.title === 'long')?.array[2]?.field1).toBe('c')
  })

  it('should run field beforeExport hooks once per doc during streamed CSV export', async () => {
    let counter = 0
    const counterFields = [
      { name: 'id', type: 'text' },
      {
        name: 'title',
        type: 'text',
        custom: {
          'plugin-import-export': {
            hooks: {
              beforeExport: () => {
                counter += 1
                return String(counter)
              },
            },
          },
        },
      },
    ]
    const counterPages = [
      {
        docs: [
          { id: '1', title: 'a' },
          { id: '2', title: 'b' },
        ],
        hasNextPage: true,
      },
      {
        docs: [{ id: '3', title: 'c' }],
        hasNextPage: false,
      },
    ]

    const { req } = createReq({
      flattenedFields: counterFields as typeof flattenedFields,
      pages: counterPages,
    })

    const response = await createExport({
      id: 'export-1',
      name: 'pages',
      batchSize: 2,
      collectionSlug: 'pages',
      download: true,
      exportCollection: 'exports',
      exportDoc: { name: 'pages' },
      fields: ['id', 'title'],
      format: 'csv',
      req,
    })

    const csv = await response.text()
    const rows = parse(csv, { bom: true, columns: true }) as Record<string, string>[]

    expect(counter).toBe(3)
    expect(rows.map((row) => row.title)).toEqual(['1', '2', '3'])
  })

  it('should keep built-in json and relationship columns aligned with streamed rows', async () => {
    const fields = [
      { name: 'id', type: 'text' },
      { name: 'metadata', type: 'json' },
      { name: 'author', type: 'relationship', relationTo: 'users' },
    ]
    const pagesWithNested = [
      {
        docs: [
          { id: '1', author: { id: 'a1', name: 'A' }, metadata: { note: 'x' } },
          { id: '2', author: { id: 'a2', name: 'B' }, metadata: { note: 'y' } },
        ],
        hasNextPage: true,
      },
      {
        docs: [{ id: '3', author: { id: 'a3', name: 'C' }, metadata: { note: 'z' } }],
        hasNextPage: false,
      },
    ]

    const { req } = createReq({
      flattenedFields: fields as typeof flattenedFields,
      pages: pagesWithNested,
    })

    const response = await createExport({
      id: 'export-1',
      name: 'pages',
      batchSize: 2,
      collectionSlug: 'pages',
      download: true,
      exportCollection: 'exports',
      exportDoc: { name: 'pages' },
      fields: ['id', 'metadata', 'author'],
      format: 'csv',
      req,
    })

    const csv = await response.text()
    const rows = parse(csv, { bom: true, columns: true }) as Record<string, string>[]
    const header = Object.keys(rows[0] ?? {})

    expect(header).toContain('metadata')
    expect(header).not.toContain('metadata_note')
    expect(header).toContain('author')
    expect(header).not.toContain('author_name')

    expect(rows[0]?.metadata).toBe(JSON.stringify({ note: 'x' }))
    expect(rows[0]?.author).toBe('a1')
  })

  it('should drop discovery json columns replaced by a custom beforeExport hook', async () => {
    const fields = [
      { name: 'id', type: 'text' },
      {
        name: 'metadata',
        type: 'json',
        custom: {
          'plugin-import-export': {
            hooks: {
              beforeExport: ({ value }: { value: unknown }) => value,
            },
          },
        },
      },
    ]
    const pagesWithMetadata = [
      {
        docs: [
          { id: '1', metadata: { note: 'x' } },
          { id: '2', metadata: { note: 'y' } },
        ],
        hasNextPage: true,
      },
      {
        docs: [{ id: '3', metadata: { note: 'z' } }],
        hasNextPage: false,
      },
    ]

    const { req } = createReq({
      flattenedFields: fields as typeof flattenedFields,
      pages: pagesWithMetadata,
    })

    const response = await createExport({
      id: 'export-1',
      name: 'pages',
      batchSize: 2,
      collectionSlug: 'pages',
      download: true,
      exportCollection: 'exports',
      exportDoc: { name: 'pages' },
      fields: ['id', 'metadata'],
      format: 'csv',
      req,
    })

    const csv = await response.text()
    const rows = parse(csv, { bom: true, columns: true }) as Record<string, string>[]
    const header = Object.keys(rows[0] ?? {})

    expect(header).toContain('metadata_note')
    expect(header).not.toContain('metadata')
    expect(rows[0]?.metadata_note).toBe('x')
    expect(rows[1]?.metadata_note).toBe('y')
    expect(rows[2]?.metadata_note).toBe('z')
  })

  it('should keep later-batch array columns when the array has an identity beforeExport hook', async () => {
    const fields = [
      { name: 'id', type: 'text' },
      { name: 'title', type: 'text' },
      {
        name: 'array',
        type: 'array',
        custom: {
          'plugin-import-export': {
            hooks: {
              beforeExport: ({ value }: { value: unknown }) => value,
            },
          },
        },
        fields: [
          { name: 'field1', type: 'text' },
          { name: 'field2', type: 'text' },
        ],
      },
    ]

    const { req } = createReq({
      flattenedFields: fields as typeof flattenedFields,
      pages,
    })

    const response = await createExport({
      id: 'export-1',
      name: 'pages',
      batchSize: 2,
      collectionSlug: 'pages',
      download: true,
      exportCollection: 'exports',
      exportDoc: { name: 'pages' },
      fields: ['id', 'title', 'array'],
      format: 'csv',
      req,
    })

    const csv = await response.text()
    const rows = parse(csv, { bom: true, columns: true }) as Record<string, string>[]
    const header = Object.keys(rows[0] ?? {})

    expect(header).toContain('array_1_field1')
    expect(rows.find((row) => row.title === 'long')?.array_1_field1).toBe('b')
  })
})
