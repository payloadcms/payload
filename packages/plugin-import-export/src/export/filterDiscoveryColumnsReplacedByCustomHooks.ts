type FilterDiscoveryColumnsReplacedByCustomHooksArgs = {
  /**
   * Logical field paths that have a custom `beforeExport` hook.
   */
  customFieldPaths: string[]
  /**
   * Column keys from discovery (built-in serializers only).
   */
  scannedColumns: string[]
  /**
   * Column keys from the first streamed batch after field hooks.
   */
  streamedColumns: string[]
}

const columnBelongsToFieldPath = ({
  column,
  fieldPath,
}: {
  column: string
  fieldPath: string
}): boolean => column === fieldPath || column.startsWith(`${fieldPath}_`)

const findOwningCustomFieldPath = ({
  column,
  customFieldPaths,
}: {
  column: string
  customFieldPaths: string[]
}): string | undefined => {
  let owningPath: string | undefined

  for (const fieldPath of customFieldPaths) {
    if (!columnBelongsToFieldPath({ column, fieldPath })) {
      continue
    }

    if (!owningPath || fieldPath.length > owningPath.length) {
      owningPath = fieldPath
    }
  }

  return owningPath
}

/**
 * Drop discovery keys that a custom `beforeExport` replaced in the first
 * streamed batch. Discovery cannot run those hooks (they must run once per
 * doc while streaming), so it may record a built-in parent key such as
 * `metadata` while streaming writes `metadata_note` instead.
 *
 * A marked discovery key is removed only when it is absent from the first
 * streamed batch and some other streamed key belongs to the same custom
 * field. Keys the streamed rows still produce, and discovery keys under
 * fields without custom hooks, are kept.
 */
export const filterDiscoveryColumnsReplacedByCustomHooks = ({
  customFieldPaths,
  scannedColumns,
  streamedColumns,
}: FilterDiscoveryColumnsReplacedByCustomHooksArgs): string[] => {
  if (customFieldPaths.length === 0 || scannedColumns.length === 0) {
    return scannedColumns
  }

  const streamedSet = new Set(streamedColumns)

  return scannedColumns.filter((key) => {
    const owningField = findOwningCustomFieldPath({
      column: key,
      customFieldPaths,
    })

    if (!owningField) {
      return true
    }

    if (streamedSet.has(key)) {
      return true
    }

    const hasReplacementUnderSameField = streamedColumns.some((streamedKey) =>
      columnBelongsToFieldPath({ column: streamedKey, fieldPath: owningField }),
    )

    return !hasReplacementUnderSameField
  })
}
