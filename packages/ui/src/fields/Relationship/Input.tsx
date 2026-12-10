'use client'
import type {
  DocumentEvent,
  FilterOptionsResult,
  PaginatedDocs,
  ValueWithRelation,
  Where,
} from 'payload'

import { getTranslation } from '@payloadcms/translations'
import { dequal } from 'dequal/lite'
import { formatAdminURL, wordBoundariesRegex } from 'payload/shared'
import * as qs from 'qs-esm'
import React, { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react'

import type { DocumentDrawerProps } from '../../elements/DocumentDrawer/types.js'
import type { ListDrawerProps } from '../../elements/ListDrawer/types.js'
import type { ReactSelectAdapterProps } from '../../elements/ReactSelect/types.js'
import type { HasManyValueUnion, RelationshipInputProps, UpdateResults } from './types.js'

import { AddNewRelation } from '../../elements/AddNewRelation/index.js'
import { useDocumentDrawer } from '../../elements/DocumentDrawer/index.js'
import { useListDrawer } from '../../elements/ListDrawer/index.js'
import { ReactSelect } from '../../elements/ReactSelect/index.js'
import { RenderCustomComponent } from '../../elements/RenderCustomComponent/index.js'
import { FieldDescription } from '../../fields/FieldDescription/index.js'
import { FieldError } from '../../fields/FieldError/index.js'
import { FieldLabel } from '../../fields/FieldLabel/index.js'
import { useDebouncedCallback } from '../../hooks/useDebouncedCallback.js'
import { useEffectEvent } from '../../hooks/useEffectEvent.js'
import { useQueue } from '../../hooks/useQueue.js'
import { useAuth } from '../../providers/Auth/index.js'
import { useConfig } from '../../providers/Config/index.js'
import { useDocumentEvents } from '../../providers/DocumentEvents/index.js'
import { useLocale } from '../../providers/Locale/index.js'
import { useTranslation } from '../../providers/Translation/index.js'
import { sanitizeFilterOptionsQuery } from '../../utilities/sanitizeFilterOptionsQuery.js'
import { fieldBaseClass } from '../shared/index.js'
import { createRelationMap } from './createRelationMap.js'
import { findOptionsByValue } from './findOptionsByValue.js'
import { optionsReducer } from './optionsReducer.js'
import './index.css'
import { MultiValueLabel } from './select-components/MultiValueLabel/index.js'
import { SingleValue } from './select-components/SingleValue/index.js'

const baseClass = 'relationship'

export const RelationshipInput: React.FC<RelationshipInputProps> = (props) => {
  const {
    AddNewRelationButton,
    AfterInput,
    allowCreate = true,
    allowEdit = true,
    appearance = 'select',
    BeforeInput,
    className,
    description,
    Description,
    Error,
    filterOptions,
    formatDisplayedOptions,
    formatOptionLabel,
    hasMany,
    initialValue,
    isSortable = true,
    label,
    Label,
    localized,
    maxResultsPerRequest = 10,
    maxRows,
    onChange,
    onCreateOption,
    path,
    placeholder,
    readOnly,
    relationTo,
    required,
    selectOptionFields,
    showError,
    size = 'large',
    sortOptions,
    style,
    value,
  } = props

  const { config, getEntityConfig } = useConfig()

  const {
    routes: { api },
    serverURL,
  } = config

  const { i18n, t } = useTranslation()
  const { permissions } = useAuth()
  const currentLocale = useLocale()
  const locale = currentLocale?.code

  const [currentlyOpenRelationship, setCurrentlyOpenRelationship] = useState<
    Parameters<ReactSelectAdapterProps['customProps']['onDocumentOpen']>[0]
  >({
    id: undefined,
    collectionSlug: undefined,
    hasReadPermission: false,
  })

  const [lastFullyLoadedRelation, setLastFullyLoadedRelation] = useState(-1)
  const [lastLoadedPage, setLastLoadedPage] = useState<Record<string, number>>({})
  const [errorLoading, setErrorLoading] = useState('')
  const [search, setSearch] = useState('')
  const [completedSearch, setCompletedSearch] = useState<string>()
  const pendingSearchRef = useRef('')
  const [isLoading, setIsLoading] = useState(false)
  const [enableWordBoundarySearch, setEnableWordBoundarySearch] = useState(false)
  const [menuIsOpen, setMenuIsOpen] = useState(false)
  const hasLoadedFirstPageRef = useRef(false)
  const { queueTask } = useQueue()

  const [options, dispatchOptions] = useReducer(optionsReducer, [])

  const valueRef = useRef(value)

  const [DocumentDrawer, , { drawerSlug, isDrawerOpen, openDrawer }] = useDocumentDrawer({
    id: currentlyOpenRelationship.id,
    collectionSlug: currentlyOpenRelationship.collectionSlug,
  })

  // Filter selected values from displaying in the list drawer
  const listDrawerFilterOptions = useMemo<FilterOptionsResult>(() => {
    let newFilterOptions = filterOptions

    if (value) {
      const valuesByRelation = (hasMany === false ? [value] : value).reduce((acc, val) => {
        if (!acc[val.relationTo]) {
          acc[val.relationTo] = []
        }
        acc[val.relationTo].push(val.value)
        return acc
      }, {})

      ;(Array.isArray(relationTo) ? relationTo : [relationTo]).forEach((relation) => {
        newFilterOptions = {
          ...(newFilterOptions || {}),
          [relation]: {
            ...(typeof filterOptions?.[relation] === 'object' ? filterOptions[relation] : {}),
            ...(valuesByRelation[relation]
              ? {
                  id: {
                    not_in: valuesByRelation[relation],
                  },
                }
              : {}),
          },
        }
      })
    }

    return newFilterOptions
  }, [filterOptions, value, hasMany, relationTo])

  const [
    ListDrawer,
    ,
    { closeDrawer: closeListDrawer, isDrawerOpen: isListDrawerOpen, openDrawer: openListDrawer },
  ] = useListDrawer({
    collectionSlugs: relationTo,
    filterOptions: listDrawerFilterOptions,
  })

  const onListSelect = useCallback<NonNullable<ListDrawerProps['onSelect']>>(
    ({ collectionSlug, doc }) => {
      if (hasMany) {
        onChange([
          ...(Array.isArray(value) ? value : []),
          {
            relationTo: collectionSlug,
            value: doc.id,
          },
        ])
      } else if (hasMany === false) {
        onChange({
          relationTo: collectionSlug,
          value: doc.id,
        })
      }

      closeListDrawer()
    },
    [hasMany, onChange, closeListDrawer, value],
  )

  const openDrawerWhenRelationChanges = useRef(false)

  const updateResults: UpdateResults = useCallback(
    ({
      filterOptions,
      hasMany: hasManyArg,
      lastFullyLoadedRelation: lastFullyLoadedRelationArg,
      lastLoadedPage: lastLoadedPageArg,
      onSuccess,
      search: searchArg,
      sort,
      value: valueArg,
    }) => {
      if (!permissions) {
        return
      }

      const task = async () => {
        const lastFullyLoadedRelationToUse =
          typeof lastFullyLoadedRelationArg !== 'undefined' ? lastFullyLoadedRelationArg : -1

        const relations = Array.isArray(relationTo) ? relationTo : [relationTo]
        const relationsToFetch =
          lastFullyLoadedRelationToUse === -1
            ? relations
            : relations.slice(lastFullyLoadedRelationToUse + 1)

        let resultsFetched = 0
        let didLoadResults = true
        const relationMap = createRelationMap(
          hasManyArg === true
            ? {
                hasMany: true,
                relationTo,
                value: valueArg,
              }
            : {
                hasMany: false,
                relationTo,
                value: valueArg,
              },
        )

        if (!errorLoading) {
          await relationsToFetch.reduce(async (priorRelation, relation) => {
            const relationFilterOption = filterOptions?.[relation]

            let lastLoadedPageToUse
            if (search !== searchArg) {
              lastLoadedPageToUse = 1
            } else {
              lastLoadedPageToUse = (lastLoadedPageArg[relation] || 0) + 1
            }
            await priorRelation

            if (relationFilterOption === false) {
              setLastFullyLoadedRelation(relations.indexOf(relation))
              return Promise.resolve()
            }

            if (resultsFetched < 10) {
              const collection = getEntityConfig({ collectionSlug: relation })
              const fieldToSearch = collection?.admin?.useAsTitle || 'id'
              let fieldToSort = collection?.defaultSort || 'id'
              if (typeof sortOptions === 'string') {
                fieldToSort = sortOptions
              } else if (sortOptions?.[relation]) {
                fieldToSort = sortOptions[relation]
              }

              const query: {
                [key: string]: unknown
                where: Where
              } = {
                depth: 0,
                draft: true,
                limit: maxResultsPerRequest,
                locale,
                page: lastLoadedPageToUse,
                select: {
                  ...selectOptionFields,
                  [fieldToSearch]: true,
                },
                sort: fieldToSort,
                where: {
                  and: [
                    {
                      id: {
                        not_in: relationMap[relation],
                      },
                    },
                  ],
                },
              }

              if (searchArg) {
                query.where.and.push({
                  [fieldToSearch]: {
                    like: searchArg,
                  },
                })
              }

              if (relationFilterOption && typeof relationFilterOption !== 'boolean') {
                query.where.and.push(relationFilterOption)
              }

              sanitizeFilterOptionsQuery(query.where)

              const fetchOptions = (optionsQuery: typeof query) =>
                fetch(
                  formatAdminURL({
                    apiRoute: api,
                    path: `/${relation}`,
                  }),
                  {
                    body: qs.stringify(optionsQuery),
                    credentials: 'include',
                    headers: {
                      'Accept-Language': i18n.language,
                      'Content-Type': 'application/x-www-form-urlencoded',
                      'X-Payload-HTTP-Method-Override': 'GET',
                    },
                    method: 'POST',
                  },
                )

              const response = await fetchOptions(query)
              if (response.ok) {
                const data: PaginatedDocs<Record<string, unknown>> = await response.json()
                let docs = data.docs

                // Search subsequent pages with the same case-insensitive title comparison as the menu.
                if (onCreateOption && searchArg && lastLoadedPageToUse === 1 && data.nextPage) {
                  const name = searchArg.trim().toLocaleLowerCase()
                  const matchesTitle = (doc: Record<string, unknown>) =>
                    String(doc[fieldToSearch]).trim().toLocaleLowerCase() === name
                  // Restart at page one because the larger lookup page size changes the offsets.
                  const lookupLimit = Math.max(maxResultsPerRequest, 100)
                  let nextPage: null | number = 1
                  let match = docs.find(matchesTitle)
                  while (!match && nextPage && pendingSearchRef.current === searchArg) {
                    const response = await fetchOptions({
                      ...query,
                      limit: lookupLimit,
                      page: nextPage,
                    })
                    if (!response.ok) {
                      didLoadResults = false
                      break
                    }
                    const page: PaginatedDocs<Record<string, unknown>> = await response.json()
                    match = page.docs.find(matchesTitle)
                    if (match) {
                      docs = [...docs, match]
                    }
                    nextPage = page.nextPage
                  }
                }
                setLastLoadedPage((prevState) => {
                  return {
                    ...prevState,
                    [relation]: lastLoadedPageToUse,
                  }
                })

                if (!data.nextPage) {
                  setLastFullyLoadedRelation(relations.indexOf(relation))
                }

                if (docs.length > 0) {
                  resultsFetched += data.docs.length

                  dispatchOptions({
                    type: 'ADD',
                    collection,
                    config,
                    docs,
                    i18n,
                    sort,
                  })
                }
              } else if (response.status === 403) {
                didLoadResults = false
                setLastFullyLoadedRelation(relations.indexOf(relation))
                dispatchOptions({
                  type: 'ADD',
                  collection,
                  config,
                  docs: [],
                  i18n,
                  ids: relationMap[relation],
                  sort,
                })
              } else {
                didLoadResults = false
                setErrorLoading(t('error:unspecific'))
              }
            }
          }, Promise.resolve())

          if (typeof onSuccess === 'function') {
            onSuccess(didLoadResults)
          }
        }
      }

      void queueTask({ task }).catch((error) => {
        onSuccess?.(false)
        console.error('Error in queued function:', error) // eslint-disable-line no-console
      })
    },
    [
      permissions,
      queueTask,
      relationTo,
      errorLoading,
      search,
      getEntityConfig,
      selectOptionFields,
      sortOptions,
      maxResultsPerRequest,
      onCreateOption,
      locale,
      api,
      i18n,
      config,
      t,
    ],
  )

  const updateResultsEffectEvent: UpdateResults = useEffectEvent((args) => {
    return updateResults(args)
  })

  const updateSearch = useDebouncedCallback<{ search: string } & HasManyValueUnion>(
    ({ hasMany: hasManyArg, search: searchArg, value }) => {
      updateResultsEffectEvent({
        filterOptions,
        lastLoadedPage: {},
        onSuccess: (didLoadResults) => {
          if (didLoadResults && onCreateOption && pendingSearchRef.current === searchArg) {
            setCompletedSearch(searchArg)
          }
          setIsLoading(false)
        },
        search: searchArg,
        sort: true,
        ...(hasManyArg === true
          ? {
              hasMany: hasManyArg,
              value,
            }
          : {
              hasMany: hasManyArg,
              value,
            }),
      })
      setSearch(searchArg)
    },
    300,
  )

  const handleInputChange = useCallback(
    (options: { search: string } & HasManyValueUnion) => {
      if ((onCreateOption ? pendingSearchRef.current : search) !== options.search) {
        if (onCreateOption) {
          pendingSearchRef.current = options.search
          setCompletedSearch(undefined)
        }
        setIsLoading(true)
        setLastLoadedPage({})
        updateSearch(options)
      }
    },
    [onCreateOption, search, updateSearch],
  )

  const handleValueChange = useEffectEvent(({ hasMany: hasManyArg, value }: HasManyValueUnion) => {
    const relationMap = createRelationMap(
      hasManyArg === true
        ? {
            hasMany: hasManyArg,
            relationTo,
            value,
          }
        : {
            hasMany: hasManyArg,
            relationTo,
            value,
          },
    )

    void Object.entries(relationMap).reduce(async (priorRelation, [relation, ids]) => {
      await priorRelation

      const idsToLoad = ids.filter((id) => {
        return !options.find((optionGroup) =>
          optionGroup?.options?.find(
            (option) => option.value === id && option.relationTo === relation,
          ),
        )
      })

      if (idsToLoad.length > 0) {
        const collection = getEntityConfig({ collectionSlug: relation })
        const fieldToSelect = collection?.admin?.useAsTitle || 'id'

        const query = {
          depth: 0,
          draft: true,
          limit: idsToLoad.length,
          locale,
          select: {
            ...selectOptionFields,
            [fieldToSelect]: true,
          },
          where: {
            id: {
              in: idsToLoad,
            },
          },
        }

        if (!errorLoading) {
          const response = await fetch(
            formatAdminURL({
              apiRoute: api,
              path: `/${relation}`,
            }),
            {
              body: qs.stringify(query),
              credentials: 'include',
              headers: {
                'Accept-Language': i18n.language,
                'Content-Type': 'application/x-www-form-urlencoded',
                'X-Payload-HTTP-Method-Override': 'GET',
              },
              method: 'POST',
            },
          )
          let docs = []

          if (response.ok) {
            const data = await response.json()
            docs = data.docs
          }

          dispatchOptions({
            type: 'ADD',
            collection,
            config,
            docs,
            i18n,
            ids: idsToLoad,
            sort: true,
          })
        }
      }
    }, Promise.resolve())
  })

  const { mostRecentUpdate } = useDocumentEvents()

  const handleDocumentUpdateEvent = useEffectEvent((mostRecentUpdate: DocumentEvent) => {
    if (!value) {
      return false
    }

    // Delete events only carry the deleted `id` (no `doc`), whereas create/update events
    // carry the full `doc`. Resolve from both so the delete branch below can match.
    const docID = mostRecentUpdate.doc?.id ?? mostRecentUpdate.id

    // A document referenced by this field, deleted elsewhere (e.g. via the DeleteDocument
    // event), should be removed from the value — otherwise it keeps showing as if it existed.
    if (mostRecentUpdate.operation === 'delete') {
      if (hasMany === true) {
        const currentValue = Array.isArray(value) ? value : [value]
        const valuesToSet = currentValue.filter((option: ValueWithRelation) => {
          return !(option.value === docID && option.relationTo === mostRecentUpdate.entitySlug)
        })

        if (valuesToSet.length !== currentValue.length) {
          onChange(valuesToSet)
        }
      } else if (
        hasMany === false &&
        value?.value === docID &&
        value?.relationTo === mostRecentUpdate.entitySlug
      ) {
        onChange(null)
      }

      return
    }

    let isMatchingUpdate = false
    if (mostRecentUpdate.operation === 'update') {
      if (hasMany === true) {
        const currentValue = Array.isArray(value) ? value : [value]
        isMatchingUpdate = currentValue.some((option) => {
          return option.value === docID && option.relationTo === mostRecentUpdate.entitySlug
        })
      } else if (hasMany === false) {
        isMatchingUpdate =
          value?.value === docID && value?.relationTo === mostRecentUpdate.entitySlug
      }
    } else if (mostRecentUpdate.operation === 'create') {
      // "Create New" drawer operations on the same level as this drawer should
      // set the value to the newly created document.
      // See test "should create document within document drawer > has one"
      isMatchingUpdate = mostRecentUpdate.drawerSlug === drawerSlug
    }

    if (!isMatchingUpdate) {
      return
    }

    const collectionConfig = getEntityConfig({ collectionSlug: mostRecentUpdate.entitySlug })

    dispatchOptions({
      type: 'UPDATE',
      collection: collectionConfig,
      config,
      doc: mostRecentUpdate.doc,
      i18n,
    })

    if (hasMany) {
      const currentValue = value ? (Array.isArray(value) ? value : [value]) : []

      const valuesToSet = currentValue.map((option: ValueWithRelation) => {
        return {
          relationTo: option.value === docID ? mostRecentUpdate.entitySlug : option.relationTo,
          value: option.value,
        }
      })

      onChange(valuesToSet)
    } else if (hasMany === false) {
      onChange({ relationTo: mostRecentUpdate.entitySlug, value: docID })
    }
  })

  /**
   * Listen to document update events. If you edit a related document from a drawer and save it, this event
   * will be triggered. We then need up update the label of this relationship input, as the useAsLabel field could have changed.
   *
   * We listen to this event instead of using the onSave callback on the document drawer, as the onSave callback is not triggered
   * when you save a document from a drawer opened by a *different* relationship (or any other) field.
   */
  useEffect(() => {
    if (mostRecentUpdate) {
      handleDocumentUpdateEvent(mostRecentUpdate)
    }
  }, [mostRecentUpdate])

  const onDuplicate = useCallback<DocumentDrawerProps['onDuplicate']>(
    (args) => {
      dispatchOptions({
        type: 'ADD',
        collection: args.collectionConfig,
        config,
        docs: [args.doc],
        i18n,
        sort: true,
      })

      if (hasMany) {
        onChange(
          value
            ? value.concat({
                relationTo: args.collectionConfig.slug,
                value: args.doc.id,
              })
            : null,
        )
      } else if (hasMany === false) {
        onChange({
          relationTo: args.collectionConfig.slug,
          value: args.doc.id,
        })
      }
    },
    [i18n, config, hasMany, onChange, value],
  )

  const onDelete = useCallback<DocumentDrawerProps['onDelete']>(
    (args) => {
      dispatchOptions({
        id: args.id,
        type: 'REMOVE',
        collection: args.collectionConfig,
        config,
        i18n,
      })

      if (hasMany) {
        onChange(
          value
            ? value.filter((option) => {
                return option.value !== args.id
              })
            : null,
        )
      } else {
        onChange(null)
      }

      return
    },
    [i18n, config, hasMany, onChange, value],
  )

  const filterOption = useCallback<NonNullable<ReactSelectAdapterProps['filterOption']>>(
    ({ data, label }, searchFilter) => {
      if (!searchFilter || data.__isNew__ === true) {
        return true
      }
      const r = wordBoundariesRegex(searchFilter || '')
      // breaking the labels to search into smaller parts increases performance
      const breakApartThreshold = 250
      let labelString = String(label)
      // strings less than breakApartThreshold length won't be chunked
      while (labelString.length > breakApartThreshold) {
        // slicing by the next space after the length of the search input prevents slicing the string up by partial words
        const indexOfSpace = labelString.indexOf(' ', searchFilter.length)
        if (
          r.test(labelString.slice(0, indexOfSpace === -1 ? searchFilter.length : indexOfSpace + 1))
        ) {
          return true
        }
        labelString = labelString.slice(
          indexOfSpace === -1 ? searchFilter.length : indexOfSpace + 1,
        )
      }
      return r.test(labelString.slice(-breakApartThreshold))
    },
    [],
  )

  const onDocumentOpen = useCallback<ReactSelectAdapterProps['customProps']['onDocumentOpen']>(
    ({ id, collectionSlug, hasReadPermission, openInNewTab }) => {
      if (openInNewTab) {
        if (hasReadPermission && id && collectionSlug) {
          const docUrl = formatAdminURL({
            adminRoute: config.routes.admin,
            path: `/collections/${collectionSlug}/${id}`,
            serverURL,
          })

          window.open(docUrl, '_blank')
        }
      } else {
        openDrawerWhenRelationChanges.current = true

        setCurrentlyOpenRelationship({
          id,
          collectionSlug,
          hasReadPermission,
        })
      }
    },
    [config.routes.admin, serverURL],
  )

  // When (`relationTo` || `filterOptions` || `locale`) changes, reset component
  // Note - effect should not run on first run
  useEffect(() => {
    // If the menu is open while filterOptions changes
    // due to latency of form state and fast clicking into this field,
    // re-fetch options
    if (hasLoadedFirstPageRef.current && menuIsOpen) {
      const draftSearch = onCreateOption ? pendingSearchRef.current : undefined
      setIsLoading(true)
      void updateResultsEffectEvent({
        filterOptions,
        lastLoadedPage: {},
        onSuccess: (didLoadResults) => {
          if (didLoadResults && draftSearch && pendingSearchRef.current === draftSearch) {
            setCompletedSearch(draftSearch)
          }
          hasLoadedFirstPageRef.current = true
          setIsLoading(false)
        },
        search: draftSearch,
        ...(hasMany === true
          ? {
              hasMany,
              value: valueRef.current as ValueWithRelation[],
            }
          : {
              hasMany,
              value: valueRef.current as ValueWithRelation,
            }),
      })
    }

    // If the menu is not open, still reset the field state
    // because we need to get new options next time the menu opens
    dispatchOptions({
      type: 'CLEAR',
      exemptValues: valueRef.current,
    })

    setLastFullyLoadedRelation(-1)
    setLastLoadedPage({})
  }, [relationTo, filterOptions, locale, path, menuIsOpen, hasMany, onCreateOption])

  const prevValue = useRef(value)
  const isFirstRenderRef = useRef(true)

  // ///////////////////////////////////
  // Ensure we have an option for each value
  // ///////////////////////////////////
  useEffect(() => {
    if (isFirstRenderRef.current || !dequal(value, prevValue.current)) {
      handleValueChange(hasMany === true ? { hasMany, value } : { hasMany, value })
    }
    isFirstRenderRef.current = false
    prevValue.current = value
  }, [value, hasMany])

  // Determine if we should switch to word boundary search
  useEffect(() => {
    const relations = Array.isArray(relationTo) ? relationTo : [relationTo]
    const isIdOnly = relations.reduce((idOnly, relation) => {
      const collection = getEntityConfig({ collectionSlug: relation })
      const fieldToSearch = collection?.admin?.useAsTitle || 'id'
      return fieldToSearch === 'id' && idOnly
    }, true)
    setEnableWordBoundarySearch(!isIdOnly)
  }, [relationTo, getEntityConfig])

  useEffect(() => {
    if (openDrawerWhenRelationChanges.current) {
      openDrawer()
      openDrawerWhenRelationChanges.current = false
    }
  }, [openDrawer, currentlyOpenRelationship])

  useEffect(() => {
    // needed to sync the ref value when other fields influence the value
    // i.e. when a drawer is opened and the value is set
    valueRef.current = value
  }, [value])

  const valueToRender = findOptionsByValue({ allowEdit, options, value })

  const formatSelectOptionLabel = useMemo<ReactSelectAdapterProps['formatOptionLabel']>(() => {
    if (typeof formatOptionLabel !== 'function') {
      return undefined
    }

    return (option, { context }) =>
      formatOptionLabel({
        context,
        defaultLabel: option.label as string,
        doc: option.doc as Record<string, unknown> | undefined,
      })
  }, [formatOptionLabel])

  if (!Array.isArray(valueToRender) && valueToRender?.value === 'null') {
    valueToRender.value = null
  }

  return (
    <div
      className={[
        fieldBaseClass,
        baseClass,
        className,
        showError && 'error',
        errorLoading && 'error-loading',
        readOnly && `${baseClass}--read-only`,
        !readOnly && allowCreate && `${baseClass}--allow-create`,
      ]
        .filter(Boolean)
        .join(' ')}
      data-size={size}
      id={`field-${path.replace(/\./g, '__')}`}
      style={style}
    >
      <RenderCustomComponent
        CustomComponent={Label}
        Fallback={
          <FieldLabel label={label} localized={localized} path={path} required={required} />
        }
      />
      <div className={`${fieldBaseClass}__wrap`}>
        {BeforeInput}
        {errorLoading ? (
          <div className={`${baseClass}__error-loading`}>{errorLoading}</div>
        ) : (
          <div className={`${baseClass}__wrap`}>
            <div className={`${baseClass}__input-wrap`}>
              <RenderCustomComponent
                CustomComponent={Error}
                Fallback={<FieldError path={path} showError={showError} />}
              />
              <ReactSelect
                aria-label={getTranslation(label, i18n)}
                backspaceRemovesValue={!(isDrawerOpen || isListDrawerOpen)}
                components={{
                  MultiValueLabel,
                  SingleValue,
                  ...((appearance !== 'select' || (hasMany && onCreateOption)) && {
                    DropdownIndicator: null,
                  }),
                }}
                customProps={{
                  disableKeyDown: isDrawerOpen || isListDrawerOpen,
                  disableMouseDown: isDrawerOpen || isListDrawerOpen,
                  onDocumentOpen,
                }}
                disabled={readOnly || isDrawerOpen || isListDrawerOpen}
                filterOption={enableWordBoundarySearch ? filterOption : undefined}
                formatOptionLabel={formatSelectOptionLabel}
                getOptionValue={(option: ValueWithRelation) => {
                  if (!option) {
                    return undefined
                  }
                  return hasMany && Array.isArray(relationTo)
                    ? `${option.relationTo}_${option.value}`
                    : (option.value as string)
                }}
                isLoading={appearance === 'select' && isLoading}
                isMulti={hasMany}
                isSearchable={appearance === 'select'}
                isSortable={isSortable}
                isValidNewOption={
                  onCreateOption
                    ? (input) => {
                        const name = input.trim().toLocaleLowerCase()
                        return (
                          Boolean(name) &&
                          input.trim() === completedSearch &&
                          !(maxRows && Array.isArray(value) && value.length >= maxRows) &&
                          !options.some((group) =>
                            group.options.some(
                              (option) => option.label.trim().toLocaleLowerCase() === name,
                            ),
                          )
                        )
                      }
                    : undefined
                }
                menuIsOpen={appearance === 'select' ? menuIsOpen : false}
                onChange={
                  !readOnly
                    ? (selected) => {
                        if (hasMany) {
                          if (selected === null) {
                            valueRef.current = []
                            onChange([])
                          } else {
                            valueRef.current = selected as ValueWithRelation[]
                            onChange(selected as ValueWithRelation[])
                          }
                        } else if (hasMany === false) {
                          if (selected === null) {
                            valueRef.current = null
                            onChange(null)
                          } else {
                            valueRef.current = selected as ValueWithRelation
                            onChange(selected as ValueWithRelation)
                          }
                        }
                      }
                    : undefined
                }
                onCreateOption={onCreateOption}
                onInputChange={(newSearch) =>
                  handleInputChange({
                    search: onCreateOption ? newSearch.trim() : newSearch,
                    ...(hasMany === true
                      ? {
                          hasMany,
                          value,
                        }
                      : {
                          hasMany,
                          value,
                        }),
                  })
                }
                onMenuClose={() => {
                  setMenuIsOpen(false)
                }}
                onMenuOpen={() => {
                  if (appearance === 'drawer') {
                    openListDrawer()
                  } else if (appearance === 'select') {
                    if (onCreateOption && hasLoadedFirstPageRef.current) {
                      setCompletedSearch(undefined)
                    }
                    setMenuIsOpen(true)
                    if (!hasLoadedFirstPageRef.current) {
                      setIsLoading(true)
                      updateResultsEffectEvent({
                        filterOptions,
                        lastLoadedPage: {},
                        onSuccess: () => {
                          hasLoadedFirstPageRef.current = true
                          setIsLoading(false)
                        },
                        ...(hasMany === true
                          ? {
                              hasMany,
                              value,
                            }
                          : {
                              hasMany,
                              value,
                            }),
                      })
                    }
                  }
                }}
                onMenuScrollToBottom={() => {
                  setIsLoading(true)
                  updateResultsEffectEvent({
                    filterOptions,
                    lastFullyLoadedRelation,
                    lastLoadedPage,
                    onSuccess: () => {
                      setIsLoading(false)
                    },
                    search,
                    sort: false,
                    ...(hasMany === true
                      ? {
                          hasMany,
                          value: initialValue,
                        }
                      : {
                          hasMany,
                          value: initialValue,
                        }),
                  })
                }}
                options={
                  typeof formatDisplayedOptions === 'function'
                    ? formatDisplayedOptions(options)
                    : options
                }
                placeholder={placeholder}
                showError={showError}
                value={valueToRender ?? null}
              />
            </div>
            {AddNewRelationButton ??
              (!readOnly && allowCreate ? <AddNewRelation {...props} /> : null)}
          </div>
        )}
        {AfterInput}
        <RenderCustomComponent
          CustomComponent={Description}
          Fallback={<FieldDescription description={description} path={path} />}
        />
      </div>
      {currentlyOpenRelationship.collectionSlug && currentlyOpenRelationship.hasReadPermission && (
        <DocumentDrawer onDelete={onDelete} onDuplicate={onDuplicate} />
      )}
      {appearance === 'drawer' && !readOnly && (
        <ListDrawer allowCreate={allowCreate} enableRowSelections={false} onSelect={onListSelect} />
      )}
    </div>
  )
}
