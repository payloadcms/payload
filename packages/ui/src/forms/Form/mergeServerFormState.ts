'use client'
import type { FormState } from 'payload'

import { dequal } from 'dequal/lite' // lite: no need for Map and Set support

import { createRowPathMapper } from './createRowPathMapper.js'

type Args = {
  acceptValues?: boolean
  currentState?: FormState
  /** Local paths edited since the save started, before mapping rows to their saved positions. */
  editedPaths?: Set<string>
  incomingState: FormState
}

/** Merge server metadata, optionally accepting saved values except for intervening edits. */
export const mergeServerFormState = ({
  acceptValues,
  currentState: previousState = {},
  editedPaths,
  incomingState,
}: Args): FormState => {
  const currentState: FormState = acceptValues ? {} : previousState
  const localPaths = new Set<string>()

  if (acceptValues) {
    const incomingPathFor = createRowPathMapper({ editedPaths, incomingState, previousState })

    for (const [path, field] of Object.entries(previousState)) {
      const incomingPath = incomingPathFor(path)

      // No matching row means the server removed it. Drop its fields too, so
      // the next save cannot accidentally resubmit them.
      if (incomingPath !== undefined) {
        currentState[incomingPath] = field

        if (editedPaths?.has(path)) {
          localPaths.add(incomingPath)
        }
      }
    }
  }

  // A locally removed row must stay removed even if the server marks it as added.
  const keepsLocalStateAt = (path: string) => {
    if (!localPaths.size) {
      return false
    }

    const segments = path.split('.')

    return segments.some((_, index) => localPaths.has(segments.slice(0, index + 1).join('.')))
  }

  const newState = { ...currentState }

  for (const [path, incomingField] of Object.entries(incomingState || {})) {
    if (
      (!(path in previousState) && !(path in currentState) && !incomingField.addedByServer) ||
      keepsLocalStateAt(path)
    ) {
      continue
    }

    const shouldAcceptValue = incomingField.addedByServer || acceptValues

    let sanitizedIncomingField = incomingField

    if (!shouldAcceptValue) {
      /**
       * Note: do not delete properties off `incomingField` as this will mutate the original object
       * Instead, omit them from the destructured object by excluding specific keys
       * This will also ensure we don't set `undefined` into the result unnecessarily
       */
      const { initialValue, value, ...rest } = incomingField
      sanitizedIncomingField = rest
    }

    newState[path] = {
      ...currentState[path],
      ...sanitizedIncomingField,
    }

    // A tab switch can happen while an autosave or validation request is in flight.
    if (currentState[path]?.activeTab !== undefined) {
      newState[path].activeTab = currentState[path].activeTab
    }

    if (acceptValues && incomingField.passesCondition === false) {
      delete newState[path].customComponents
      delete newState[path].lastRenderedPath
    }

    if (
      currentState[path] &&
      'errorPaths' in currentState[path] &&
      !('errorPaths' in incomingField)
    ) {
      newState[path].errorPaths = []
    }

    // Metadata refreshes preserve local row structure; authoritative merges accept server rows.
    if (Array.isArray(incomingField.rows) && path in currentState) {
      if (acceptValues) {
        const currentRowsByID = new Map(currentState[path]?.rows?.map((row) => [row.id, row]))

        newState[path].rows = incomingField.rows.map((serverRow) => {
          const currentRow = currentRowsByID.get(serverRow.id)

          return {
            ...currentRow,
            ...serverRow,
            // A moved nested row may receive the server's collapse default for its new path.
            ...(typeof currentRow?.collapsed === 'boolean'
              ? { collapsed: currentRow.collapsed }
              : {}),
          }
        })
      } else {
        // Match metadata to local rows by ID.
        newState[path].rows = [...(currentState[path]?.rows || [])] // shallow copy to avoid mutating the original array

        incomingField.rows.forEach((row) => {
          const indexInCurrentState = currentState[path].rows?.findIndex(
            (existingRow) => existingRow.id === row.id,
          )

          if (indexInCurrentState > -1) {
            newState[path].rows[indexInCurrentState] = {
              ...currentState[path].rows[indexInCurrentState],
              ...row,
            }
          } else if (row.addedByServer) {
            /**
             * Note: This is a known limitation of computed array and block rows
             * If a new row was added by the server, we append it to the _end_ of this array
             * This is because the client is the source of truth, and it has arrays ordered in a certain position
             * For example, the user may have re-ordered rows client-side while a long running request is processing
             * This means that we _cannot_ slice a new row into the second position on the server, for example
             * By the time it gets back to the client, its index is stale
             */
            const newRow = { ...row }
            delete newRow.addedByServer
            newState[path].rows.push(newRow)
          }
        })
      }

      // Client rows may have changed while the request was pending.
      // Metadata refreshes preserve their row count and null/empty distinction; authoritative merges accept server values.
      if ('value' in incomingField) {
        const rowCount = newState[path].rows.length

        if (!acceptValues) {
          newState[path].value =
            rowCount === 0 && currentState[path]?.value === null ? null : rowCount
        }
      }
    }

    // If `valid` is `undefined`, mark it as `true`
    if (incomingField.valid !== false) {
      newState[path].valid = true
    }

    // If `passesCondition` is `undefined`, mark it as `true`
    if (incomingField.passesCondition !== false) {
      newState[path].passesCondition = true
    }

    /**
     * Undefined values for blocksFilterOptions coming back should be treated as "all blocks allowed" and
     * should always be merged in.
     * Without this, an undefined value coming back will incorrectly be ignored, and the previous filter will remain.
     */
    if (!incomingField.blocksFilterOptions) {
      delete newState[path].blocksFilterOptions
    }

    // Strip away the `addedByServer` property from the client
    // This will prevent it from being passed back to the server
    delete newState[path].addedByServer
  }

  // Return the original object reference if the state is unchanged
  // This will avoid unnecessary re-renders and dependency updates
  return dequal(newState, previousState) ? previousState : newState
}
