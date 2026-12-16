import type { DataFromCollectionSlug } from '../collections/config/types.js'
import type { DataFromGlobalSlug } from '../globals/config/types.js'
import type { CollectionSlug, GlobalSlug, Payload } from '../index.js'
import type { PayloadRequest } from '../types/index.js'

import { APIError } from '../errors/index.js'
import { createPayloadRequest } from './createPayloadRequest.js'

export type GenerateFrontendURLOptions<
  TSlug extends CollectionSlug = CollectionSlug,
  TGlobalSlug extends GlobalSlug = GlobalSlug,
> = {
  /**
   * The `PayloadRequest` object. Pass it from hooks or endpoints so that `generateFrontendURL`
   * receives the current locale, user and transaction.
   */
  req?: Partial<PayloadRequest>
} & (
  | {
      collection: TSlug
      doc: Partial<DataFromCollectionSlug<TSlug>>
      global?: never
    }
  | {
      collection?: never
      doc: Partial<DataFromGlobalSlug<TGlobalSlug>>
      global: TGlobalSlug
    }
)

export async function generateFrontendURLLocal<
  TSlug extends CollectionSlug,
  TGlobalSlug extends GlobalSlug,
>(
  payload: Payload,
  options: GenerateFrontendURLOptions<TSlug, TGlobalSlug>,
): Promise<null | string> {
  const { collection: collectionSlug, doc, global: globalSlug } = options

  const resolve = async (
    generate: (
      req: PayloadRequest,
    ) => null | Promise<null | string | undefined> | string | undefined,
  ): Promise<null | string> => {
    const req = await createPayloadRequest({
      fallbackLocale: options.req?.fallbackLocale,
      payload,
      req: options.req,
    })

    return (await generate(req)) || null
  }

  if (collectionSlug) {
    const collection = payload.collections[collectionSlug]?.config

    if (!collection) {
      throw new APIError(`The collection with slug ${String(collectionSlug)} can't be found.`)
    }

    const { generateFrontendURL } = collection

    if (!generateFrontendURL) {
      return null
    }

    return resolve((req) =>
      generateFrontendURL({
        collection,
        doc: doc as Partial<DataFromCollectionSlug<CollectionSlug>>,
        req,
      }),
    )
  }

  const global = payload.config.globals.find(({ slug }) => slug === globalSlug)

  if (!global) {
    throw new APIError(`The global with slug ${String(globalSlug)} can't be found.`)
  }

  const { generateFrontendURL } = global

  if (!generateFrontendURL) {
    return null
  }

  return resolve((req) =>
    generateFrontendURL({
      doc: doc as Partial<DataFromGlobalSlug<GlobalSlug>>,
      global,
      req,
    }),
  )
}
