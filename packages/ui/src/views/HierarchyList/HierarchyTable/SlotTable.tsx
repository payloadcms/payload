'use client'

import type { User } from 'payload'

import React from 'react'

import { Locked } from '../../../elements/Locked/index.js'
import { CheckboxInput } from '../../../fields/Checkbox/Input.js'
import { AlignJustifiedIcon } from '../../../icons/AlignJustified/index.js'
import '../../../elements/Table/index.css'
import { useTranslation } from '../../../providers/Translation/index.js'
import './SlotTable.css'

const baseClass = 'slot-table'

const selectRowClass = 'select-row select-row__checkbox'

export type SlotColumn<TRow = Record<string, unknown>> = {
  /**
   * Unique identifier for the column
   */
  accessor: string
  /**
   * Cell component that receives the row data
   */
  Cell: React.FC<{ column: SlotColumn<TRow>; row: TRow; rowIndex: number }>
  /**
   * Optional class name for the column cells
   */
  className?: string
  /**
   * Column header content
   */
  heading: React.ReactNode
  isLinked?: boolean
}

export type SlotTableProps<TRow = Record<string, unknown>> = {
  /**
   * Table appearance
   */
  appearance?: 'condensed' | 'default'
  /**
   * Additional class name
   */
  className?: string
  /**
   * Collection slug for the table
   */
  collectionSlug?: string
  /**
   * Column definitions with Cell components
   */
  columns: SlotColumn<TRow>[]
  /**
   * Data array - table loops over this
   */
  data: TRow[]
  /**
   * Show checkbox column (default: true)
   */
  enableCheckbox?: boolean
  /**
   * Show drag handle column (default: true)
   */
  enableDragHandle?: boolean
  /**
   * Show header row with column headings (default: true)
   */
  enableHeader?: boolean
  /**
   * Show select-all checkbox in header (default: true, requires enableCheckbox and enableHeader)
   */
  enableSelectAll?: boolean
  /**
   * Get unique ID for each row
   */
  getRowId?: (row: TRow, index: number) => number | string
  /**
   * Returns the user who is editing/locking a row, or undefined if not locked.
   * When a user is returned, a lock icon replaces the checkbox for that row.
   */
  getRowLockedUser?: (row: TRow, index: number) => undefined | User
  /** Accessible name for the selection checkbox in a row */
  getRowSelectionLabel?: (row: TRow, index: number) => string
  /**
   * Merge checkbox header with first column header using colspan (default: false)
   * The first column header will span both checkbox and content cells
   */
  mergeCheckboxHeader?: boolean
  /**
   * Callback when checkbox is toggled
   */
  onCheckboxChange?: (row: TRow, checked: boolean, index: number) => void
  /**
   * Row click handler (for navigation)
   */
  onRowClick?: (row: TRow, index: number) => void
  /**
   * Callback when "select all" checkbox is toggled
   */
  onSelectAllChange?: (args: { checked: boolean; rows: TRow[] }) => void
  /**
   * Parent ID for the table
   */
  parentId?: null | number | string
  /**
   * Currently selected row IDs
   */
  selectedIds?: Set<number | string>
}

export function SlotTable<TRow extends Record<string, unknown> = Record<string, unknown>>({
  appearance = 'default',
  className,
  collectionSlug,
  columns,
  data,
  enableCheckbox = true,
  enableDragHandle = true,
  enableHeader = true,
  enableSelectAll = true,
  getRowId = (row, index) => (row.id as number | string) ?? index,
  getRowLockedUser,
  getRowSelectionLabel,
  mergeCheckboxHeader = false,
  onCheckboxChange,
  onRowClick,
  onSelectAllChange,
  parentId,
  selectedIds = new Set(),
}: SlotTableProps<TRow>) {
  const { t } = useTranslation()
  const selectableRows: TRow[] = []
  let selectedCount = 0
  data.forEach((row, index) => {
    if (!getRowLockedUser?.(row, index)) {
      selectableRows.push(row)
      if (selectedIds.has(getRowId(row, index))) {
        selectedCount++
      }
    }
  })
  const allSelected = selectableRows.length > 0 && selectedCount === selectableRows.length
  const someSelected = selectedCount > 0

  const handleSelectAll = () => {
    onSelectAllChange?.({ checked: !allSelected, rows: selectableRows })
  }

  const handleRowCheckbox = (row: TRow, index: number, isSelected: boolean) => {
    onCheckboxChange?.(row, !isSelected, index)
  }

  const handleRowClick = (row: TRow, index: number) => {
    onRowClick?.(row, index)
  }

  const handleRowKeyDown = (row: TRow, index: number, e: React.KeyboardEvent) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault()
      onRowClick?.(row, index)
    }
  }

  return (
    <div
      className={['table', appearance && `table--appearance-${appearance}`, baseClass, className]
        .filter(Boolean)
        .join(' ')}
      key={`${collectionSlug}-${parentId}`}
    >
      <table cellPadding="0" cellSpacing="0">
        {enableHeader && (
          <thead>
            <tr>
              {enableCheckbox && !mergeCheckboxHeader && (
                <th className="heading-_select">
                  {enableSelectAll && (
                    <CheckboxInput
                      aria-label={t('general:selectAllRows')}
                      checked={allSelected}
                      className={selectRowClass}
                      onToggle={handleSelectAll}
                      partialChecked={someSelected && !allSelected}
                      readOnly={selectableRows.length === 0}
                      variant="muted"
                    />
                  )}
                </th>
              )}
              {enableDragHandle && (
                <th className="heading-_dragHandle">
                  <span className={`${baseClass}__drag-header`} />
                </th>
              )}
              {columns.map((col, colIndex) => {
                const isMergedCheckboxColumn =
                  colIndex === 0 && enableCheckbox && mergeCheckboxHeader

                return (
                  <th
                    className={col.className}
                    colSpan={isMergedCheckboxColumn ? 2 : undefined}
                    key={col.accessor}
                  >
                    {isMergedCheckboxColumn && enableSelectAll ? (
                      <span className={`${baseClass}__th-merged`}>
                        <CheckboxInput
                          aria-label={t('general:selectLabel', { label: t('general:document') })}
                          checked={allSelected}
                          className={selectRowClass}
                          onToggle={handleSelectAll}
                          partialChecked={someSelected && !allSelected}
                          readOnly={selectableRows.length === 0}
                          variant="muted"
                        />
                        {col.heading}
                      </span>
                    ) : (
                      col.heading
                    )}
                  </th>
                )
              })}
            </tr>
          </thead>
        )}
        <tbody>
          {data.map((row, rowIndex) => {
            const rowId = getRowId(row, rowIndex)
            const isSelected = selectedIds.has(rowId)
            const isClickable = Boolean(onRowClick)

            return (
              <tr
                className={isClickable ? `${baseClass}__tr--clickable` : undefined}
                data-id={rowId}
                key={rowId}
                onClick={isClickable ? () => handleRowClick(row, rowIndex) : undefined}
                onKeyDown={isClickable ? (e) => handleRowKeyDown(row, rowIndex, e) : undefined}
                tabIndex={isClickable ? 0 : undefined}
              >
                {enableCheckbox && (
                  <td className="cell-_select">
                    {(() => {
                      const lockedUser = getRowLockedUser?.(row, rowIndex)

                      if (lockedUser) {
                        return <Locked user={lockedUser} />
                      }

                      return (
                        <CheckboxInput
                          aria-label={
                            getRowSelectionLabel?.(row, rowIndex) ??
                            t('general:selectLabel', { label: t('general:document') })
                          }
                          checked={isSelected}
                          className={selectRowClass}
                          onToggle={() => handleRowCheckbox(row, rowIndex, isSelected)}
                          variant="muted"
                        />
                      )
                    })()}
                  </td>
                )}
                {enableDragHandle && (
                  <td className="cell-_dragHandle">
                    <span className={`${baseClass}__drag-handle`}>
                      <AlignJustifiedIcon />
                    </span>
                  </td>
                )}
                {columns.map((col) => (
                  <td
                    className={[
                      `cell-${col.accessor}`,
                      col.isLinked && 'cell--linked',
                      col.className,
                    ]
                      .filter(Boolean)
                      .join(' ')}
                    key={col.accessor}
                  >
                    <col.Cell column={col} row={row} rowIndex={rowIndex} />
                  </td>
                ))}
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}
