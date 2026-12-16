'use client'
import { dequal } from 'dequal/lite' // lite: no need for Map and Set support
import { formatAdminURL } from 'payload/shared'
import React, { createContext, use, useCallback, useEffect, useRef } from 'react'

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

export const PreferencesProvider: React.FC<{ children?: React.ReactNode }> = ({ children }) => {
  const contextRef = useRef({} as PreferencesContext)
  const preferencesRef = useRef<Record<string, { value: unknown }>>({})
  const queuedMerges = useRef<Record<string, unknown[]>>({})
  const pendingUpdate = useRef<Record<string, unknown>>({})
  const scheduledMergedUpdates = useRef<Record<string, Promise<void>>>({})
  const pendingWrites = useRef<Record<string, number>>({})
  const updateQueues = useRef<Record<string, Promise<void>>>({})
  const latestWrites = useRef<Record<string, Promise<void>>>({})
  const { config } = useConfig()
  const { user } = useAuth()
  const { i18n } = useTranslation()

  const {
    routes: { api },
  } = config

  useEffect(() => {
    if (!user) {
      // clear preferences between users
      preferencesRef.current = {}
      queuedMerges.current = {}
      pendingUpdate.current = {}
      pendingWrites.current = {}
      updateQueues.current = {}
      latestWrites.current = {}
    }
  }, [user])

  const readPreference = useCallback(
    async <T = unknown,>(key: string): Promise<T> => {
      const prefs = preferencesRef.current

      if (typeof prefs[key]?.value !== 'undefined') {
        return prefs[key].value as T
      }

      const promise: Promise<T> = requests
        .get(formatAdminURL({ apiRoute: api, path: `/payload-preferences/${key}` }), {
          credentials: 'include',
          headers: { 'Accept-Language': i18n.language },
        })
        .then(async (response) => {
          if (!response.ok) {
            throw new Error(`Preference read failed: ${response.status}`)
          }

          // The endpoint returns HTTP 200 with a null value for a missing preference.
          const { value } = await response.json()

          if (prefs[key]?.value === promise) {
            prefs[key] = { value }
          }

          return prefs[key]?.value as T
        })
        .catch((error) => {
          if (prefs[key]?.value === promise) {
            delete prefs[key]
          }

          throw error
        })

      prefs[key] = { value: promise }

      return promise
    },
    [i18n.language, api],
  )

  const getPreference = useCallback(
    async <T = unknown,>(key: string): Promise<T> => {
      let current = await readPreference(key)

      // Show queued changes to callers without using them as the base for another write.
      for (const value of queuedMerges.current[key] ?? []) {
        current = mergePreferenceValues({ current, value })
      }

      return current as T
    },
    [readPreference],
  )

  const syncPreference = useCallback(<T = Preferences,>(key: string, value: T): void => {
    if (pendingWrites.current[key] || typeof pendingUpdate.current[key] !== 'undefined') {
      return
    }

    preferencesRef.current[key] = { value }
  }, [])

  const persistPreference = useCallback(
    async ({ key, value }: { key: string; value: unknown }) => {
      const preferences = preferencesRef.current
      // Each write owns a distinct cache entry, even when two writes have the same value.
      const entry = { value }
      preferences[key] = entry

      try {
        const response = await requests.post(
          formatAdminURL({ apiRoute: api, path: `/payload-preferences/${key}` }),
          requestOptions(value, i18n.language),
        )

        if (!response.ok) {
          throw new Error(`Preference write failed: ${response.status}`)
        }
      } catch (error) {
        if (preferences[key] === entry) {
          delete preferences[key]
        }

        throw error
      }
    },
    [api, i18n.language],
  )

  const trackWrite = useCallback(
    async ({ key, update }: { key: string; update: Promise<void> }) => {
      const pending = pendingWrites.current
      const latest = latestWrites.current
      pending[key] = (pending[key] ?? 0) + 1
      latest[key] = update
      // Direct writes can overlap. A later partial update must wait for all earlier writes.
      updateQueues.current[key] = Promise.allSettled([updateQueues.current[key], update]).then(
        () => undefined,
      )

      try {
        await update
      } finally {
        pending[key] -= 1
        if (latest[key] === update) {
          delete latest[key]
        }
      }
    },
    [],
  )

  const setPreference = useCallback(
    async <T = Preferences,>(
      key: string,
      value: PreferenceUpdater<T> | T,
      merge = false,
    ): Promise<void> => {
      if (typeof value === 'function') {
        const updater = value as PreferenceUpdater<T>
        const previousUpdate = updateQueues.current[key] ?? Promise.resolve()
        const update = previousUpdate.then(async () => {
          const current = await readPreference<T>(key)

          await persistPreference({ key, value: updater(current ?? null) })
        })

        return trackWrite({ key, update })
      }

      if (merge === false) {
        return trackWrite({ key, update: persistPreference({ key, value }) })
      }

      const currentPreference = await getPreference(key)
      const newValue = mergePreferenceValues({ current: currentPreference, value })

      if (dequal(newValue, currentPreference)) {
        await latestWrites.current[key]
        return
      }

      pendingUpdate.current[key] = mergePreferenceValues({
        current: pendingUpdate.current[key],
        value,
      })

      const updatePreference = async () => {
        // Take this batch before awaiting persistence so later changes form a new batch.
        const changes = pendingUpdate.current[key]

        delete pendingUpdate.current[key]

        const batches = (queuedMerges.current[key] ??= [])
        batches.push(changes)

        const previousUpdate = updateQueues.current[key] ?? Promise.resolve()
        const update = previousUpdate.then(async () => {
          batches.shift()
          const current = await readPreference(key)
          const nextValue = mergePreferenceValues({ current, value: changes })

          if (!dequal(current, nextValue)) {
            await persistPreference({ key, value: nextValue })
          }
        })

        return trackWrite({ key, update })
      }

      // Callers coalesced into the same batch must all await its persisted write.
      if (typeof scheduledMergedUpdates.current[key] === 'undefined') {
        scheduledMergedUpdates.current[key] = new Promise<void>((resolve, reject) => {
          setTimeout(() => {
            delete scheduledMergedUpdates.current[key]
            updatePreference().then(resolve, reject)
          })
        })
      }

      await scheduledMergedUpdates.current[key]
    },
    [getPreference, persistPreference, readPreference, trackWrite],
  )

  contextRef.current.getPreference = getPreference
  contextRef.current.setPreference = setPreference
  contextRef.current.syncPreference = syncPreference
  return <Context value={contextRef.current}>{children}</Context>
}

export const usePreferences = (): PreferencesContext => use(Context)

function mergePreferenceValues({ current, value }: { current: unknown; value: unknown }): unknown {
  if (current && value && typeof current === 'object' && typeof value === 'object') {
    return deepMergeSimple(current, value)
  }

  return value
}
