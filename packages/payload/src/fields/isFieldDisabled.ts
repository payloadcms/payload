export type DisabledArea = 'bulkEdit' | 'column' | 'field' | 'filter' | 'groupBy'

export type DisabledOptions = {
  bulkEdit?: boolean
  column?: boolean
  field?: boolean
  filter?: boolean
  groupBy?: boolean
}

export const isFieldDisabled = (
  field: { admin?: null | Record<string, unknown> } | null | undefined,
  area: DisabledArea,
): boolean => {
  if (!field || !field.admin) {
    return false
  }
  const disabled = (field.admin as { disabled?: boolean | DisabledOptions }).disabled
  if (disabled === true) {
    return true
  }
  if (typeof disabled === 'object' && disabled !== null) {
    return disabled[area] === true
  }
  return false
}

/**
 * True when a field is omitted from every admin surface.
 *
 * `hidden: true` and `admin.disabled: true` qualify. An `admin.disabled` object
 * does not: only the areas it names are disabled. Check one area with
 * `isFieldDisabled`.
 */
export const fieldIsHiddenOrFullyDisabled = (field: {
  admin?: { disabled?: boolean | DisabledOptions } | null
  hidden?: boolean
}): boolean => {
  if ('hidden' in field && field.hidden) {
    return true
  }

  return field.admin?.disabled === true
}
