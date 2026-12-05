type Args = {
  /**
   * The `tabIndex` read back from the document's stored preferences. Untyped
   * because preferences are user data and may hold anything.
   */
  storedTabIndex: unknown
  tabCount: number
}

/**
 * Resolves which tab a document's stored preferences ask for.
 *
 * An invalid preference leaves the tabs field free to choose its first visible tab.
 */
export const resolveRestoredTabIndex = ({ storedTabIndex, tabCount }: Args): number | undefined => {
  if (typeof storedTabIndex !== 'number' || !Number.isInteger(storedTabIndex)) {
    return undefined
  }

  if (storedTabIndex < 0 || storedTabIndex >= tabCount) {
    return undefined
  }

  return storedTabIndex
}
