import type { DataFromCollectionSlug } from '../collections/config/types.js'
import type { DataFromGlobalSlug } from '../globals/config/types.js'
import type { CollectionSlug, GlobalSlug, Payload } from '../index.js'
import type { PayloadRequest, WithFrontendURL } from '../types/index.js'

import { APIError } from '../errors/index.js'
import { createPayloadRequest } from './createPayloadRequest.js'

export type GenerateFrontendURLOptions<
  TSlug extends CollectionSlug = CollectionSlug,
  TGlobalSlug extends GlobalSlug = GlobalSlug,
> = (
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
) &
  (
    | {
        payload: Payload
        /**
         * The `PayloadRequest` object. Pass it from hooks or endpoints so that `generateFrontendURL`
         * receives the current locale, user and transaction.
         */
        req?: Partial<PayloadRequest>
      }
    | {
        payload?: never
        /**
         * The `PayloadRequest` object from hooks or endpoints, so that `generateFrontendURL`
         * receives the current locale, user and transaction. `payload` is read from it.
         */
        req: PayloadRequest
      }
  )

/**
 * Returns the frontend URL of a document or global using its `generateFrontendURL` config.
 * Pass `req` in hooks and endpoints, or `payload` where there is no request, e.g. in a sitemap.
 * Creates a request when none is passed.
 *
 * @returns the path or full URL, or `null` when there is no frontend page.
 */
export async function generateFrontendURL<
  TSlug extends CollectionSlug,
  TGlobalSlug extends GlobalSlug,
>(
  options: GenerateFrontendURLOptions<TSlug, TGlobalSlug>,
): Promise<WithFrontendURL['frontendURL']> {
  const { collection: collectionSlug, doc, global: globalSlug } = options
  const payload = options.payload ?? (options.req as PayloadRequest).payload

  const resolve = async (
    generate: (
      req: PayloadRequest,
    ) => null | Promise<null | string | undefined> | string | undefined,
  ): Promise<WithFrontendURL['frontendURL']> => {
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

    const generateCollectionFrontendURL = collection.generateFrontendURL

    if (!generateCollectionFrontendURL) {
      return null
    }

    return resolve((req) =>
      generateCollectionFrontendURL({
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

  const generateGlobalFrontendURL = global.generateFrontendURL

  if (!generateGlobalFrontendURL) {
    return null
  }

  return resolve((req) =>
    generateGlobalFrontendURL({
      doc: doc as Partial<DataFromGlobalSlug<GlobalSlug>>,
      global,
      req,
    }),
  )
}
