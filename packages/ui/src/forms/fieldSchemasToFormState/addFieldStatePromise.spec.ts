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
})
