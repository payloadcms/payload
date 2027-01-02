import type { DeepPartial } from 'ts-essentials'

import type { CollectionSlug } from '../../../index.js'
import type { JsonObject, PayloadRequest } from '../../../types/index.js'
import type { AllLocalesPublicationStatus } from '../../../versions/allLocalesPublicationStatus.js'
import type {
  DataFromCollectionSlug,
  SanitizedCollectionConfig,
  TypeWithID,
} from '../../config/types.js'

import { afterRead } from '../../../fields/hooks/afterRead/index.js'
import { deepCopyObjectSimple } from '../../../utilities/deepCopyObject.js'
import { buildAllLocalesPublicationHookDoc } from '../../../versions/allLocalesPublicationStatus.js'

type Args<TSlug extends CollectionSlug> = {
  allLocalesPublicationStatus: AllLocalesPublicationStatus | undefined
  collectionConfig: SanitizedCollectionConfig
  data: DeepPartial<DataFromCollectionSlug<TSlug>>
  draftDoc: JsonObject & TypeWithID
  locale: string
  overrideAccess: boolean
  req: PayloadRequest
}

/**
 * Checks the field access of `_status` against a pending draft. A denied field falls back to its
 * value in the document the update starts from, so starting from the draft would write its content
 * and its `draft` status over the published document.
 */
export const canUpdateDraftStatus = async <TSlug extends CollectionSlug>({
  allLocalesPublicationStatus,
  collectionConfig,
  data,
  draftDoc,
  locale,
  overrideAccess,
  req,
}: Args<TSlug>): Promise<boolean> => {
  const statusField = collectionConfig.flattenedFields.find(({ name }) => name === '_status')
  const updateAccess = statusField?.access?.update

  if (overrideAccess || !updateAccess) {
    return true
  }

  // The same document `updateDocument` passes to field access
  const doc = await afterRead({
    collection: collectionConfig,
    context: req.context,
    depth: 0,
    doc: deepCopyObjectSimple(draftDoc),
    draft: false,
    fallbackLocale: null,
    global: null,
    locale,
    overrideAccess: true,
    req,
    showHiddenFields: true,
  })

  return Boolean(
    await updateAccess({
      id: draftDoc.id,
      blockData: undefined,
      collection: collectionConfig,
      data,
      doc: buildAllLocalesPublicationHookDoc({
        doc,
        docWithLocales: draftDoc,
        status: allLocalesPublicationStatus,
      }),
      req,
      siblingData: data,
    }),
  )
}
