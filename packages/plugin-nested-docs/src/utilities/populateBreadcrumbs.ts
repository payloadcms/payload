import type { Data, Document, PayloadRequest, SanitizedCollectionConfig } from 'payload'

import { ValidationError } from 'payload'

import type { Breadcrumb, GenerateLabel, GenerateURL } from '../types.js'

import { canOverrideBreadcrumbAccess } from './breadcrumbAccess.js'
import { formatBreadcrumb } from './formatBreadcrumb.js'
import { getDocumentID, getParentChain } from './getParents.js'

type Args = {
  breadcrumbsFieldName?: string
  collection: SanitizedCollectionConfig
  data: Data
  generateLabel?: GenerateLabel
  generateURL?: GenerateURL
  originalDoc?: Document
  overrideAccess?: boolean
  parentFieldName?: string
  req: PayloadRequest
  slugFieldName?: string
}
export const populateBreadcrumbs = async ({
  breadcrumbsFieldName = 'breadcrumbs',
  collection,
  data,
  generateLabel,
  generateURL,
  originalDoc,
  overrideAccess,
  parentFieldName = 'parent',
  req,
  slugFieldName = 'slug',
}: Args): Promise<Data> => {
  const newData = data

  const currentDocument = {
    ...originalDoc,
    ...data,
    id: originalDoc?.id ?? data?.id,
  }

  const { isCircularToSelf, parents: allParentDocuments } = await getParentChain({
    collection,
    doc: currentDocument,
    pluginConfig: {
      overrideAccess: canOverrideBreadcrumbAccess({ overrideAccess, req }),
      parentFieldSlug: parentFieldName,
    },
    req,
  })

  // A draft can point at a parent whose published version still sits under it. That only becomes
  // a loop once published, so draft saves keep the truncated breadcrumbs and publishing is rejected.
  const isSavingDraft = Boolean(collection.versions?.drafts) && data?._status === 'draft'

  if (isCircularToSelf && isSavingDraft) {
    req.payload.logger.warn(
      `Nested Docs plugin found that the parent of the draft with ID ${String(currentDocument.id)} in the "${collection.slug}" collection leads back to it. The loop must be resolved before it can be published.`,
    )
  }

  if (isCircularToSelf && !isSavingDraft) {
    const message = req.t('hierarchy:invalidParent')
    const error = new ValidationError(
      {
        collection: collection.slug,
        errors: [{ message, path: parentFieldName || 'parent' }],
      },
      req.t,
    )

    error.message = message

    throw error
  }

  if (currentDocument[parentFieldName] && typeof currentDocument[parentFieldName] === 'object') {
    currentDocument[parentFieldName] = getDocumentID({ value: currentDocument[parentFieldName] })
  }

  const existingRows: Breadcrumb[] = Array.isArray(currentDocument[breadcrumbsFieldName])
    ? currentDocument[breadcrumbsFieldName]
    : []
  const rowsByDocument = new Map(
    existingRows.map((row) => [getDocumentID({ value: row?.doc }), row]),
  )
  allParentDocuments.push(currentDocument)

  const breadcrumbs = allParentDocuments.map((doc, i) =>
    formatBreadcrumb({
      breadcrumb: rowsByDocument.get(getDocumentID({ value: doc.id })),
      collection,
      docs: allParentDocuments.slice(0, i + 1),
      generateLabel,
      generateURL,
      req,
      slugFieldName,
    }),
  )

  if (!generateURL && collection.generateFrontendPath) {
    await Promise.all(
      breadcrumbs.map(async (breadcrumb, i) => {
        const frontendPath = await req.payload.generateFrontendPath({
          collection: collection.slug,
          doc: {
            ...allParentDocuments[i],
            [breadcrumbsFieldName]: breadcrumbs.slice(0, i + 1),
          },
          req,
        })

        breadcrumb.url = frontendPath ?? undefined
      }),
    )
  }

  newData[breadcrumbsFieldName] = breadcrumbs

  return newData
}
