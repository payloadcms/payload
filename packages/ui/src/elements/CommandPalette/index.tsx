'use client'
import { Modal, useModal } from '@faceless-ui/modal'
import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'

import type { LabelSegment } from './highlightLabel.js'
import type { CommandPaletteAction } from './types.js'

import { useHotkey } from '../../hooks/useHotkey.js'
import { useAuth } from '../../providers/Auth/index.js'
import { useConfig } from '../../providers/Config/index.js'
import { useEntityVisibility } from '../../providers/EntityVisibility/index.js'
import { useRouter } from '../../providers/RouterAdapter/index.js'
import { useTranslation } from '../../providers/Translation/index.js'
import { buildActions } from './buildActions.js'
import { filterActions } from './filterActions.js'
import { splitLabelByMatches } from './highlightLabel.js'
import './index.css'

export const commandPaletteSlug = 'command-palette'
const baseClass = 'cmd-palette'

const cmdKKeyCodes = ['k']
const focusTrapOptions = { isolateSubtrees: true }
const optionId = (action: CommandPaletteAction) => `${baseClass}-option-${action.id}`

export const CommandPalette: React.FC = () => {
  const { closeModal, modalState, openModal } = useModal()
  const router = useRouter()
  const { i18n, t } = useTranslation()
  const { permissions } = useAuth()
  const { visibleEntities } = useEntityVisibility()
  const {
    config: {
      collections,
      globals,
      routes: { admin: adminRoute },
    },
  } = useConfig()

  const isOpen = Boolean(modalState[commandPaletteSlug]?.isOpen)

  const [search, setSearch] = useState('')
  const [rawActiveIndex, setActiveIndex] = useState(0)
  const inputRef = useRef<HTMLInputElement>(null)

  const listboxId = useId()

  const open = useCallback(
    (event: KeyboardEvent) => {
      event.preventDefault()
      openModal(commandPaletteSlug)
    },
    [openModal],
  )

  // Open at edit depth 1 (top level). Re-press while open is handled inside onKeyDown.
  useHotkey({ cmdCtrlKey: true, editDepth: 1, keyCodes: cmdKKeyCodes }, open)

  const groups = useMemo(
    () => buildActions({ adminRoute, collections, globals, i18n, permissions, visibleEntities }),
    [adminRoute, collections, globals, i18n, permissions, visibleEntities],
  )

  const filteredGroups = useMemo(() => filterActions(groups, search), [groups, search])

  const flatActions = useMemo(
    () => filteredGroups.flatMap((group) => group.actions),
    [filteredGroups],
  )

  // Clamp at read time so a shrinking result set can't leave a stale selection
  // pointing past the end of the list (avoids a setState-in-effect round-trip).
  const activeIndex = Math.min(rawActiveIndex, Math.max(0, flatActions.length - 1))
  const activeAction = flatActions[activeIndex]
  const activeOptionId = activeAction ? optionId(activeAction) : null

  // Reset state whenever the palette opens, and focus the input.
  useEffect(() => {
    if (isOpen) {
      setSearch('')
      setActiveIndex(0)
      requestAnimationFrame(() => inputRef.current?.focus())
    }
  }, [isOpen])

  // Scroll the selected option into view when the selection itself changes
  // (keyed on the option id, not the array, so typing/hover don't re-trigger it).
  // When the option is the first in its group, scroll its group label into view instead:
  // the label sits directly above the option, so aligning the option to the top edge would
  // clip the header (e.g. "Favorites" vanishing after scrolling down then back up).
  useEffect(() => {
    const optionEl = activeOptionId ? document.getElementById(activeOptionId) : null
    if (!optionEl) {
      return
    }
    const previous = optionEl.previousElementSibling
    const target = previous?.classList.contains(`${baseClass}__group-label`) ? previous : optionEl
    target.scrollIntoView({ block: 'nearest' })
  }, [activeOptionId])

  const close = useCallback(() => closeModal(commandPaletteSlug), [closeModal])

  const onBackdropClick = useCallback(
    (event: React.MouseEvent) => {
      // Only close when the click lands on the backdrop itself, not the panel or its children.
      if (event.target === event.currentTarget) {
        close()
      }
    },
    [close],
  )

  const runAction = useCallback(
    (action: CommandPaletteAction | undefined, intent: 'create' | 'navigate') => {
      if (!action) {
        return
      }
      const href = intent === 'create' ? action.createHref : action.href
      if (!href) {
        return
      }
      close()
      router.push(href)
    },
    [close, router],
  )

  const onKeyDown = useCallback(
    (event: React.KeyboardEvent) => {
      const isCmdCtrl = event.metaKey || event.ctrlKey

      if (event.key === 'Escape' || (isCmdCtrl && event.key.toLowerCase() === 'k')) {
        event.preventDefault()
        close()
        return
      }
      if (event.key === 'ArrowDown') {
        event.preventDefault()
        setActiveIndex((current) => Math.min(current + 1, flatActions.length - 1))
        return
      }
      if (event.key === 'ArrowUp') {
        event.preventDefault()
        setActiveIndex((current) => Math.max(current - 1, 0))
        return
      }
      if (event.key === 'Enter') {
        event.preventDefault()
        runAction(activeAction, isCmdCtrl ? 'create' : 'navigate')
      }
    },
    [activeAction, close, flatActions.length, runAction],
  )

  if (!isOpen) {
    return null
  }

  const hasResults = flatActions.length > 0

  return (
    <Modal
      className={baseClass}
      focusTrapOptions={focusTrapOptions}
      onClick={onBackdropClick}
      slug={commandPaletteSlug}
    >
      {/* eslint-disable-next-line jsx-a11y/no-static-element-interactions -- keyboard handling is delegated to the input (combobox pattern) */}
      <div className={`${baseClass}__inner`} onKeyDown={onKeyDown}>
        <input
          aria-activedescendant={activeOptionId ?? undefined}
          aria-controls={listboxId}
          aria-expanded={isOpen}
          aria-label={t('commandPalette:title')}
          autoComplete="off"
          className={`${baseClass}__input`}
          onChange={(event) => {
            setSearch(event.target.value)
            setActiveIndex(0)
          }}
          placeholder={t('commandPalette:placeholder')}
          ref={inputRef}
          role="combobox"
          spellCheck={false}
          type="text"
          value={search}
        />

        <div
          aria-label={t('commandPalette:title')}
          className={`${baseClass}__results`}
          id={listboxId}
          role="listbox"
        >
          {filteredGroups.map((group, groupIndex) => {
            // Offset of this group's first action within the flat list, so hover can
            // map a row back to its flat index without a lookup table.
            const groupOffset = filteredGroups
              .slice(0, groupIndex)
              .reduce((total, prior) => total + prior.actions.length, 0)

            return (
              <div
                aria-label={group.label}
                className={`${baseClass}__group`}
                key={group.label}
                role="group"
              >
                <div aria-hidden="true" className={`${baseClass}__group-label`}>
                  {group.label}
                </div>
                {group.actions.map((action, actionIndex) => {
                  const flatIndex = groupOffset + actionIndex
                  const isActive = action === activeAction
                  return (
                    // eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/interactive-supports-focus -- keyboard events are handled by the combobox input; focus stays in the input per ARIA combobox pattern
                    <div
                      aria-selected={isActive}
                      className={[
                        `${baseClass}__option`,
                        isActive && `${baseClass}__option--active`,
                      ]
                        .filter(Boolean)
                        .join(' ')}
                      id={optionId(action)}
                      key={action.id}
                      onClick={() => runAction(action, 'navigate')}
                      onMouseMove={() => setActiveIndex(flatIndex)}
                      role="option"
                    >
                      <span className={`${baseClass}__option-label`}>
                        {splitLabelByMatches(action.label, action.matchIndices).map(
                          (segment: LabelSegment, i: number) =>
                            segment.isMatch ? (
                              <strong className={`${baseClass}__option-match`} key={i}>
                                {segment.text}
                              </strong>
                            ) : (
                              segment.text
                            ),
                        )}
                      </span>
                    </div>
                  )
                })}
              </div>
            )
          })}

          {!hasResults ? (
            <div aria-live="polite" className={`${baseClass}__empty`} role="status">
              {t('commandPalette:noResults')}
            </div>
          ) : null}
        </div>

        {activeAction ? (
          <div className={`${baseClass}__footer`}>
            <button
              className={`${baseClass}__hint ${baseClass}__hint--primary`}
              onClick={() => runAction(activeAction, 'navigate')}
              type="button"
            >
              {t('commandPalette:hintSelect')}
              <kbd className={`${baseClass}__key`}>↵</kbd>
            </button>
            {activeAction.createHref ? (
              <button
                className={`${baseClass}__hint`}
                onClick={() => runAction(activeAction, 'create')}
                type="button"
              >
                {t('commandPalette:hintCreate')}
                <span className={`${baseClass}__keys`}>
                  <kbd className={`${baseClass}__key`}>⌘</kbd>
                  <kbd className={`${baseClass}__key`}>↵</kbd>
                </span>
              </button>
            ) : null}
          </div>
        ) : null}
      </div>
    </Modal>
  )
}
