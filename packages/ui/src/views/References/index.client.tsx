'use client'

import type { CollectionSlug, Payload } from 'payload'

import { getTranslation } from '@payloadcms/translations'
import { formatAdminURL } from 'payload/shared'
import * as qs from 'qs-esm'
import React, { useCallback, useId, useState } from 'react'

import type { DrawerSelection, OpenSource } from './SourceLocations.js'

import { Banner } from '../../elements/Banner/index.js'
import { Collapsible } from '../../elements/Collapsible/index.js'
import { DocumentDrawer } from '../../elements/DocumentDrawer/index.js'
import { Gutter } from '../../elements/Gutter/index.js'
import { Link } from '../../elements/Link/index.js'
import { useModal } from '../../elements/Modal/index.js'
import { NoListResults } from '../../elements/NoListResults/index.js'
import { SimplePagination } from '../../elements/Pagination/SimplePagination/index.js'
import { Pill } from '../../elements/Pill/index.js'
import { Spinner } from '../../elements/Spinner/index.js'
import { SelectInput } from '../../fields/Select/Input.js'
import { usePayloadAPI } from '../../hooks/usePayloadAPI.js'
import { DocumentIcon } from '../../icons/Document/index.js'
import { useConfig } from '../../providers/Config/index.js'
import { useDocumentInfo } from '../../providers/DocumentInfo/index.js'
import { useLocale } from '../../providers/Locale/index.js'
import { PageLocaleProvider } from '../../providers/PageLocale/index.js'
import { useTranslation } from '../../providers/Translation/index.js'
import { SetDocumentStepNav } from '../Edit/SetDocumentStepNav/index.js'
import { SourceLocations } from './SourceLocations.js'
import './index.css'

type Groups = Awaited<ReturnType<Payload['findReferences']>>
type Group = Groups['docs'][number]

function SourceGroup({
  endpoint,
  group,
  openSource,
  refreshKey,
}: {
  endpoint: string
  group: Group
  openSource: OpenSource
  refreshKey: number
}) {
  const [collapsed, setCollapsed] = useState(true)
  const [selectedCode, setSelectedCode] = useState<string>()
  const pageLocale = useLocale()
  const selectID = useId()
  const {
    config: {
      localization,
      routes: { admin },
    },
    getEntityConfig,
  } = useConfig()
  const { i18n, t } = useTranslation()
  const { source } = group
  const localized = group.locales?.filter(({ localizedCount }) => localizedCount > 0)
  const available = localized?.length ? localized : (group.locales ?? [])
  const selectedLocale =
    available.find(({ code }) => code === selectedCode) ??
    available.find(({ code }) => code === pageLocale?.code) ??
    available[0]
  const localeOptions = available.map(({ code, count }) => {
    const localeConfig = localization && localization.locales.find((locale) => locale.code === code)
    const label = localeConfig ? getTranslation(localeConfig.label, i18n) : code
    return {
      label: `${label} (${t('general:referenceLocations', { count })})`,
      localeLabel: label,
      value: code,
    }
  })
  const sourceQuery = qs.stringify({ locale: selectedLocale?.code }, { addQueryPrefix: true })

  const path =
    source.type === 'collection'
      ? (`/collections/${source.collection}/${encodeURIComponent(source.id)}` as const)
      : (`/globals/${source.global}` as const)
  const href = formatAdminURL({ adminRoute: admin, path })
  const label =
    source.type === 'collection'
      ? getTranslation(getEntityConfig({ collectionSlug: source.collection }).labels.singular, i18n)
      : t('llmInstructions:global')
  return (
    <li>
      <Collapsible
        className={group.tenants?.length ? 'reference-view__tenant-group' : undefined}
        header={
          <div className="reference-view__source">
            <DocumentIcon size={16} />
            <div className="reference-view__source-title">
              <Link
                aria-haspopup="dialog"
                className="reference-view__source-link"
                href={`${href}${sourceQuery}`}
                onClick={openSource({ locale: selectedLocale?.code, source })}
                title={group.displayValue}
              >
                {group.displayValue}
              </Link>
              <span className="reference-view__source-type" title={label}>
                {label}
              </span>
            </div>
            <div className="reference-view__count">
              <span>{t('general:referenceLocations', { count: group.occurrenceCount })}</span>
              {available.length > 0 && (
                <span title={localeOptions.map((option) => option.localeLabel).join(', ')}>
                  {available.length === 1
                    ? `${t('general:locale')} · ${localeOptions[0]!.localeLabel}`
                    : `${t('general:locales')} (${available.length})`}
                </span>
              )}
            </div>
            {Boolean(group.tenants?.length) && (
              <div className="reference-view__tenants">
                {group.tenants?.map(({ id, label }) => (
                  <Pill key={id} size="small">
                    {label}
                  </Pill>
                ))}
              </div>
            )}
          </div>
        }
        isCollapsed={collapsed}
        onToggle={setCollapsed}
        toggleLabel={t(collapsed ? 'general:expand' : 'general:collapse')}
      >
        {!collapsed && (
          <>
            {available.length > 1 && (
              <SelectInput
                className="reference-view__locale-select"
                isClearable={false}
                label={t('general:locale')}
                name={selectID}
                onChange={(option) => {
                  if (option && !Array.isArray(option) && typeof option.value === 'string') {
                    setSelectedCode(option.value)
                  }
                }}
                options={localeOptions}
                path={selectID}
                size="medium"
                value={selectedLocale?.code}
              />
            )}
            <SourceLocations
              endpoint={endpoint}
              href={href}
              key={JSON.stringify([selectedLocale?.code, refreshKey])}
              openSource={openSource}
              refreshKey={refreshKey}
              source={source}
              sourceLocale={selectedLocale?.code}
            />
          </>
        )}
      </Collapsible>
    </li>
  )
}

function DocumentReferences({
  id,
  collectionSlug,
  isTrashed,
}: {
  collectionSlug: CollectionSlug
  id: number | string
  isTrashed?: boolean
}) {
  const {
    config: {
      routes: { api },
    },
    getEntityConfig,
  } = useConfig()
  const { t } = useTranslation()
  const pageLocale = useLocale()
  const config = getEntityConfig({ collectionSlug })
  const endpoint = formatAdminURL({
    apiRoute: api,
    path: `/${collectionSlug}/${encodeURIComponent(id)}/references`,
  })
  const occurrencesEndpoint = formatAdminURL({
    apiRoute: api,
    path: `/${collectionSlug}/${encodeURIComponent(id)}/references/occurrences`,
  })
  const drawerSlug = `reference-source-${useId()}`
  const { openModal } = useModal()
  const [selection, setSelection] = useState<DrawerSelection>()
  const [refreshKey, setRefreshKey] = useState(0)
  const refreshReferences = useCallback(() => setRefreshKey((previous) => previous + 1), [])
  const openSource: OpenSource = (nextSelection) => (event) => {
    event.preventDefault()
    setSelection(nextSelection)
    openModal(drawerSlug)
  }
  const [{ data, isError, isLoading }, { setParams }] = usePayloadAPI(endpoint, {
    initialParams: { includeLocaleSummary: true },
    refreshKey,
  })
  const results: Groups = data
  const listID = useId()
  return (
    <Gutter className="reference-view">
      <SetDocumentStepNav
        collectionSlug={collectionSlug}
        id={id}
        isTrashed={isTrashed}
        pluralLabel={config.labels.plural}
        useAsTitle={config.admin.useAsTitle}
        view={t('general:references')}
      />
      <div className="reference-view__heading">
        <h2>{t('general:references')}</h2>
        {!isLoading && !isError && results.totalOccurrences > 0 && (
          <Pill size="small">
            {t('general:referenceLocations', { count: results.totalOccurrences })}
          </Pill>
        )}
      </div>
      {isLoading && !results.docs ? (
        <div role="status">
          <Spinner size="sm" />
        </div>
      ) : isError ? (
        <div role="alert">
          <Banner type="danger">{t('error:unknown')}</Banner>
        </div>
      ) : (
        <>
          {results.indexComplete === false && (
            <div role="status">
              <Banner type="warning">{t('general:referenceIndexIncomplete')}</Banner>
            </div>
          )}
          {results.docs?.length ? (
            <ul className="reference-view__groups" id={listID}>
              {results.docs.map((group) => (
                <SourceGroup
                  endpoint={occurrencesEndpoint}
                  group={group}
                  key={JSON.stringify([pageLocale?.code, group.source])}
                  openSource={openSource}
                  refreshKey={refreshKey}
                />
              ))}
            </ul>
          ) : (
            <div role="status">
              <NoListResults description={t('general:noVisibleReferences')} />
            </div>
          )}
          {results.totalPages > 1 && (
            <SimplePagination
              data={results}
              onChange={(page) => setParams({ includeLocaleSummary: true, page })}
              tableId={listID}
            />
          )}
        </>
      )}
      {selection && (
        <PageLocaleProvider locale={selection.locale}>
          <DocumentDrawer
            {...(selection.source.type === 'collection'
              ? { id: selection.source.id, collectionSlug: selection.source.collection }
              : { globalSlug: selection.source.global })}
            drawerSlug={drawerSlug}
            initialField={selection.field}
            onDelete={refreshReferences}
            onDuplicate={refreshReferences}
            onSave={refreshReferences}
            overrideEntityVisibility={false}
            redirectAfterCreate={false}
          />
        </PageLocaleProvider>
      )}
    </Gutter>
  )
}

export function ReferencesView() {
  const { id, collectionSlug, isTrashed } = useDocumentInfo()
  return id !== undefined && collectionSlug ? (
    <DocumentReferences collectionSlug={collectionSlug} id={id} isTrashed={isTrashed} />
  ) : null
}
