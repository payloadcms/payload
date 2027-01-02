import type { FilterOptions, SelectType } from 'payload'

import { getDocumentID } from '../utilities/getParents.js'

export const parentFilterOptions: (parentFieldSlug?: string) => FilterOptions =
  (parentFieldSlug = 'parent') =>
  async ({ id, relationTo, req, siblingData }) => {
    if (!id) {
      return true
    }
    // Restricted breadcrumbs can be incomplete. Follow actual parent links to
    // find descendants, including paths through documents the user cannot read.
    const queryOptions = {
      collection: relationTo,
      depth: 0,
      limit: 0,
      pagination: false,
      req,
    }
    const excludedIDs = [id]
    let parentIDs = [id]
    while (parentIDs.length) {
      const { docs } = await req.payload.find({
        ...queryOptions,
        overrideAccess: true,
        select: { id: true } as SelectType,
        where: { id: { not_in: excludedIDs }, [parentFieldSlug]: { in: parentIDs } },
      })
      parentIDs = docs.map(({ id }) => id)
      excludedIDs.push(...parentIDs)
    }
    // This filter is also sent to the Admin client. Do not list unknown hidden
    // IDs, but still reject a submitted hidden descendant in privileged writes.
    const { docs } =
      excludedIDs.length > 1
        ? await req.payload.find({
            ...queryOptions,
            disableErrors: true,
            overrideAccess: false,
            select: { id: true } as SelectType,
            where: { id: { in: excludedIDs.slice(1) } },
          })
        : { docs: [] }
    const selectedID = getDocumentID({
      value: (siblingData as Record<string, unknown> | undefined)?.[parentFieldSlug],
    })
    const filterIDs = [id, ...docs.map(({ id }) => id)]
    if (selectedID !== undefined && excludedIDs.includes(selectedID)) {
      filterIDs.push(selectedID)
    }
    return { id: { not_in: filterIDs } }
  }
