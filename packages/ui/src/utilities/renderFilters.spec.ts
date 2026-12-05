import type { Field, ImportMap } from 'payload'

import { describe, expect, it, vi } from 'vitest'

vi.mock('../exports/client/index.js', () => ({
  GroupByHeader: () => null,
  GroupByPageControls: () => null,
  OrderableTable: () => null,
  Pill: () => null,
  SelectAll: () => null,
  SelectionProvider: () => null,
  SelectRow: () => null,
  SortHeader: () => null,
  SortRow: () => null,
  Table: () => null,
}))

vi.mock('../elements/RenderServerComponent/index.js', () => ({
  RenderServerComponent: ({ Component }: { Component?: unknown }) => Component ?? null,
}))

import { renderFilters } from './renderTable.js'

const Filter = () => null

const field = ({
  adminDisabled,
  hidden,
  name,
}: {
  adminDisabled?: boolean | { field?: boolean; filter?: boolean }
  hidden?: boolean
  name: string
}): Field =>
  ({
    name,
    type: 'text',
    hidden,
    admin: {
      disabled: adminDisabled,
      components: { Filter },
    },
  }) as Field

describe('renderFilters', () => {
  it('should render a custom filter for a field disabled only on the edit form', () => {
    const rendered = renderFilters(
      [
        field({ name: 'title' }),
        field({ name: 'status', adminDisabled: { field: true } }),
        field({ name: 'note', adminDisabled: { filter: true } }),
        field({ name: 'secret', hidden: true }),
        field({ name: 'internal', adminDisabled: true }),
      ],
      {} as ImportMap,
    )

    expect([...rendered.keys()]).toEqual(['title', 'status', 'note'])
  })
})
