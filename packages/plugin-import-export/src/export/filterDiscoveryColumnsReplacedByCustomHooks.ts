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

/**
 * Drop discovery keys that a custom `beforeExport` replaced with expanded
 * child columns. Discovery cannot run those hooks (they must run once per
 * doc while streaming), so it may record a built-in parent key such as
 * `metadata` while streaming writes `metadata_note` instead.
 *
 * Only the exact custom-hook field path is eligible for removal, and only
 * when the first streamed batch no longer has that parent key but does have
 * `<field>_*` keys. Later-page array indices under the same field
 * (e.g. `array_1_field1` when the first batch only had `array_0_field1`)
 * are kept — those shapes are still produced by the hooked flatten.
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
  const customFieldPathSet = new Set(customFieldPaths)

  return scannedColumns.filter((key) => {
    if (!customFieldPathSet.has(key)) {
      return true
    }

    if (streamedSet.has(key)) {
      return true
    }

    const hasExpandedChildKey = streamedColumns.some((streamedKey) =>
      streamedKey.startsWith(`${key}_`),
    )

    return !hasExpandedChildKey
  })
}
