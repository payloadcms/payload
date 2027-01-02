import type { MetaConfig } from 'payload'

/**
 * Returns the text of an `admin.meta` title, which may be a string or a template object. For a
 * template, that's its `absolute` or `default` text.
 */
export const getMetaTitleText = (title: MetaConfig['title']): string | undefined => {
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
