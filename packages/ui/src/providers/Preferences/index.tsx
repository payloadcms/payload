'use client'
import { dequal } from 'dequal/lite' // lite: no need for Map and Set support
import { formatAdminURL } from 'payload/shared'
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

const requestOptions = (value: unknown, language: string) => ({
  body: JSON.stringify({ value }),
  headers: {
    'Accept-Language': language,
    'Content-Type': 'application/json',
  },
})

type Write = { promise: Promise<void>; value: unknown }

type Preference = {
  batch?: Write
  confirmed?: { value: unknown }
  key: string
  optimistic?: Write
  queuedMerges: Write[]
  reading?: Promise<unknown>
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
  const cache = useMemo(() => new Map<string, Preference>(), [])
  const preferences = useMemo(
    () => createPreferences({ api, cache, language }),
    [api, cache, language],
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
}: {
  api: string
  cache: Map<string, Preference>
  language: string
}): PreferencesContext {
  function getEntry({ key }: { key: string }): Preference {
    let entry = cache.get(key)

    if (!entry) {
      entry = { key, queuedMerges: [], revision: 0, savedRevision: 0, writes: new Set() }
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
    if (entry.confirmed) {
      return entry.confirmed.value
    }

    if (entry.reading === undefined) {
      entry.reading = requests
        .get(formatAdminURL({ apiRoute: api, path: `/payload-preferences/${entry.key}` }), {
          credentials: 'include',
          headers: { 'Accept-Language': language },
        })
        .then(async (response) => {
          if (!response.ok) {
            throw new Error(`Preference read failed: ${response.status}`)
          }

          // A missing preference is a successful response with a null value.
          const { value } = await response.json()
          assertCurrent({ entry })
          entry.confirmed ??= { value }
          return entry.confirmed.value
        })
        .finally(() => {
          delete entry.reading
        })
    }

    return entry.reading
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
      .post(
        formatAdminURL({ apiRoute: api, path: `/payload-preferences/${entry.key}` }),
        requestOptions(value, language),
      )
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
      update = persist({ entry, value })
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
          entry.queuedMerges.shift()

          const current = await readConfirmed({ entry })
          const next = mergePreferenceValues({ current, value: batch.value })

          if (!dequal(current, next)) {
            await persist({ entry, value: next })
          }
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
  const current = entry.optimistic ? entry.optimistic.value : entry.confirmed?.value
  const visible = withQueuedMerges({ current, entry })

  if (!dequal(mergePreferenceValues({ current: visible, value }), visible)) {
    return
  }

  // A newer batch can update an unrelated field. Only share the write supplying this change.
  for (let index = entry.queuedMerges.length - 1; index >= 0; index--) {
    const batch = entry.queuedMerges[index]!
    if (dequal(mergePreferenceValues({ current: batch.value, value }), batch.value)) {
      return batch
    }
  }

  if (entry.optimistic && dequal(mergePreferenceValues({ current, value }), current)) {
    return entry.optimistic
  }
}

function mergePreferenceValues({ current, value }: { current: unknown; value: unknown }): unknown {
  if (current && value && typeof current === 'object' && typeof value === 'object') {
    return deepMergeSimple(current, value)
  }

  return value
}
