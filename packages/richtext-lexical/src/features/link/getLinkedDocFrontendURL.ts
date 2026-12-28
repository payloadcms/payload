import type { LinkFields } from './server/schema.js'

/**
 * Returns the `frontendURL` of the document an internal link points to. It's `null` when the
 * document has no frontend page, and `undefined` when it wasn't populated with its `frontendURL`.
 */
export const getLinkedDocFrontendURL = (doc: LinkFields['doc']): null | string | undefined => {
  const value = doc?.value

  if (!value || typeof value !== 'object') {
    return undefined
  }

  const { frontendURL } = value

  return typeof frontendURL === 'string' || frontendURL === null ? frontendURL : undefined
}
