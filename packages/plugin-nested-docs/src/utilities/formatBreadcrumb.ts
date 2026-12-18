import type { PayloadRequest, SanitizedCollectionConfig } from 'payload'

import type { Breadcrumb, GenerateLabel } from '../types.js'

type Args = {
  /**
   * Existing breadcrumb, if any, to base the new breadcrumb on.
   * This ensures that row IDs are maintained across updates, etc.
   */
  breadcrumb?: Breadcrumb
  collection: SanitizedCollectionConfig
  docs: Record<string, unknown>[]
  generateLabel?: GenerateLabel
  req: PayloadRequest
  slugFieldName: string
}

export const formatBreadcrumb = ({
  breadcrumb,
  collection,
  docs,
  generateLabel,
  req,
  slugFieldName,
}: Args): Breadcrumb => {
  let label: string

  const lastDoc = docs[docs.length - 1]!

  if (typeof generateLabel === 'function') {
    label = generateLabel(docs, lastDoc, collection, req)
  } else {
    const title = collection.admin?.useAsTitle ? lastDoc[collection.admin.useAsTitle] : ''

    label = typeof title === 'string' || typeof title === 'number' ? String(title) : ''
  }

  const slugs = docs.map((doc) => doc[slugFieldName])
  const path = slugs.every((slug) => typeof slug === 'string' && slug)
    ? `/${slugs.join('/')}`
    : undefined

  return {
    ...(breadcrumb || {}),
    doc: lastDoc.id as string,
    label,
    path,
    url: undefined,
  }
}
