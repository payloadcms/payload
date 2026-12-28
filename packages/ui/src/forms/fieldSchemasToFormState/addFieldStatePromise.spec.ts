import { describe, expect, it, vi } from 'vitest'

import { fieldSchemasToFormState } from './index.js'

describe('addFieldStatePromise', () => {
  it('should keep a field-disabled field editable when select is passed', async () => {
    const field = {
      name: 'content',
      type: 'text' as const,
      admin: { disabled: { field: true } },
    }
    const renderFieldFn = vi.fn()
    const args = {
      clientFieldSchemaMap: new Map(),
      data: { content: 'hello' },
      fields: [field],
      fieldSchemaMap: new Map([['posts.content', field]]),
      operation: 'update' as const,
      permissions: true,
      preferences: { fields: {} },
      renderAllFields: true,
      renderFieldFn,
      req: {},
      schemaPath: 'posts',
    }

    const bulkState = await fieldSchemasToFormState({
      ...args,
      select: { content: true },
    })

    expect(bulkState.content?.value).toBe('hello')
    expect(renderFieldFn).toHaveBeenCalledWith(
      expect.objectContaining({ select: { content: true } }),
    )

    renderFieldFn.mockClear()

    const editState = await fieldSchemasToFormState(args)

    expect(editState.content).toBeUndefined()
    expect(renderFieldFn).not.toHaveBeenCalled()
  })

  it('should apply nested bulkEdit disabled independently of select projection', async () => {
    const bulkEditDisabled = {
      name: 'secret',
      type: 'text' as const,
      admin: { disabled: { bulkEdit: true } },
    }
    const fieldDisabled = {
      name: 'title',
      type: 'text' as const,
      admin: { disabled: { field: true } },
    }
    const arrayField = {
      name: 'items',
      type: 'array' as const,
      admin: {},
      fields: [bulkEditDisabled, fieldDisabled],
    }
    const renderFieldFn = vi.fn()
    const args = {
      clientFieldSchemaMap: new Map(),
      data: { items: [{ id: 'row1', secret: 'hidden', title: 'hello' }] },
      fields: [arrayField],
      fieldSchemaMap: new Map<string, typeof arrayField | typeof bulkEditDisabled>([
        ['posts.items', arrayField],
        ['posts.items.secret', bulkEditDisabled],
        ['posts.items.title', fieldDisabled],
      ]),
      operation: 'update' as const,
      permissions: true,
      preferences: { fields: {} },
      renderAllFields: true,
      renderFieldFn,
      req: {},
      schemaPath: 'posts',
    }

    const bulkState = await fieldSchemasToFormState({
      ...args,
      select: { items: true },
    })

    expect(bulkState['items.0.secret']).toBeUndefined()
    expect(bulkState['items.0.title']?.value).toBe('hello')
    expect(renderFieldFn).toHaveBeenCalledWith(
      expect.objectContaining({ isBulkEdit: true, path: 'items.0.title' }),
    )
    expect(renderFieldFn).not.toHaveBeenCalledWith(
      expect.objectContaining({ path: 'items.0.secret' }),
    )
  })
})
