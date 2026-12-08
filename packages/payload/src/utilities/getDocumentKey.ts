/** Identifies a document by collection and ID, treating numeric and string IDs alike. */
export function getDocumentKey({
  id,
  collectionSlug,
}: {
  collectionSlug: string
  id: number | string
}): string {
  return JSON.stringify([collectionSlug, String(id)])
}
