import type { RichTextAdapter } from '../admin/RichText.js'
import type { Config } from '../config/types.js'
import type { RichTextSanitizer } from '../fields/config/sanitize.js'
import type { Block, Field, RichTextField, Tab } from '../fields/config/types.js'

/** Set the merge locale flag and return whether the entity has localized draft status. */
export function configureEntityLocalization({
  config,
  entity,
  richTextSanitizers,
}: {
  config: Pick<Config, 'blocks' | 'localization'>
  entity: { fields: Field[]; hasLocalizedFields?: boolean }
  richTextSanitizers?: RichTextSanitizer[]
}): boolean {
  const unresolvedEditors: RichTextField[] = []
  const source =
    config.localization &&
    getLocalizationSource({
      blocks: config.blocks,
      fields: entity.fields,
      unresolvedEditors,
    })
  entity.hasLocalizedFields = Boolean(source)
  if (!source && unresolvedEditors.length) {
    // Each editor factory is queued before this callback. Revisit only those editor fields.
    richTextSanitizers?.push(() => {
      entity.hasLocalizedFields = Boolean(
        getLocalizationSource({ blocks: config.blocks, fields: unresolvedEditors }),
      )
    })
  }
  return source === 'inline'
}

/** Draft status follows inline fields. Merge writes also include referenced blocks and editor nodes. */
export function getLocalizationSource({
  blocks,
  fields,
  onlyDynamicEditors = false,
  unresolvedEditors,
}: {
  blocks?: Block[]
  fields: Field[]
  /** Look through localized fields and references for editors without a static schema. */
  onlyDynamicEditors?: boolean
  unresolvedEditors?: RichTextField[]
}): 'dynamic' | 'inline' | 'referenced' | false {
  const references = new Set<RichTextAdapter | string>()
  const visitedBlocks = new Set<Block>()
  function hasLocalizedBlockField(block: Block): boolean {
    if (visitedBlocks.has(block)) {
      return false
    }
    visitedBlocks.add(block)
    return block.fields.some(hasLocalizedField)
  }

  function hasLocalizedField(field: Field | Tab): boolean {
    if (!onlyDynamicEditors && 'localized' in field && field.localized) {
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
    if ('type' in field && field.type === 'richText') {
      if (!field.editor || typeof field.editor === 'function') {
        unresolvedEditors?.push(field)
      } else if (field.editor.getStoredSubFields) {
        references.add(field.editor)
      }
    }
    return false
  }

  if (fields.some(hasLocalizedField)) {
    return 'inline'
  }
  if (!references.size) {
    return false
  }
  let hasDynamicEditor = false
  let blocksBySlug: Map<string, Block> | undefined
  // New references discovered in a block or editor are also visited.
  for (const reference of references) {
    if (typeof reference === 'string') {
      if (!blocksBySlug) {
        blocksBySlug = new Map()
        for (const block of blocks ?? []) {
          blocksBySlug.set(block.slug, block)
        }
      }
      const block = blocksBySlug.get(reference)
      if (block && hasLocalizedBlockField(block)) {
        return 'referenced'
      }
    } else {
      // An adapter can expose stored fields whose schema is only known from a node.
      if (!reference.getSubFieldSchemas) {
        if (onlyDynamicEditors) {
          return 'dynamic'
        }
        hasDynamicEditor = true
        continue
      }
      for (const fields of reference.getSubFieldSchemas()) {
        if (fields.some(hasLocalizedField)) {
          return 'referenced'
        }
      }
    }
  }
  return hasDynamicEditor ? 'dynamic' : false
}
