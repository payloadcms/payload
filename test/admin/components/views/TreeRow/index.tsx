'use client'

import type { TreeRowLayout } from '@payloadcms/ui'

import { getTranslation } from '@payloadcms/translations'
import { Button, TreeRow, useTranslation } from '@payloadcms/ui'
import React, { useEffect, useRef, useState } from 'react'

import './index.css'

const labels = {
  child: { en: 'Child document' },
  connected: { en: 'Connected tree' },
  customToggle: { en: 'Custom toggle' },
  floating: { en: 'Floating tree' },
  nextChild: { en: 'Next child document' },
  parent: { en: 'Parent document' },
  pending: { en: 'Pending' },
  wideToggle: { en: 'Wide toggle slot' },
}

function Example({ layout }: { layout: TreeRowLayout }) {
  const { i18n, t } = useTranslation()
  const [isExpanded, setIsExpanded] = useState(false)
  const [isPending, setIsPending] = useState(false)
  const [customToggle, setCustomToggle] = useState(false)
  const [wideToggle, setWideToggle] = useState(false)
  const [hasMore, setHasMore] = useState(true)
  const nextChild = useRef<HTMLSpanElement>(null)
  useEffect(() => {
    if (!hasMore) {
      nextChild.current?.focus()
    }
  }, [hasMore])
  const parentLabel = getTranslation(labels.parent, i18n)
  const positionProps = ({ depth, isLast }: { depth: number; isLast: boolean }) =>
    layout === 'floating'
      ? { depth, layout }
      : {
          layout,
          position: {
            ancestorContinues: [],
            indent: depth,
            isLastRendered: isLast,
            isLastSibling: isLast,
          },
        }

  return (
    <section
      aria-label={getTranslation(labels[layout], i18n)}
      style={
        { '--tree-toggle-width': wideToggle ? 'var(--spacer-5)' : undefined } as React.CSSProperties
      }
    >
      <h2>{getTranslation(labels[layout], i18n)}</h2>
      <label>
        <input
          aria-label={getTranslation(labels.customToggle, i18n)}
          checked={customToggle}
          onChange={(event) => setCustomToggle(event.target.checked)}
          type="checkbox"
        />
        {getTranslation(labels.customToggle, i18n)}
      </label>
      <label>
        <input
          aria-label={getTranslation(labels.wideToggle, i18n)}
          checked={wideToggle}
          onChange={(event) => setWideToggle(event.target.checked)}
          type="checkbox"
        />
        {getTranslation(labels.wideToggle, i18n)}
      </label>
      <label>
        <input
          aria-label={getTranslation(labels.pending, i18n)}
          checked={isPending}
          onChange={(event) => setIsPending(event.target.checked)}
          type="checkbox"
        />
        {getTranslation(labels.pending, i18n)}
      </label>
      <ul>
        <li>
          <div className="tree-row-test__row">
            <TreeRow
              {...positionProps({ depth: 0, isLast: !isExpanded })}
              hasChildren
              isExpanded={isExpanded}
              isPending={isPending}
              onToggle={() => setIsExpanded((value) => !value)}
              renderToggle={
                customToggle
                  ? (props) => <Button {...props} buttonStyle="secondary" margin={false} />
                  : undefined
              }
              toggleLabel={`${t(isExpanded ? 'general:collapse' : 'general:expand')}: ${parentLabel}`}
            >
              <span>{parentLabel}</span>
            </TreeRow>
          </div>
          {isExpanded && (
            <ul>
              <li className="tree-row-test__row">
                <TreeRow {...positionProps({ depth: 1, isLast: false })}>
                  <span>{getTranslation(labels.child, i18n)}</span>
                </TreeRow>
              </li>
              <li className="tree-row-test__row">
                <TreeRow
                  {...positionProps({ depth: 1, isLast: true })}
                  variant={hasMore ? 'continuation' : 'default'}
                >
                  {hasMore ? (
                    <Button buttonStyle="ghost" margin={false} onClick={() => setHasMore(false)}>
                      {t('general:loadMore')}
                    </Button>
                  ) : (
                    <span ref={nextChild} tabIndex={-1}>
                      {getTranslation(labels.nextChild, i18n)}
                    </span>
                  )}
                </TreeRow>
              </li>
            </ul>
          )}
        </li>
      </ul>
    </section>
  )
}

export function TreeRowTest() {
  return (
    <main className="tree-row-test">
      <Example layout="connected" />
      <Example layout="floating" />
    </main>
  )
}
