import { describe, expect, it, vi } from 'vitest'

import { addFieldStatePromise } from './addFieldStatePromise.js'

vi.mock('payload', () => ({
  getBlockSelect: () => ({ blockSelect: undefined, blockSelectMode: undefined }),
  stripUnselectedFields: () => true,
  validateBlocksFilterOptions: vi.fn(),
}))

vi.mock('payload/shared', () => ({
  deepCopyObjectSimple: (value: unknown) =>
    value === undefined ? undefined : JSON.parse(JSON.stringify(value)),
  fieldAffectsData: (field: { name?: string }) => 'name' in field,
  fieldHasSubFields: (field: { fields?: unknown; tabs?: unknown }) =>
    'fields' in field || 'tabs' in field,
  fieldIsHiddenOrDisabled: () => false,
  fieldIsID: () => false,
  fieldIsLocalized: () => false,
  generateObjectIdHex: () => 'generated',
  getFieldPaths: ({
    field,
    parentPath,
    parentSchemaPath,
  }: {
    field: { name?: string }
    parentPath: string
    parentSchemaPath: string
  }) => ({
    indexPath: '',
    path: parentPath ? `${parentPath}.${field.name}` : (field.name ?? ''),
    schemaPath: parentSchemaPath ? `${parentSchemaPath}.${field.name}` : (field.name ?? ''),
  }),
  tabHasName: () => false,
}))

const textBlock = {
  slug: 'textBlock',
  fields: [{ name: 'text', type: 'text' }],
}

const blocksField = {
  admin: {},
  blocks: [textBlock],
  name: 'layout',
  type: 'blocks',
}

const createReq = () => ({
  payload: {
    blocks: { textBlock },
    config: {},
    logger: { error: vi.fn(), warn: vi.fn() },
  },
  user: null,
})

const buildState = async ({
  data,
  req,
  forceFullValue = false,
}: {
  data: Record<string, unknown>
  req: any
  forceFullValue?: boolean
}) => {
  const state: Record<string, unknown> = {}

  await addFieldStatePromise({
    addErrorPathToParent: () => {},
    blockData: undefined,
    collectionSlug: 'posts',
    data,
    field: blocksField,
    fieldIndex: 0,
    fieldSchemaMap: new Map(),
    fullData: data,
    forceFullValue,
    id: 'doc1',
    indexPath: '',
    operation: 'update',
    parentIndexPath: '',
    parentPath: '',
    parentPermissions: true,
    parentSchemaPath: 'posts',
    passesCondition: true,
    path: 'layout',
    preferences: {},
    previousFormState: {},
    renderAllFields: false,
    renderFieldFn: undefined,
    req,
    schemaPath: 'posts.layout',
    skipValidation: true,
    state,
  } as any)

  return state
}

describe('addFieldStatePromise - blocks with malformed rows', () => {
  it('should skip an undefined block row without failing the whole form state', async () => {
    const req = createReq()
    const data = {
      layout: [
        { blockType: 'textBlock', id: 'row1', text: 'hello' },
        // Empty row rehydrated from a gap in the persisted `_order` sequence.
        undefined,
        { blockType: 'textBlock', id: 'row3', text: 'world' },
      ],
    }

    const state = await buildState({ data, req })

    const rows = (state['layout'] as { rows: Array<{ id: string }> }).rows

    expect(rows).toHaveLength(2)
    expect(rows.map((row) => row.id)).toEqual(['row1', 'row3'])
    expect(req.payload.logger.warn).toHaveBeenCalledTimes(1)
    expect(req.payload.logger.warn).toHaveBeenCalledWith({
      msg: expect.stringContaining('posts.layout.1'),
    })

    // The surviving rows still get their subfield state
    expect((state['layout.0.text'] as { value: string }).value).toBe('hello')
    expect((state['layout.1.text'] as { value: string }).value).toBe('world')
  })

  it('should skip null rows without throwing', async () => {
    const req = createReq()
    const data = {
      layout: [{ blockType: 'textBlock', id: 'row1', text: 'hello' }, null],
    }

    const state = await buildState({ data, req })

    const rows = (state['layout'] as { rows: Array<{ id: string }> }).rows

    expect(rows).toHaveLength(1)
    expect(req.payload.logger.warn).toHaveBeenCalledTimes(1)
  })

  it('should still throw for a named block type that is not in the config', async () => {
    const req = createReq()
    const data = {
      layout: [{ blockType: 'nope', id: 'row1' }],
    }

    await expect(buildState({ data, req })).rejects.toThrow(
      'Block with type "nope" was found in block data, but no block with that type is defined in the config for field with schema path posts.layout.',
    )
    expect(req.payload.logger.warn).not.toHaveBeenCalled()
  })
})

it('keeps compact row metadata and child paths in sync after a malformed middle row', async () => {
  const req = createReq()
  const state = await buildState({
    req,
    data: {
      layout: [
        { blockType: 'textBlock', id: 'row1', text: 'hello' },
        undefined,
        { blockType: 'textBlock', id: 'row3', text: 'world' },
      ],
    },
  })
  const parent = state.layout as { rows: Array<{ id: string }>; value: number }
  expect(parent.rows.map((r) => r.id)).toEqual(['row1', 'row3'])
  expect((state['layout.1.text'] as { value?: string } | undefined)?.value).toBe('world')
  expect(parent.value).toBe(2)
})

it('observes serialized values when malformed row is in the middle', async () => {
  const { getDataFromFormState } =
    await import('../../../../payload/src/utilities/getDataFromFormState.js')
  const data = {
    layout: [
      { blockType: 'textBlock', id: 'row1', text: 'hello' },
      undefined,
      { blockType: 'textBlock', id: 'row3', text: 'world' },
    ],
  }
  const state = await buildState({ req: createReq(), data })
  const result = getDataFromFormState(state as any, true)
  expect(result.layout[1]).toMatchObject({ id: 'row3', text: 'world' })
})

it('rejects rows containing data without a block type instead of dropping them', async () => {
  const req = createReq()
  await expect(
    buildState({
      req,
      data: {
        layout: [
          { blockType: 'textBlock', id: 'row1', text: 'hello' },
          { id: 'bad', text: 'preserve me' },
          { blockType: 'textBlock', id: 'row3', text: 'world' },
        ],
      },
    }),
  ).rejects.toThrow('Block with type "undefined"')
  expect(req.payload.logger.warn).not.toHaveBeenCalled()
})

it('handles actual sparse array holes and warns for their original index', async () => {
  const req = createReq()
  const layout = [
    { blockType: 'textBlock', id: 'row1', text: 'hello' },
    { blockType: 'textBlock', id: 'row2', text: 'placeholder' },
    { blockType: 'textBlock', id: 'row3', text: 'world' },
  ]
  delete (layout as any)[1]
  const state = await buildState({ data: { layout }, req })
  expect(req.payload.logger.warn).toHaveBeenCalledWith({
    msg: expect.stringContaining('posts.layout.1'),
  })
  expect((state['layout.1.text'] as { value: string }).value).toBe('world')
  expect((state.layout as { value: number }).value).toBe(2)
})

it('keeps the full value and indexed state aligned when forceFullValue is set', async () => {
  const req = createReq()
  const data = {
    layout: [
      { blockType: 'textBlock', id: 'a', text: 'first' },
      null,
      { blockType: 'textBlock', id: 'b', text: 'second' },
    ],
  }
  const state = await buildState({ data, req, forceFullValue: true })
  const parent = state.layout as {
    value: Array<{ id: string }>
    initialValue: Array<{ id: string }>
    rows: Array<{ id: string }>
  }
  expect(parent.value.map((row) => row.id)).toEqual(['a', 'b'])
  expect(parent.initialValue.map((row) => row.id)).toEqual(['a', 'b'])
  expect(parent.rows.map((row) => row.id)).toEqual(['a', 'b'])
  expect((state['layout.1.text'] as { value: string }).value).toBe('second')
  expect(data.layout).toHaveLength(3)
})

it('serializes an edit to the second surviving row without a gap', async () => {
  const { getDataFromFormState } =
    await import('../../../../payload/src/utilities/getDataFromFormState.js')
  const state = await buildState({
    req: createReq(),
    data: {
      layout: [
        { blockType: 'textBlock', id: 'a', text: 'first' },
        null,
        { blockType: 'textBlock', id: 'b', text: 'second' },
      ],
    },
  })
  ;(state['layout.1.text'] as { value: string }).value = 'edited'
  const rows = getDataFromFormState(state as any, true).layout
  expect(rows).toHaveLength(2)
  expect(rows[0]).toMatchObject({ id: 'a', text: 'first' })
  expect(rows[1]).toMatchObject({ id: 'b', text: 'edited' })
  expect(JSON.stringify(rows)).not.toContain('null')
})
