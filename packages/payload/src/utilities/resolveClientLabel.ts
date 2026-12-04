import type { I18nClient, TFunction } from '@payloadcms/translations'

import { getTranslation } from '@payloadcms/translations'

/**
 * Resolves a label, description or option label for the client config of one language.
 *
 * The client config is built and cached per `i18n.language`, so a label given as an object with
 * one text per language (`{ en: 'Title', de: 'Titel' }`) only needs the text of that language.
 * Sending the whole object repeats every other language in every page of the admin panel.
 * Functions are called as before; strings and React elements pass through unchanged.
 */
export const resolveClientLabel = <T>(
  value: T,
  i18n: I18nClient,
): Exclude<T, (...args: never[]) => unknown> => {
  if (typeof value === 'function') {
    return value({ i18n, t: i18n.t as TFunction })
  }

  if (
    value &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    !Object.prototype.hasOwnProperty.call(value, '$$typeof')
  ) {
    return getTranslation(value as Record<string, string>, i18n) as Exclude<
      T,
      (...args: never[]) => unknown
    >
  }

  return value as Exclude<T, (...args: never[]) => unknown>
}
