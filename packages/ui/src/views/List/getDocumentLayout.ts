import type { CollectionPreferences, SanitizedCollectionConfig } from 'payload'

/**
 * Resolve the list layout for a collection. A saved preference wins, then `admin.defaultDocumentLayout`.
 * Without either, upload collections show the grid and other collections show the table.
 */
export function getDocumentLayout({
  collectionConfig,
  collectionPreferences,
}: {
  collectionConfig: SanitizedCollectionConfig
  collectionPreferences?: CollectionPreferences
}): NonNullable<CollectionPreferences['documentLayout']> {
  const preference = collectionPreferences?.documentLayout

  if (preference === 'grid' || preference === 'table') {
    return preference
  }

  if (collectionConfig.admin.defaultDocumentLayout) {
    return collectionConfig.admin.defaultDocumentLayout
  }

  return collectionConfig.upload ? 'grid' : 'table'
}
