'use client'
import { dequal } from 'dequal/lite' // lite: no need for Map and Set support
import { formatAdminURL, getPreferenceUserKey } from 'payload/shared'
import React, { createContext, use, useLayoutEffect, useMemo } from 'react'

import type { Preferences } from '../../forms/Form/types.js'

import { useTranslation } from '../../providers/Translation/index.js'
import { requests } from '../../utilities/api.js'
import { deepMergeSimple } from '../../utilities/deepMerge.js'
import { useAuth } from '../Auth/index.js'
import { useConfig } from '../Config/index.js'

type PreferenceUpdater<T> = (current: null | T) => T

type SetPreference = {
  <T = Preferences>(key: string, updater: PreferenceUpdater<T>): Promise<void>
  <T = Preferences>(key: string, value: T, merge?: boolean): Promise<void>
}

type PreferencesContext = {
  getPreference: <T = Preferences>(key: string) => Promise<T>
  /**
   * @param key - a string identifier for the property being set
   * @param value - preference data to store
   * @param merge - when true, combines the value with the existing preference stored under the key
   * and batches concurrent changes to that key into one request, default = false. Awaiting the
   * returned promise waits for persistence and rejects if the request fails.
   */
  setPreference: SetPreference
  syncPreference: <T = Preferences>(key: string, value: T) => void
}

const Context = createContext({} as PreferencesContext)

type Write = { promise: Promise<void>; value: unknown }

type Preference = {
  batch?: Write
  confirmed?: { value: unknown }
  key: string
  merging?: Promise<void>
  optimistic?: Write
  queuedMerges: Write[]
  reading?: Promise<void>
  replacements: Set<Promise<void>>
  revision: number
  savedRevision: number
  writes: Set<Promise<void>>
}

export const PreferencesProvider: React.FC<{ children?: React.ReactNode }> = ({ children }) => {
  const { config } = useConfig()
  const { user } = useAuth()
  const { i18n } = useTranslation()
  const api = config.routes.api
  const language = i18n.language
  const userKey = getPreferenceUserKey({ user })
  const cache = useMemo(() => new Map<string, Preference>(), [])
  const preferences = useMemo(
    () => createPreferences({ api, cache, language, userKey }),
    [api, cache, language, userKey],
  )

  useLayoutEffect(() => {
    return () => cache.clear()
  }, [cache, user?.collection, user?.id])

  return <Context value={preferences}>{children}</Context>
}

export const usePreferences = (): PreferencesContext => use(Context)

function createPreferences({
  api,
  cache,
  language,
  userKey,
}: {
  api: string
  cache: Map<string, Preference>
  language: string
  userKey: string
}): PreferencesContext {
  const headers = { 'Accept-Language': language, 'X-Payload-Preference-User': userKey }

  function getEntry({ key }: { key: string }): Preference {
    let entry = cache.get(key)

    if (!entry) {
      entry = {
        key,
        queuedMerges: [],
        replacements: new Set(),
        revision: 0,
        savedRevision: 0,
        writes: new Set(),
      }
      cache.set(key, entry)
    }

    return entry
  }

  // A queued operation must never use the next user's session.
  function assertCurrent({ entry }: { entry: Preference }) {
    if (cache.get(entry.key) !== entry) {
      throw new Error('The preference session has changed.')
    }
  }

  async function readConfirmed({ entry }: { entry: Preference }): Promise<unknown> {
    assertCurrent({ entry })
    while (!entry.confirmed) {
      if (entry.reading === undefined) {
        const { savedRevision } = entry

        entry.reading = requests
          .get(formatAdminURL({ apiRoute: api, path: `/payload-preferences/${entry.key}` }), {
            headers,
          })
          .then(async (response) => {
            if (!response.ok) {
              throw new Error(`Preference read failed: ${response.status}`)
            }

            const { value } = await response.json()
            // A failed replacement may have cleared a newer save. Refetch in that case.
            if (entry.savedRevision === savedRevision) {
              entry.confirmed ??= { value }
            }
          })
          .finally(() => {
            delete entry.reading
          })
      }

      await entry.reading
      assertCurrent({ entry })
    }

    return entry.confirmed.value
  }

  async function getPreference<T>(key: string): Promise<T> {
    const entry = getEntry({ key })
    const current = entry.optimistic ? entry.optimistic.value : await readConfirmed({ entry })

    return withQueuedMerges({ current, entry }) as T
  }

  function persist({ entry, value }: { entry: Preference; value: unknown }): Promise<void> {
    assertCurrent({ entry })
    const revision = ++entry.revision
    const promise: Promise<void> = requests
      .post(formatAdminURL({ apiRoute: api, path: `/payload-preferences/${entry.key}` }), {
        body: JSON.stringify({ value }),
        headers: { ...headers, 'Content-Type': 'application/json' },
      })
      .then((response) => {
        if (!response.ok) {
          throw new Error(`Preference write failed: ${response.status}`)
        }

        // Direct writes can finish out of order.
        if (revision > entry.savedRevision) {
          entry.savedRevision = revision
          entry.confirmed = { value }
        }
      })
      .catch((error) => {
        if (entry.optimistic?.promise === promise) {
          delete entry.confirmed
        }
        throw error
      })
      .finally(() => {
        if (entry.optimistic?.promise === promise) {
          delete entry.optimistic
        }
      })

    entry.optimistic = { promise, value }
    return promise
  }

  async function flushMerge({ batch, entry }: { batch: Write; entry: Preference }) {
    // Replacements can start during batching or a GET. Recheck before dispatching the merge.
    try {
      assertCurrent({ entry })
      while (entry.replacements.size || !entry.confirmed) {
        if (entry.replacements.size) {
          await Promise.allSettled(entry.replacements)
        } else {
          await readConfirmed({ entry })
        }
      }
    } finally {
      entry.queuedMerges.shift()
    }

    const current = entry.confirmed.value
    const next = mergePreferenceValues({ current, value: batch.value })

    if (!dequal(current, next)) {
      entry.merging = persist({ entry, value: next }).finally(() => {
        delete entry.merging
      })
      await entry.merging
    }
  }

  async function setPreference<T>(
    key: string,
    value: PreferenceUpdater<T> | T,
    merge = false,
  ): Promise<void> {
    const entry = getEntry({ key })
    let update: Promise<void>

    if (typeof value === 'function') {
      const updater = value as PreferenceUpdater<T>

      update = Promise.allSettled(entry.writes).then(async () => {
        const current = await readConfirmed({ entry })
        await persist({ entry, value: updater((current ?? null) as null | T) })
      })
    } else if (!merge) {
      // A full replacement can run during batching, but must not race an already sent merge.
      update =
        entry.merging !== undefined
          ? entry.merging.catch(() => undefined).then(() => persist({ entry, value }))
          : persist({ entry, value })
      entry.replacements.add(update)
    } else {
      // Combine all edits in this batch, even a return to the previously saved value.
      if (entry.batch) {
        entry.batch.value = mergePreferenceValues({ current: entry.batch.value, value })
        return entry.batch.promise
      }

      const matching = matchingWrite({ entry, value })
      if (matching) {
        return matching.promise
      }

      const earlier = Promise.allSettled(entry.writes)
      const batch: Write = {
        promise: new Promise<void>((resolve) => setTimeout(resolve)).then(async () => {
          delete entry.batch
          entry.queuedMerges.push(batch)
          await earlier
          await flushMerge({ batch, entry })
        }),
        value,
      }

      entry.batch = batch
      update = batch.promise
    }

    entry.writes.add(update)
    try {
      await update
    } finally {
      entry.replacements.delete(update)
      entry.writes.delete(update)
    }
  }

  function syncPreference(key: string, value: unknown) {
    const entry = getEntry({ key })

    if (!entry.writes.size) {
      entry.confirmed = { value }
    }
  }

  return { getPreference, setPreference, syncPreference }
}

function withQueuedMerges({ current, entry }: { current: unknown; entry: Preference }) {
  for (const { value } of entry.queuedMerges) {
    current = mergePreferenceValues({ current, value })
  }
  return current
}

// Capture the promise synchronously. Even one await can let an immediate HTTP error clear it.
function matchingWrite({ entry, value }: { entry: Preference; value: unknown }): undefined | Write {
  // A replacement waiting on the current merge can still overwrite this value.
  if (entry.merging !== undefined && entry.replacements.size) {
    return
  }

  let current = entry.optimistic ? entry.optimistic.value : entry.confirmed?.value
  let match = entry.optimistic

  // A partial batch can undo one field of a compound match. Restoring that field
  // later does not make the original write responsible for the whole value again.
  for (const batch of entry.queuedMerges) {
    current = mergePreferenceValues({ current, value: batch.value })
    if (dequal(mergePreferenceValues({ current: batch.value, value }), batch.value)) {
      match = batch
    } else if (!dequal(mergePreferenceValues({ current, value }), current)) {
      match = undefined
    }
  }

  if (match && dequal(mergePreferenceValues({ current: match.value, value }), match.value)) {
    return match
  }
}

function mergePreferenceValues({ current, value }: { current: unknown; value: unknown }): unknown {
  if (current && value && typeof current === 'object' && typeof value === 'object') {
    return deepMergeSimple(current, value)
  }

  return value
}
