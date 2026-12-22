import type { CollectionBeforeChangeHook } from 'payload'

import type { NestedDocsPluginConfig } from '../types.js'

import { canOverrideBreadcrumbAccess } from '../utilities/breadcrumbAccess.js'
import { populateBreadcrumbs } from '../utilities/populateBreadcrumbs.js'

export type GenerateBreadcrumbs = (
  args: { sourceFields?: Set<string> } & Parameters<CollectionBeforeChangeHook>[0],
) => ReturnType<CollectionBeforeChangeHook>

export const populateBreadcrumbsBeforeChange =
  (pluginConfig: NestedDocsPluginConfig): GenerateBreadcrumbs =>
  async ({ collection, data, originalDoc, overrideAccess, req, sourceFields }) => {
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
      sourceFields,
    })
  }
