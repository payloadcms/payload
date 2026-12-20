import { APIError } from 'payload'

export const takePublicRowID = ({
  publicIDs,
  row,
  tableName,
}: {
  publicIDs: Set<string>
  row: Record<string, unknown>
  tableName: string
}): number | string => {
  const id = row.id
  if (id === null || id === undefined) {
    throw new APIError('Array and block rows require a public ID.', 400)
  }
  if (typeof id !== 'string' && typeof id !== 'number') {
    throw new APIError('Array and block public IDs must be strings or numbers.', 400)
  }
  if (publicIDs.has(String(id))) {
    throw new APIError(`Duplicate public row ID in table ${tableName}.`, 400)
  }
  publicIDs.add(String(id))
  delete row.id
  return id
}
