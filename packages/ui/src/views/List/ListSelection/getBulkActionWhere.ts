import type { Where } from 'payload'

import { combineWhereConstraints } from 'payload/shared'

type GetBulkActionWhereArgs = {
  baseFilter?: Where
  listFilter?: Where
  selectAllAcrossPages: boolean
  where?: Where
}

export const getBulkActionWhere = ({
  baseFilter,
  listFilter,
  selectAllAcrossPages,
  where,
}: GetBulkActionWhereArgs): undefined | Where => {
  // The interactive list filter only describes the rows currently on screen.
  // It is correct for "select all across pages", where the filter defines the
  // set of documents to act on. For individually selected documents the IDs
  // already define that set, and the filter can describe a different version
  // of those documents (for example a draft-only title), which would exclude
  // them from the update entirely. The base filter and the provided
  // constraints still apply in both modes, so tenant scoping and group
  // constraints are never dropped.
  const constraints = selectAllAcrossPages ? [baseFilter, listFilter, where] : [baseFilter, where]

  const combinedWhere = combineWhereConstraints(constraints)

  return Object.keys(combinedWhere).length > 0 ? combinedWhere : undefined
}
