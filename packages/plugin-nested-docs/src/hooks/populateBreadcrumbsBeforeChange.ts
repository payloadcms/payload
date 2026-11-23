import type { CollectionBeforeChangeHook } from 'payload'

import type { NestedDocsPluginConfig } from '../types.js'

import { populateBreadcrumbs } from '../utilities/populateBreadcrumbs.js'

export const populateBreadcrumbsBeforeChange =
  (pluginConfig: NestedDocsPluginConfig): CollectionBeforeChangeHook =>
  async ({ collection, data, originalDoc, overrideAccess, req }) =>
    populateBreadcrumbs({
      breadcrumbsFieldName: pluginConfig.breadcrumbsFieldSlug,
      collection,
      data,
      generateLabel: pluginConfig.generateLabel,
      generateURL: pluginConfig.generateURL,
      originalDoc,
      overrideAccess: pluginConfig.overrideAccess || overrideAccess,
      parentFieldName: pluginConfig.parentFieldSlug,
      req,
      slugFieldName: pluginConfig.slugFieldSlug,
    })
