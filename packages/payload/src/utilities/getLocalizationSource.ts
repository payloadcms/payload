import type { Block, Field, Tab } from '../fields/config/types.js'

/** Draft status follows inline fields. Merge writes also include translations in referenced blocks. */
export function getLocalizationSource({
  blocks,
  fields,
}: {
  blocks?: Block[]
  fields: Field[]
}): 'inline' | 'referenced' | false {
  const references = new Set<string>()
  const visitedBlocks = new Set<Block>()
  function hasLocalizedBlockField(block: Block): boolean {
    if (visitedBlocks.has(block)) {
      return false
    }
    visitedBlocks.add(block)
    return block.fields.some(hasLocalizedField)
  }

  function hasLocalizedField(field: Field | Tab): boolean {
    if ('localized' in field && field.localized) {
      return true
    }
    if ('fields' in field) {
      return field.fields.some(hasLocalizedField)
    }
    if ('type' in field && field.type === 'tabs') {
      return field.tabs.some(hasLocalizedField)
    }
    if ('type' in field && field.type === 'blocks') {
      return field.blocks.some((block) => {
        if (typeof block !== 'string') {
          return hasLocalizedBlockField(block)
        }
        references.add(block)
        return false
      })
    }
    return false
  }

  if (fields.some(hasLocalizedField)) {
    return 'inline'
  }
  if (!references.size || !blocks?.length) {
    return false
  }
  const blocksBySlug = new Map<string, Block>()
  for (const block of blocks) {
    blocksBySlug.set(block.slug, block)
  }
  // Iteration includes references discovered inside other blocks and visits each slug once.
  for (const slug of references) {
    const block = blocksBySlug.get(slug)
    if (block && hasLocalizedBlockField(block)) {
      return 'referenced'
    }
  }
  return false
}
