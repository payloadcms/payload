'use client'
import type { ParagraphNode } from 'lexical'

import { useLexicalComposerContext } from '@lexical/react/LexicalComposerContext.js'
import { Popup, PopupList, useTranslation } from '@payloadcms/ui'
import { $createParagraphNode, $getNodeByKey, $getRoot, $isDecoratorNode } from 'lexical'
import { useEffect, useRef, useState } from 'react'
import * as React from 'react'
import { createPortal } from 'react-dom'

import { useEditorConfigContext } from '../../../config/client/EditorConfigProvider.js'
import { ENABLE_SLASH_MENU_COMMAND } from '../../SlashMenu/LexicalTypeaheadMenuPlugin/index.js'
import { $moveBlock } from '../DraggableBlockPlugin/moveBlock.js'
import { setHandlePosition } from '../utils/setHandlePosition.js'
import './index.css'

type Line = { key: string; label: string }

const focusableSelector =
  'button, input, textarea, select, a[href], summary, iframe, audio[controls], video[controls], [tabindex], [contenteditable="true"]'

export function KeyboardLineControls({ anchorElem }: { anchorElem: HTMLElement }) {
  const [editor] = useLexicalComposerContext()
  const { editorConfig } = useEditorConfigContext()
  const { t } = useTranslation()
  const [lines, setLines] = useState<Line[]>([])
  const controlsRef = useRef(new Map<string, HTMLDivElement>())
  const canMove = !editorConfig.admin?.hideDraggableBlockElement
  const canAdd = !editorConfig.admin?.hideAddBlockButton

  useEffect(() => {
    let frame = 0
    const positionControls = () => {
      for (const [key, controls] of controlsRef.current) {
        setHandlePosition(editor.getElementByKey(key), controls, anchorElem)
      }
    }
    const updateLines = () => {
      const nextLines = editor.getEditorState().read(() =>
        $getRoot()
          .getChildren()
          .flatMap((node, index) => {
            if ($isDecoratorNode(node) && node.getType() !== 'horizontalrule') {
              return []
            }
            const element = editor.getElementByKey(node.getKey())

            if (!element || element.hasAttribute('data-lexical-decorator-boundary')) {
              return []
            }
            return [
              {
                key: node.getKey(),
                label:
                  node.getTextContent().trim().slice(0, 100) || `${t('general:item')} ${index + 1}`,
              },
            ]
          }),
      )

      setLines((previous) =>
        JSON.stringify(previous) === JSON.stringify(nextLines) ? previous : nextLines,
      )
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(positionControls)
    }
    const unregisterRoot = editor.registerRootListener(updateLines)
    const unregisterUpdate = editor.registerUpdateListener(updateLines)
    const resizeObserver = new ResizeObserver(positionControls)

    resizeObserver.observe(anchorElem)
    updateLines()

    return () => {
      unregisterRoot()
      unregisterUpdate()
      resizeObserver.disconnect()
      cancelAnimationFrame(frame)
    }
  }, [anchorElem, editor, t])

  useEffect(() => {
    let isPointerInteraction = false
    let pointerFrame = 0
    let shouldNavigateControls = false
    let shouldExitEditor = false
    const onKeyboardInput = () => {
      isPointerInteraction = false
    }
    const onPointerDown = () => {
      isPointerInteraction = true
      shouldNavigateControls = false
      shouldExitEditor = false
      cancelAnimationFrame(pointerFrame)
      pointerFrame = requestAnimationFrame(() => {
        isPointerInteraction = false
      })
    }
    const onFocusIn = (event: FocusEvent) => {
      shouldExitEditor = false
      if (event.target === editor.getRootElement()) {
        shouldNavigateControls = !isPointerInteraction
      }
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (
        event.defaultPrevented ||
        (event.key === 'Tab' &&
          event.eventPhase === Event.CAPTURING_PHASE &&
          event.target instanceof HTMLElement &&
          event.target.matches('[role="combobox"]'))
      ) {
        return
      }
      if (event.key === 'Escape' && !(event.target as HTMLElement).closest('[role="menu"]')) {
        // Closing an embedded select keeps focus in place, so retain the editor's Tab order.
        if (
          event.target instanceof HTMLElement &&
          event.target.closest('[role="combobox"][aria-expanded="true"]')
        ) {
          shouldExitEditor = false
          return
        }
        shouldExitEditor = true
        shouldNavigateControls = false
        return
      }
      if (event.key === 'Tab' && shouldExitEditor) {
        shouldExitEditor = false
        return
      }
      if (
        event.target === editor.getRootElement() &&
        event.key !== 'Tab' &&
        event.key !== 'Shift'
      ) {
        shouldNavigateControls = false
      }
      if (event.key !== 'Tab' || event.altKey || event.ctrlKey || event.metaKey) {
        return
      }
      const root = editor.getRootElement()
      const active = document.activeElement

      if (!root || !(active instanceof HTMLElement) || active.closest('[role="menu"]')) {
        return
      }
      // Once typing or placing a caret, retain Lexical's Tab indentation and Escape-to-exit.
      if (active === root && !shouldNavigateControls) {
        return
      }
      const lineControls = active.closest<HTMLElement>('[data-lexical-line-controls]')

      if (!root.contains(active) && (!lineControls || !anchorElem.contains(lineControls))) {
        return
      }
      const nestedRoot = active.closest('[contenteditable="true"]')

      if (nestedRoot && nestedRoot !== root) {
        return
      }
      const nodeElements = editor.getEditorState().read(() =>
        $getRoot()
          .getChildrenKeys()
          .map((key) => ({ element: editor.getElementByKey(key), key })),
      )
      const targets = Array.from(anchorElem.querySelectorAll<HTMLElement>(focusableSelector))
        .filter(
          (element) =>
            element !== root &&
            isFocusable({ element }) &&
            (root.contains(element) || element.closest('[data-lexical-line-controls]')),
        )
        .map((element) => {
          const key = element.closest<HTMLElement>('[data-lexical-line-controls]')?.dataset
            .lexicalLineControls
          const index = nodeElements.findIndex((node) =>
            key ? node.key === key : node.element?.contains(element),
          )

          return { element, index }
        })
        .filter((target) => target.index >= 0)
        .sort((a, b) => a.index - b.index)
        .map((target) => target.element)
      const currentIndex = active === root ? -1 : targets.indexOf(active)

      if (active !== root && currentIndex === -1) {
        return
      }
      let next: HTMLElement | undefined = targets[currentIndex + (event.shiftKey ? -1 : 1)]

      if (event.shiftKey && currentIndex === 0) {
        next = root
      } else if (!next && !event.shiftKey) {
        const field = anchorElem.closest('.rich-text-lexical') || anchorElem
        const scope = field.closest('[role="dialog"]') || document

        next =
          Array.from(field.querySelectorAll<HTMLElement>(focusableSelector)).find(
            (element) =>
              !anchorElem.contains(element) &&
              isFocusable({ element }) &&
              Boolean(
                anchorElem.compareDocumentPosition(element) & Node.DOCUMENT_POSITION_FOLLOWING,
              ),
          ) ||
          Array.from(scope.querySelectorAll<HTMLElement>(focusableSelector)).find(
            (element) =>
              !field.contains(element) &&
              isFocusable({ element }) &&
              Boolean(field.compareDocumentPosition(element) & Node.DOCUMENT_POSITION_FOLLOWING),
          )
      }
      if (next) {
        event.preventDefault()
        event.stopPropagation()
        next.focus()
      }
    }
    const onFieldKeyDown = (event: KeyboardEvent) => {
      if (
        event.key === 'Tab' &&
        event.target instanceof HTMLElement &&
        event.target.matches('[role="combobox"]')
      ) {
        onKeyDown(event)
      }
    }

    document.addEventListener('keydown', onKeyboardInput, true)
    anchorElem.addEventListener('pointerdown', onPointerDown, true)
    anchorElem.addEventListener('focusin', onFocusIn)
    anchorElem.addEventListener('keydown', onKeyDown, true)
    // Let embedded comboboxes handle Tab before applying the editor's navigation order.
    document.addEventListener('keydown', onFieldKeyDown)
    return () => {
      cancelAnimationFrame(pointerFrame)
      document.removeEventListener('keydown', onKeyboardInput, true)
      anchorElem.removeEventListener('pointerdown', onPointerDown, true)
      anchorElem.removeEventListener('focusin', onFocusIn)
      anchorElem.removeEventListener('keydown', onKeyDown, true)
      document.removeEventListener('keydown', onFieldKeyDown)
    }
  }, [anchorElem, editor])

  const moveLine = ({ direction, key }: { direction: -1 | 1; key: string }) => {
    editor.update(() => {
      const node = $getNodeByKey(key)

      if (node) {
        $moveBlock({ direction, node })
      }
    })
  }
  const addAfterLine = ({ key }: { key: string }) => {
    let paragraph: ParagraphNode | undefined

    editor.update(
      () => {
        const node = $getNodeByKey(key)

        if (node) {
          paragraph = $createParagraphNode()
          node.insertAfter(paragraph)
          paragraph.select()
        }
      },
      {
        onUpdate: () =>
          requestAnimationFrame(() => {
            editor.focus(() => {
              if (paragraph) {
                editor.dispatchCommand(ENABLE_SLASH_MENU_COMMAND, { node: paragraph })
              }
            })
          }),
      },
    )
  }

  if (!canMove && !canAdd) {
    return null
  }

  return createPortal(
    <>
      {lines.map((line) => (
        <div
          className="keyboard-line-controls"
          data-action-count={Number(canMove) + Number(canAdd)}
          data-lexical-line-controls={line.key}
          key={line.key}
          ref={(element) => {
            if (element) {
              controlsRef.current.set(line.key, element)
              setHandlePosition(editor.getElementByKey(line.key), element, anchorElem)
            } else {
              controlsRef.current.delete(line.key)
            }
          }}
        >
          <div className="keyboard-line-controls__actions">
            {canMove && (
              <Popup
                horizontalAlign="left"
                popupType="menu"
                render={({ close }) => (
                  <PopupList.ButtonGroup>
                    {([-1, 1] as const).map((direction) => (
                      <PopupList.Button
                        key={direction}
                        onClick={() => {
                          moveLine({ direction, key: line.key })
                          close()
                        }}
                      >
                        {t(direction === -1 ? 'general:moveUp' : 'general:moveDown')}
                      </PopupList.Button>
                    ))}
                  </PopupList.ButtonGroup>
                )}
                renderButton={({ active: _active, ...buttonProps }) => (
                  <button
                    {...buttonProps}
                    aria-label={`${t('general:dragToMove')}: ${line.label}`}
                    className="keyboard-line-controls__button keyboard-line-controls__move"
                    type="button"
                  >
                    <span aria-hidden="true" />
                  </button>
                )}
              />
            )}
            {canAdd && (
              <button
                aria-label={`${t('fields:addNew')}: ${line.label}`}
                className="keyboard-line-controls__button keyboard-line-controls__add"
                onClick={() => addAfterLine({ key: line.key })}
                type="button"
              >
                <span aria-hidden="true" />
              </button>
            )}
          </div>
        </div>
      ))}
    </>,
    anchorElem,
  )
}

function isFocusable({ element }: { element: HTMLElement }) {
  return (
    element.tabIndex >= 0 &&
    !element.matches(':disabled') &&
    element.getClientRects().length > 0 &&
    getComputedStyle(element).visibility !== 'hidden'
  )
}
