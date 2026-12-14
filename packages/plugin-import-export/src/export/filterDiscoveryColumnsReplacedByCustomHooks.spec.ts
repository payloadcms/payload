import { describe, expect, it } from 'vitest'

import { filterDiscoveryColumnsReplacedByCustomHooks } from './filterDiscoveryColumnsReplacedByCustomHooks.js'

describe('filterDiscoveryColumnsReplacedByCustomHooks', () => {
  it('should drop a discovery key replaced by a custom beforeExport expansion', () => {
    const result = filterDiscoveryColumnsReplacedByCustomHooks({
      customFieldPaths: ['metadata'],
      scannedColumns: ['id', 'metadata', 'array_2_field1'],
      streamedColumns: ['id', 'metadata_note'],
    })

    expect(result).toEqual(['id', 'array_2_field1'])
  })

  it('should keep a discovery key still produced by streamed rows', () => {
    const result = filterDiscoveryColumnsReplacedByCustomHooks({
      customFieldPaths: ['title'],
      scannedColumns: ['id', 'title'],
      streamedColumns: ['id', 'title'],
    })

    expect(result).toEqual(['id', 'title'])
  })

  it('should keep discovery keys for fields without custom hooks', () => {
    const result = filterDiscoveryColumnsReplacedByCustomHooks({
      customFieldPaths: ['metadata'],
      scannedColumns: ['id', 'metadata', 'author', 'array_2_field1'],
      streamedColumns: ['id', 'metadata_note', 'author'],
    })

    expect(result).toEqual(['id', 'author', 'array_2_field1'])
  })
})
