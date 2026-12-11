import type { Transformer } from '@lexical/markdown'
import type { LexicalNode } from 'lexical'

import {
  $getSelection,
  $isElementNode,
  $isLineBreakNode,
  $isParagraphNode,
  $isTabNode,
  $isTextNode,
  $setSelection,
} from 'lexical'
import { generateObjectIdHex } from 'payload/shared'

import { $generateNodesFromMarkdownString } from '../../../../lexical/utils/markdown/convertFromMarkdownString.js'
import { $isServerBlockNode } from '../../../blocks/server/nodes/BlocksNode.js'
import { $isServerInlineBlockNode } from '../../../blocks/server/nodes/InlineBlocksNode.js'

const fenceLineRegExp = /^[ \t]*```/

/**
 * Whether the node is a paragraph of unformatted text, which is what text without any Markdown syntax parses to.
 */
function $isPlainTextParagraph(node: LexicalNode): boolean {
  return (
    $isParagraphNode(node) &&
    node.getFormatType() === '' &&
    node.getIndent() === 0 &&
    node
      .getChildren()
      .every(
        (child) =>
          $isLineBreakNode(child) ||
          (($isTabNode(child) || ($isTextNode(child) && child.getType() === 'text')) &&
            child.getFormat() === 0 &&
            child.getStyle() === ''),
      )
  )
}

/**
 * Whether the text holds a code fence that no transformer turns into code. Without one, the lines inside the
 * fence would be parsed as Markdown, turning a `# comment` into a heading.
 */
function hasUnclaimedCodeFence({
  markdown,
  transformers,
}: {
  markdown: string
  transformers: Array<Transformer>
}): boolean {
  // While inside a fence a transformer claimed, the pattern that closes it.
  let fenceEnd: null | RegExp = null

  for (const line of markdown.split('\n')) {
    if (fenceEnd) {
      if (line.match(fenceEnd)) {
        fenceEnd = null
      }
      continue
    }
    if (!line.match(fenceLineRegExp)) {
      continue
    }

    // A text-match transformer, as inline blocks register, claims a fence that opens and closes on this line.
    if (
      transformers.some(
        (transformer) =>
          transformer.type === 'text-match' &&
          transformer.importRegExp &&
          line.match(transformer.importRegExp),
      )
    ) {
      continue
    }

    // A multiline-element transformer claims a fence that may span lines.
    const transformer = transformers.find(
      (transformer) =>
        transformer.type === 'multiline-element' && line.match(transformer.regExpStart) !== null,
    )
    const startMatch =
      transformer?.type === 'multiline-element' ? line.match(transformer.regExpStart) : null
    if (transformer?.type !== 'multiline-element' || !startMatch) {
      return true
    }

    const { regExpEnd } = transformer
    const end = (regExpEnd instanceof RegExp ? regExpEnd : regExpEnd?.regExp) ?? fenceLineRegExp
    const restOfLine = line.slice((startMatch.index ?? 0) + startMatch[0].length)
    // A fence that opens and closes on the same line leaves nothing to skip.
    if (!restOfLine.match(end)) {
      fenceEnd = end
    }
  }

  return false
}

/**
 * Pasting the same Markdown twice must not create blocks with the same id, so blocks get new ids, as they do
 * when copied within the editor.
 */
function $giveBlocksNewIds(nodes: LexicalNode[]): void {
  for (const node of nodes) {
    if ($isServerBlockNode(node) || $isServerInlineBlockNode(node)) {
      node.setFields({ ...node.getFields(), id: generateObjectIdHex() }, true)
    } else if ($isElementNode(node)) {
      $giveBlocksNewIds(node.getChildren())
    }
  }
}

/**
 * Generates the nodes a Markdown paste inserts. Returns null when the paste is better left to the default
 * paste handling:
 * - the text holds no Markdown, so pasting it as plain text keeps the formatting at the cursor;
 * - the text holds a code fence that no enabled feature converts, so its lines are not parsed as Markdown;
 * - a transformer throws on it, for example a block's `jsx.import` on malformed props, so the paste is not lost.
 */
export function $generateMarkdownPasteNodes({
  markdown,
  transformers,
}: {
  markdown: string
  transformers: Array<Transformer>
}): LexicalNode[] | null {
  if (hasUnclaimedCodeFence({ markdown, transformers })) {
    return null
  }

  // Nodes are generated detached from the document, but some transformers move the selection while building
  // them (the table transformer selects the table it creates). Generate without a selection and restore it
  // afterwards, so both the insert and the default paste after a failure see the selection the user made.
  const selection = $getSelection()?.clone() ?? null
  $setSelection(null)

  let nodes: LexicalNode[]
  try {
    nodes = $generateNodesFromMarkdownString({ markdown, transformers })
  } catch {
    return null
  } finally {
    $setSelection(selection)
  }

  if (nodes.every($isPlainTextParagraph)) {
    return null
  }

  $giveBlocksNewIds(nodes)
  return nodes
}
