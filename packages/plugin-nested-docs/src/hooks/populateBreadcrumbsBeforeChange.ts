import type { CollectionBeforeChangeHook } from 'payload'

import { APIError } from 'payload'

import type { NestedDocsPluginConfig } from '../types.js'

import { canOverrideBreadcrumbAccess } from '../utilities/breadcrumbAccess.js'
import { populateBreadcrumbs } from '../utilities/populateBreadcrumbs.js'

export const populateBreadcrumbsBeforeChange =
  (pluginConfig: NestedDocsPluginConfig): CollectionBeforeChangeHook =>
  async ({ collection, data, originalDoc, overrideAccess, req }) => {
    // A draft may have been saved or published since the descendant query.
    if (
      req.context?.nestedDocsMove === collection.slug &&
      originalDoc &&
      originalDoc._status !== data._status
    ) {
      throw new APIError(req.t('general:documentModified'), 409)
    }

    return populateBreadcrumbs({
      breadcrumbsFieldName: pluginConfig.breadcrumbsFieldSlug,
      collection,
      data,
      generateLabel: pluginConfig.generateLabel,
      generateURL: pluginConfig.generateURL,
      originalDoc,
      overrideAccess: canOverrideBreadcrumbAccess({
        overrideAccess: pluginConfig.overrideAccess || overrideAccess,
        req,
      }),
      parentFieldName: pluginConfig.parentFieldSlug,
      req,
    })
  }
