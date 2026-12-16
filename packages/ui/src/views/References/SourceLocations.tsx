'use client'

import type { Payload } from 'payload'

import * as qs from 'qs-esm'
import React, { useEffect, useId, useRef, useState } from 'react'

import { Banner } from '../../elements/Banner/index.js'
import { Button } from '../../elements/Button/index.js'
import { Link } from '../../elements/Link/index.js'
import { Pill } from '../../elements/Pill/index.js'
import { Spinner } from '../../elements/Spinner/index.js'
import { usePayloadAPI } from '../../hooks/usePayloadAPI.js'
import { useTranslation } from '../../providers/Translation/index.js'

type Locations = Awaited<ReturnType<Payload['findReferenceOccurrences']>>
type Source = Parameters<Payload['findReferenceOccurrences']>[0]['source']
export type DrawerSelection = { field?: string; locale?: string; source: Source }
export type OpenSource = (selection: DrawerSelection) => React.MouseEventHandler<HTMLAnchorElement>

type LocationRow = Locations['docs'][number]
type LabeledLocation = { labels: string[]; row: LocationRow; schema: string[] }

function LocationGroup({
  children,
  label,
  level,
}: {
  children: React.ReactNode
  label: string
  level: number
}) {
  const headingID = useId()
  return (
    <li className="reference-view__field-group">
      <div
        aria-level={level}
        className="reference-view__field-heading"
        id={headingID}
        role="heading"
      >
        {label}
      </div>
      <ul aria-labelledby={headingID} className="reference-view__children">
        {children}
      </ul>
    </li>
  )
}

function FieldLocations({
  firstNewKey,
  firstNewLink,
  href,
  locations,
  openSource,
  source,
  sourceLocale,
}: {
  firstNewKey?: string
  firstNewLink: React.RefObject<HTMLAnchorElement | null>
  href: string
  locations: Locations['docs']
  openSource: OpenSource
  source: Source
  sourceLocale?: string
}) {
  const { t } = useTranslation()
  const rows = locations.map((row) => {
    const schema = row.schemaPath.split('.')
    return { labels: row.fieldLabels?.length ? row.fieldLabels : schema, row, schema }
  })

  function renderLocation({ depth, location }: { depth: number; location: LabeledLocation }) {
    const { labels, row } = location
    const { locale, locator, occurrenceKey, schemaPath, statuses } = row
    const drawerLocale = locale ?? sourceLocale
    const field = typeof locator.path[0] === 'string' ? locator.path[0] : undefined
    const fragment = locator.path.length === 1 && field ? `#field-${encodeURIComponent(field)}` : ''
    const arrayIndex = locator.path.find((segment) => typeof segment === 'number')
    const label =
      labels.slice(depth).join(' › ') ||
      (typeof arrayIndex === 'number' ? `${t('general:item')} ${arrayIndex + 1}` : labels.at(-1))
    const accessibleLabel = depth ? [...labels.slice(0, depth), label].join(' › ') : undefined
    return (
      <li className="reference-view__location" key={occurrenceKey}>
        <Link
          aria-haspopup="dialog"
          aria-label={accessibleLabel}
          className="reference-view__field"
          href={`${href}${qs.stringify({ locale: drawerLocale }, { addQueryPrefix: true })}${fragment}`}
          onClick={openSource({ field, locale: drawerLocale, source })}
          ref={occurrenceKey === firstNewKey ? firstNewLink : undefined}
          title={schemaPath}
        >
          {label}
        </Link>
        <div className="reference-view__metadata">
          {locale && <Pill size="small">{locale}</Pill>}
          {statuses.map((status) => (
            <Pill
              className="reference-view__status"
              key={status}
              pillStyle={status === 'published' ? 'success' : 'light'}
              size="small"
            >
              {t(status === 'draft' ? 'version:draft' : 'version:published')}
            </Pill>
          ))}
        </div>
      </li>
    )
  }

  // Fold only consecutive uses with a common parent. A single remaining path
  // stays on one line, and repeated paths share a heading at their point of divergence.
  function renderChildren({
    children,
    depth,
    level,
  }: {
    children: LabeledLocation[]
    depth: number
    level: number
  }): React.ReactNode[] {
    const items: React.ReactNode[] = []
    for (let index = 0; index < children.length;) {
      const first = children[index]!
      let end = index + 1
      while (first.labels.length > depth + 1 && end < children.length) {
        const next = children[end]!
        if (
          next.labels.length <= depth + 1 ||
          next.labels[depth] !== first.labels[depth] ||
          next.schema[depth] !== first.schema[depth]
        ) {
          break
        }
        end++
      }
      if (end === index + 1) {
        items.push(renderLocation({ depth, location: first }))
      } else {
        const group = children.slice(index, end)
        let common = depth + 1
        while (
          group.every(
            ({ labels, schema }) =>
              labels.length > common + 1 &&
              labels[common] === first.labels[common] &&
              schema[common] === first.schema[common],
          )
        ) {
          common++
        }
        items.push(
          <LocationGroup
            key={first.row.occurrenceKey}
            label={first.labels.slice(depth, common).join(' › ')}
            level={level}
          >
            {renderChildren({ children: group, depth: common, level: level + 1 })}
          </LocationGroup>,
        )
      }
      index = end
    }
    return items
  }

  if (rows.length === 1 && rows[0]!.labels.length === 1) {
    return renderLocation({ depth: 0, location: rows[0]! })
  }
  return (
    <LocationGroup label={rows[0]!.labels[0]!} level={3}>
      {renderChildren({ children: rows, depth: 1, level: 4 })}
    </LocationGroup>
  )
}

export function SourceLocations({
  endpoint,
  href,
  openSource,
  refreshKey,
  source,
  sourceLocale,
}: {
  endpoint: string
  href: string
  openSource: OpenSource
  refreshKey: number
  source: Source
  sourceLocale?: string
}) {
  const { t } = useTranslation()
  const sourceParams =
    source.type === 'collection'
      ? { sourceCollection: source.collection, sourceID: source.id, sourceType: 'collection' }
      : { sourceGlobal: source.global, sourceType: 'global' }
  const params = { ...sourceParams, limit: 20, ...(sourceLocale && { locale: sourceLocale }) }
  const [{ data, isError, isLoading }, { setParams }] = usePayloadAPI(endpoint, {
    initialParams: params,
    refreshKey,
  })
  const results: Locations = data
  const listID = useId()
  const [earlierPages, setEarlierPages] = useState<Locations['docs'][]>([])
  const requestedPage = earlierPages.length + 1
  const current = results.page === requestedPage ? results : undefined
  const byField = new Map<string, Locations['docs']>()
  let firstNewKey: string | undefined
  const seen = new Set<string>()
  for (const page of [...earlierPages, current?.docs ?? []]) {
    for (const row of page) {
      // A save between page requests can move an existing location onto the next page.
      const key = row.occurrenceKey.split('.')[0]!
      if (seen.has(key)) {
        continue
      }
      seen.add(key)
      if (requestedPage > 1 && page === current?.docs) {
        firstNewKey ??= row.occurrenceKey
      }
      const field = row.schemaPath.split('.')[0]!
      const group = byField.get(field)
      if (group) {
        group.push(row)
      } else {
        byField.set(field, [row])
      }
    }
  }
  const firstNewLink = useRef<HTMLAnchorElement>(null)
  const loadButton = useRef<HTMLButtonElement>(null)
  const focusNextPage = useRef(false)
  useEffect(() => {
    if (firstNewKey && focusNextPage.current) {
      focusNextPage.current = false
      if (
        document.activeElement === document.body ||
        document.activeElement === loadButton.current
      ) {
        firstNewLink.current?.focus()
      }
    }
  }, [firstNewKey])

  if (isLoading && !results.docs && !earlierPages.length) {
    return (
      <div role="status">
        <Spinner size="sm" />
      </div>
    )
  }

  return (
    <>
      <ul aria-busy={isLoading} className="reference-view__locations" id={listID}>
        {Array.from(byField, ([field, locations]) => (
          <FieldLocations
            firstNewKey={firstNewKey}
            firstNewLink={firstNewLink}
            href={href}
            key={field}
            locations={locations}
            openSource={openSource}
            source={source}
            sourceLocale={sourceLocale}
          />
        ))}
      </ul>
      {isError && (
        <div role="alert">
          <Banner type="danger">{t('error:unknown')}</Banner>
        </div>
      )}
      {!isError && (results.hasNextPage || (earlierPages.length > 0 && !current)) && (
        <Button
          aria-controls={listID}
          buttonStyle="secondary"
          disabled={!current || isLoading}
          onClick={() => {
            if (!current?.nextPage) {
              return
            }
            focusNextPage.current = document.activeElement === loadButton.current
            setEarlierPages([...earlierPages, current.docs])
            setParams({ ...params, page: current.nextPage })
          }}
          ref={loadButton}
          size="medium"
          type="button"
        >
          {t(isLoading ? 'general:loading' : 'general:loadMore')}
        </Button>
      )}
    </>
  )
}
