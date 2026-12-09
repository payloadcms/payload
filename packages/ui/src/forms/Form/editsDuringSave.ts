'use client'
import type { FormState } from 'payload'

import { dequal } from 'dequal/lite' // lite: no need for Map and Set support

/**
 * The paths whose value or rows changed since `snapshot`, such as edits made while a save sent its
 * file. A field with rows that holds an edit, or whose rows changed, counts as edited with every
 * path below it, so its rows stay together in the order the user left them. The file itself is
 * never included: the save that sent it owns it.
 */
export const getPathsEditedSince = ({
  current,
  snapshot,
}: {
  current: FormState
  snapshot: FormState
}): Set<string> => {
  const edited = new Set<string>()
  const paths = new Set([...Object.keys(current), ...Object.keys(snapshot)])
  const hasRows = (path: string) =>
    Array.isArray(current[path]?.rows) || Array.isArray(snapshot[path]?.rows)

  for (const path of paths) {
    if (path === 'file') {
      continue
    }

    const now = current[path]
    const before = snapshot[path]

    if (
      !dequal(getRowIdentity(now?.rows), getRowIdentity(before?.rows)) ||
      !dequal(now?.value, before?.value)
    ) {
      edited.add(path)
    }
  }

  const pathsWithEditedRows = new Set<string>()

  for (const path of edited) {
    const segments = path.split('.')

    for (let length = segments.length; length > 0; length--) {
      const ancestor = segments.slice(0, length).join('.')

      if (hasRows(ancestor)) {
        pathsWithEditedRows.add(ancestor)
      }
    }
  }

  for (const path of paths) {
    for (const parentPath of pathsWithEditedRows) {
      if (path === parentPath || path.startsWith(`${parentPath}.`)) {
        edited.add(path)
      }
    }
  }

  return edited
}

/** Rows are the same when their IDs and block types are; collapsing a row is not an edit. */
const getRowIdentity = (rows: FormState[string]['rows']) =>
  rows?.map(({ id, blockType }) => [id, blockType])

type HeldEdits = {
  /** Field state of each edited path; a path missing here was removed by the edit. */
  fields: FormState
  paths: Set<string>
}

const heldEdits = new Map<string, HeldEdits>()

/** Long enough for the redirect to the created document to load its form. */
const HELD_EDITS_LIFETIME_MS = 60 * 1000

const getHeldEditsKey = ({ id, collectionSlug }: { collectionSlug: string; id: number | string }) =>
  `${collectionSlug}:${id}`

/**
 * Keeps the edits made while a create sent its file, so the form of the created document, which
 * replaces this one, can show them as unsaved changes. Kept in memory: the redirect to the
 * document is a client-side navigation.
 */
export const holdEditsForCreatedDocument = ({
  id,
  collectionSlug,
  current,
  snapshot,
}: {
  collectionSlug: string
  current: FormState
  id: number | string
  snapshot: FormState
}): void => {
  const paths = getPathsEditedSince({ current, snapshot })

  if (!paths.size) {
    return
  }

  const key = getHeldEditsKey({ id, collectionSlug })
  const edits: HeldEdits = {
    fields: Object.fromEntries(Object.entries(current).filter(([path]) => paths.has(path))),
    paths,
  }

  heldEdits.set(key, edits)

  // A form that never loads, e.g. a drawer that closed on save, must not get them on a later visit.
  setTimeout(() => {
    if (heldEdits.get(key) === edits) {
      heldEdits.delete(key)
    }
  }, HELD_EDITS_LIFETIME_MS)
}

/**
 * Returns the edits held for a document's form. They stay available until the current task ends,
 * so a development re-run of the effect that applies them sees the same edits.
 */
export const takeHeldEdits = ({
  id,
  collectionSlug,
}: {
  collectionSlug?: string
  id?: number | string
}): HeldEdits | undefined => {
  if (!collectionSlug || id === undefined || id === null) {
    return undefined
  }

  const key = getHeldEditsKey({ id, collectionSlug })
  const edits = heldEdits.get(key)

  if (edits) {
    setTimeout(() => {
      if (heldEdits.get(key) === edits) {
        heldEdits.delete(key)
      }
    }, 0)
  }

  return edits
}

/** Applies held edits over a document's saved field state. */
export const applyHeldEdits = ({ edits, state }: { edits: HeldEdits; state: FormState }) => {
  const nextState = { ...state }

  for (const path of edits.paths) {
    const editedField = edits.fields[path]

    if (!editedField) {
      delete nextState[path]
      continue
    }

    const savedField = nextState[path]

    nextState[path] = savedField
      ? {
          ...savedField,
          ...(Array.isArray(editedField.rows) ? { rows: editedField.rows } : {}),
          value: editedField.value,
        }
      : editedField
  }

  return nextState
}
