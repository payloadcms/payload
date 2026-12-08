import type { DataFromCollectionSlug } from '../collections/config/types.js'
import type { DataFromGlobalSlug } from '../globals/config/types.js'
import type { CollectionSlug, GlobalSlug, Payload } from '../index.js'
import type { PayloadRequest } from '../types/index.js'

import { APIError } from '../errors/index.js'
import { createPayloadRequest } from './createPayloadRequest.js'
import { getRequestOrigin } from './getRequestOrigin.js'

export type GenerateFrontendURLOptions<
  TSlug extends CollectionSlug = CollectionSlug,
  TGlobalSlug extends GlobalSlug = GlobalSlug,
> = {
  /**
   * Resolve paths into full URLs, against `serverURL` or, when it isn't set, the origin of `req`
   * if it's listed in `cors` or `csrf`. Without a trusted origin, paths are returned as is.
   * Full URLs returned by `generateFrontendURL` keep their own origin.
   */
  absolute?: boolean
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
  const { absolute, collection: collectionSlug, doc, global: globalSlug } = options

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

    const url = await generate(req)

    if (!url) {
      return null
    }

    if (!absolute) {
      return url
    }

    const origin = getRequestOrigin({ config: payload.config, req })

    return origin ? new URL(url, origin).href : url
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
