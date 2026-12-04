import type { MetaConfig } from 'payload'

/** Returns the text of a metadata title, which may be a string or a template object. */
export const getTitleString = (title: MetaConfig['title']): string | undefined => {
  if (!title) {
    return undefined
  }
  if (typeof title === 'string') {
    return title
  }
  if ('absolute' in title) {
    return title.absolute
  }
  return title.default
}
