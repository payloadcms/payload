'use client'
import type { ClientCollectionConfig, PaginatedDocs } from 'payload'

import { isNumber } from 'payload/shared'
import React, { useLayoutEffect, useRef, useState } from 'react'

import type { IListQueryContext } from '../../providers/ListQuery/types.js'

import { Pagination } from '../../elements/Pagination/index.js'
import { PerPage } from '../../elements/PerPage/index.js'
import { useTableID } from '../../elements/Table/TableIdentity.js'
import { useEmbed } from '../../providers/Embed/index.js'
import { useListQuery } from '../../providers/ListQuery/context.js'
import { useTranslation } from '../../providers/Translation/index.js'
import './index.css'

const baseClass = 'page-controls'

/**
 * @internal
 */
export const PageControlsComponent: React.FC<{
  AfterPageControls?: React.ReactNode
  countLabel?: string
  data: PaginatedDocs
  handlePageChange?: IListQueryContext['handlePageChange']
  handlePerPageChange?: IListQueryContext['handlePerPageChange']
  limit?: number
  limits?: number[]
  tableId?: string
}> = ({
  AfterPageControls,
  countLabel,
  data,
  handlePageChange,
  handlePerPageChange,
  limit,
  limits,
  tableId,
}) => {
  const { isEmbedded } = useEmbed()
  const { i18n } = useTranslation()
  const resolvedTableID = useTableID(tableId)
  const label = countLabel ?? i18n.t(data.totalDocs === 1 ? 'general:item' : 'general:items')
  const range = `${data.page * data.limit - (data.limit - 1)}-${
    data.totalPages > 1 && data.totalPages !== data.page ? data.limit * data.page : data.totalDocs
  } ${i18n.t('general:of')} ${data.totalDocs}`
  const shouldHideItemLabel = countLabel === undefined
  const countTextRef = useRef<HTMLSpanElement>(null)
  const [countClip, setCountClip] = useState<{ offset: number; width: number }>()

  useLayoutEffect(() => {
    const element = countTextRef.current
    const text = element?.firstChild

    if (!shouldHideItemLabel || !element || !text) {
      setCountClip(undefined)
      return
    }

    const measureRange = () => {
      const selection = document.createRange()

      selection.setStart(text, 0)
      selection.setEnd(text, range.length)
      const rangeBox = selection.getBoundingClientRect()
      const textBox = element.getBoundingClientRect()
      const offset = textBox.left - rangeBox.left
      const width = Math.ceil(rangeBox.width)

      setCountClip((previous) =>
        previous?.offset === offset && previous.width === width ? previous : { offset, width },
      )
    }

    measureRange()
    const observer = new ResizeObserver(measureRange)

    observer.observe(element)
    return () => {
      observer.disconnect()
    }
  }, [label, range, shouldHideItemLabel])

  return (
    <div className={[baseClass, isEmbedded && `${baseClass}--embedded`].filter(Boolean).join(' ')}>
      {AfterPageControls}
      <div className={`${baseClass}__inner`}>
        <Pagination
          hasNextPage={data.hasNextPage}
          hasPrevPage={data.hasPrevPage}
          limit={data.limit}
          nextPage={data.nextPage}
          numberOfNeighbors={1}
          onChange={handlePageChange}
          page={data.page}
          prevPage={data.prevPage}
          tableId={resolvedTableID}
          totalPages={data.totalPages}
        />
        {data.totalDocs > 0 && (
          <div className={`${baseClass}__per-page-container`}>
            <div className={`${baseClass}__page-info`}>
              {shouldHideItemLabel ? (
                <span
                  className={`${baseClass}__count-window`}
                  style={{ inlineSize: countClip?.width }}
                >
                  <span
                    className={`${baseClass}__count-text`}
                    dir="auto"
                    ref={countTextRef}
                    style={{
                      transform: countClip ? `translateX(${countClip.offset}px)` : undefined,
                    }}
                  >
                    {`${range} ${label}`}
                  </span>
                </span>
              ) : (
                `${range} ${label}`
              )}
            </div>
            <PerPage
              handleChange={handlePerPageChange}
              limit={limit}
              limits={limits}
              resetPage={data.totalDocs <= data.pagingCounter}
              tableId={resolvedTableID}
            />
          </div>
        )}
      </div>
    </div>
  )
}

/**
 * These page controls are controlled by the global ListQuery state.
 * To override thi behavior, build your own wrapper around PageControlsComponent.
 *
 * @internal
 */
export const PageControls: React.FC<{
  AfterPageControls?: React.ReactNode
  collectionConfig: ClientCollectionConfig
  tableId?: string
}> = ({ AfterPageControls, collectionConfig, tableId }) => {
  const {
    data,
    defaultLimit: initialLimit,
    handlePageChange,
    handlePerPageChange,
    query,
  } = useListQuery()

  return (
    <PageControlsComponent
      AfterPageControls={AfterPageControls}
      data={data}
      handlePageChange={handlePageChange}
      handlePerPageChange={handlePerPageChange}
      limit={isNumber(query.limit) ? query.limit : initialLimit}
      limits={collectionConfig?.admin?.pagination?.limits}
      tableId={tableId}
    />
  )
}
