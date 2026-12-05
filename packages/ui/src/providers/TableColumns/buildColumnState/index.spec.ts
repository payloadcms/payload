import type { I18nClient } from '@payloadcms/translations'
import type { ClientField, ColumnPreference, Field, Payload } from 'payload'

import { describe, expect, it, vi } from 'vitest'

import { buildColumnState } from './index.js'

vi.mock('../../../exports/client/index.js', () => ({
  SortColumn: () => null,
}))

describe('buildColumnState', () => {
  it('should handle fields with admin components explicitly set to undefined', () => {
    const clientField: ClientField = {
      name: 'title',
      type: 'text',
    }
    const serverField: Field = {
      name: 'title',
      type: 'text',
      admin: {
        components: undefined,
      },
    }

    const columns = buildColumnState({
      clientFields: [clientField],
      collectionSlug: 'posts',
      customCellProps: {},
      dataType: 'monomorphic',
      docs: [],
      enableRowSelections: false,
      fieldPermissions: true,
      i18n: {
        t: vi.fn(),
      } as unknown as I18nClient,
      payload: {
        importMap: {},
      } as unknown as Payload,
      serverFields: [serverField],
      useAsTitle: 'title',
    })

    expect(columns).toHaveLength(1)
    expect(columns[0].CustomLabel).toBeUndefined()
  })

  it('should keep a column for a field disabled only on the edit form', () => {
    const fields = [
      { name: 'title', type: 'text' },
      { name: 'status', type: 'select', admin: { disabled: { field: true } } },
      { name: 'note', type: 'text', admin: { disabled: { column: true } } },
      { name: 'secret', type: 'text', hidden: true },
      { name: 'internal', type: 'text', admin: { disabled: true } },
      { name: 'badge', type: 'ui', admin: { disabled: { field: true } } },
    ] as unknown as ClientField[]

    const columnPreferences: ColumnPreference[] = [
      { accessor: 'title', active: true },
      { accessor: 'status', active: true },
      { accessor: 'note', active: true },
      { accessor: 'badge', active: true },
    ]

    const columns = buildColumnState({
      clientFields: fields,
      collectionSlug: 'posts',
      columns: columnPreferences,
      customCellProps: {},
      dataType: 'monomorphic',
      docs: [],
      enableRowSelections: false,
      fieldPermissions: true,
      i18n: {
        t: vi.fn(),
      } as unknown as I18nClient,
      payload: {
        importMap: {},
      } as unknown as Payload,
      serverFields: fields as unknown as Field[],
      useAsTitle: 'title',
    })

    const byAccessor = Object.fromEntries(columns.map((column) => [column.accessor, column.active]))

    expect(byAccessor).toEqual({
      title: true,
      status: true,
      badge: true,
    })
  })
})
