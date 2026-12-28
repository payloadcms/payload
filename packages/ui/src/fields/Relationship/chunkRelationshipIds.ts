/**
 * The admin loads relationship titles with a form-encoded query where every id
 * is its own `where[id][in][n]=...` parameter. The server parses that query
 * with qs, whose default `parameterLimit` is 1000 parameters, so ids past
 * roughly the 996th are silently dropped and render as "Untitled - ID".
 * Chunking the ids keeps every request far below that limit without raising
 * the server-side parsing limits for all requests.
 */
export const relationshipIdsChunkSize = 250

export const chunkRelationshipIds = <T>({
  chunkSize = relationshipIdsChunkSize,
  ids,
}: {
  chunkSize?: number
  ids: T[]
}): T[][] => {
  const chunks: T[][] = []

  for (let index = 0; index < ids.length; index += chunkSize) {
    chunks.push(ids.slice(index, index + chunkSize))
  }

  return chunks
}
