import type { CollectionPreferences, SanitizedCollectionConfig } from 'payload'

/**
 * Resolve the list layout for a collection. A saved preference wins.
 * Without one, upload collections show the grid and other collections show the table.
 */
export function getDocumentLayout({
  collectionConfig,
  collectionPreferences,
}: {
  collectionConfig: SanitizedCollectionConfig
  collectionPreferences?: CollectionPreferences
}): NonNullable<CollectionPreferences['documentLayout']> {
  if (collectionPreferences?.documentLayout) {
    return collectionPreferences.documentLayout
  }

  return collectionConfig.upload ? 'grid' : 'table'
}
