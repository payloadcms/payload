'use client'
import type { RangeSelection } from 'lexical'

import { $insertGeneratedNodes } from '@lexical/clipboard'
import { useLexicalComposerContext } from '@lexical/react/LexicalComposerContext.js'
import { mergeRegister, objectKlassEquals } from '@lexical/utils'
import {
  $addUpdateTag,
  $findMatchingParent,
  $getSelection,
  $isEventFromEmbeddedInput,
  $isRangeSelection,
  $isTextNode,
  COMMAND_PRIORITY_LOW,
  PASTE_COMMAND,
  PASTE_TAG,
} from 'lexical'
import { useEffect } from 'react'

import type { PluginComponent } from '../../../typesClient.js'

import { useEditorConfigContext } from '../../../../lexical/config/client/EditorConfigProvider.js'
import { validateUrl } from '../../../../lexical/utils/url.js'
import { $generateMarkdownPasteNodes } from './generateMarkdownPasteNodes.js'

/**
 * Text pasted into code stays literal. Payload's code block edits its code in its own input, so pastes there
 * are already excluded as embedded-input events; this covers inline code and Lexical `code` nodes.
 */
function $isSelectionInCode(selection: RangeSelection): boolean {
  if (selection.hasFormat('code')) {
    return true
  }

  return [selection.anchor, selection.focus].some((point) => {
    const node = point.getNode()
    return (
      ($isTextNode(node) && node.hasFormat('code')) ||
      $findMatchingParent(node, (parent) => parent.getType() === 'code') !== null
    )
  })
}

/**
 * Converts plain-text pastes from Markdown. Registered at low priority, like the link and upload paste handlers,
 * and steps aside for the pastes they handle (single URLs and files), so the order between them does not matter.
 * Everything else falls through to the default rich text paste handling, as does the paste-as-plain-text shortcut
 * (Cmd/Ctrl+Shift+V), so text that merely looks like Markdown can still be pasted literally. Shift on its own does
 * not count: Shift+Insert is the ordinary paste shortcut on Windows and Linux.
 */
export const MarkdownPastePlugin: PluginComponent = () => {
  const [editor] = useLexicalComposerContext()
  const { editorConfig } = useEditorConfigContext()
  const transformers = editorConfig.features.markdownTransformers

  useEffect(() => {
    // Paste events do not say which modifiers were held, so remember them from the key events around them.
    let isPlainTextShortcutHeld = false
    const onKey = (event: KeyboardEvent) => {
      isPlainTextShortcutHeld = event.shiftKey && (event.ctrlKey || event.metaKey)
    }
    const onBlur = () => {
      isPlainTextShortcutHeld = false
    }

    return mergeRegister(
      editor.registerRootListener((rootElement, prevRootElement) => {
        prevRootElement?.removeEventListener('keydown', onKey)
        prevRootElement?.removeEventListener('keyup', onKey)
        prevRootElement?.removeEventListener('blur', onBlur)
        rootElement?.addEventListener('keydown', onKey)
        rootElement?.addEventListener('keyup', onKey)
        rootElement?.addEventListener('blur', onBlur)
      }),
      editor.registerCommand(
        PASTE_COMMAND,
        (event) => {
          if (
            isPlainTextShortcutHeld ||
            !objectKlassEquals(event, ClipboardEvent) ||
            $isEventFromEmbeddedInput(event)
          ) {
            return false
          }

          const clipboardData = event.clipboardData
          if (
            !clipboardData ||
            clipboardData.files.length > 0 ||
            !clipboardData.types.includes('text/plain') ||
            clipboardData.types.includes('text/html') ||
            clipboardData.types.includes('application/x-lexical-editor')
          ) {
            return false
          }

          // Windows clipboards use CRLF line endings, which markdown parsing (fences, for one) does not expect.
          const markdown = clipboardData.getData('text/plain').replace(/\r\n?/g, '\n')
          if (!markdown || validateUrl(markdown)) {
            return false
          }

          const selection = $getSelection()
          if (!$isRangeSelection(selection) || $isSelectionInCode(selection)) {
            return false
          }

          const nodes = $generateMarkdownPasteNodes({ markdown, transformers })
          // Generating restores the selection as a copy, so insert at the selection that is now active.
          const insertSelection = $getSelection()
          if (!nodes || !$isRangeSelection(insertSelection)) {
            return false
          }

          event.preventDefault()
          // PASTE_TAG makes the paste its own undo entry, as with Lexical's own paste handling.
          $addUpdateTag(PASTE_TAG)
          $insertGeneratedNodes(editor, nodes, insertSelection)
          return true
        },
        COMMAND_PRIORITY_LOW,
      ),
    )
  }, [editor, transformers])

  return null
}
