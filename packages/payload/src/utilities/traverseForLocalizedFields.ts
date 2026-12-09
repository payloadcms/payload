import type { Block, Field } from '../fields/config/types.js'

export const traverseForLocalizedFields = (
  fields: Field[],
  blocksBySlug?: Record<string, Block>,
  visitedBlocks = new Set<Block>(),
): boolean => {
  for (const field of fields) {
    if ('localized' in field && field.localized) {
      return true
    }

    switch (field.type) {
      case 'array':
      case 'collapsible':
      case 'group':
      case 'row':
        if (field.fields && traverseForLocalizedFields(field.fields, blocksBySlug, visitedBlocks)) {
          return true
        }
        break

      case 'blocks':
        if (field.blocks) {
          for (const reference of field.blocks) {
            const block = typeof reference === 'string' ? blocksBySlug?.[reference] : reference
            if (!block || visitedBlocks.has(block)) {
              continue
            }
            visitedBlocks.add(block)
            if (
              block.fields &&
              traverseForLocalizedFields(block.fields, blocksBySlug, visitedBlocks)
            ) {
              return true
            }
          }
        }
        break

      case 'tabs':
        if (field.tabs) {
          for (const tab of field.tabs) {
            if ('localized' in tab && tab.localized) {
              return true
            }
            if (
              'fields' in tab &&
              tab.fields &&
              traverseForLocalizedFields(tab.fields, blocksBySlug, visitedBlocks)
            ) {
              return true
            }
          }
        }
        break
    }
  }

  return false
}
