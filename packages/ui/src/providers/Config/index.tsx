/* eslint-disable perfectionist/sort-object-types  */ // Need to disable this rule because the order of the overloads is important
'use client'
import type {
  ClientCollectionConfig,
  ClientConfig,
  ClientGlobalConfig,
  CollectionSlug,
  GlobalSlug,
} from 'payload'

import React, { createContext, use, useEffect, useMemo } from 'react'

import { useControllableState } from '../../hooks/useControllableState.js'

type GetEntityConfigFn = {
  // Overload #1: collectionSlug only
  // @todo remove "{} |" in 4.0, which would be a breaking change
  (args: { collectionSlug: {} | CollectionSlug; globalSlug?: never }): ClientCollectionConfig

  // Overload #2: globalSlug only
  // @todo remove "{} |" in 4.0, which would be a breaking change
  (args: { collectionSlug?: never; globalSlug: {} | GlobalSlug }): ClientGlobalConfig

  // Overload #3: both/none (fall back to union | null)
  (args: {
    collectionSlug?: {} | CollectionSlug
    globalSlug?: {} | GlobalSlug
  }): ClientCollectionConfig | ClientGlobalConfig | null
}

export type ClientConfigContext = {
  config: ClientConfig
  /**
   * Get a collection or global config by its slug. This is preferred over
   * using `config.collections.find` or `config.globals.find`, because
   * getEntityConfig uses a lookup map for O(1) lookups.
   */
  getEntityConfig: GetEntityConfigFn
  setConfig: (config: ClientConfig) => void
}

const RootConfigContext = createContext<ClientConfigContext | undefined>(undefined)

/**
 * Build lookup maps for collections and globals so `getEntityConfig` can do O(1) lookups by slug.
 */
function createConfigContextValue({
  config,
  setConfig,
}: {
  config: ClientConfig
  setConfig: (config: ClientConfig) => void
}): ClientConfigContext {
  const collectionsBySlug: Record<string, ClientCollectionConfig> = {}
  const globalsBySlug: Record<string, ClientGlobalConfig> = {}

  for (const collection of config.collections) {
    collectionsBySlug[collection.slug] = collection
  }

  for (const global of config.globals) {
    globalsBySlug[global.slug] = global
  }

  const getEntityConfig: GetEntityConfigFn = (args) => {
    if ('collectionSlug' in args && args.collectionSlug) {
      return collectionsBySlug[args.collectionSlug] ?? null
    }

    if ('globalSlug' in args && args.globalSlug) {
      return globalsBySlug[args.globalSlug] ?? null
    }

    return null as any
  }

  return { config, getEntityConfig, setConfig }
}

export const ConfigProvider: React.FC<{
  readonly children: React.ReactNode
  readonly config: ClientConfig
}> = ({ children, config: configFromProps }) => {
  // Need to update local config state if config from props changes, for HMR.
  // That way, config changes will be updated in the UI immediately without needing a refresh.
  // useControllableState handles this for us.
  const [config, setConfig] = useControllableState<ClientConfig>(configFromProps)

  const value = useMemo(
    () => createConfigContextValue({ config, setConfig }),
    [config, setConfig],
  )

  return <RootConfigContext value={value}>{children}</RootConfigContext>
}

export const useConfig = (): ClientConfigContext => use(RootConfigContext)

/**
 * This provider shadows the `ConfigProvider` on the _page_ level, allowing us to
 * update the config when needed, e.g. after authentication.
 * The layout `ConfigProvider` is not updated on page navigation / authentication,
 * as the layout does not re-render in those cases.
 *
 * If the config here has the same reference as the config from the layout, we
 * simply reuse the context from the layout to avoid unnecessary re-renders.
 *
 * @experimental This component is experimental and may change or be removed in future releases. Use at your own risk.
 */
export const PageConfigProvider: React.FC<{
  readonly children: React.ReactNode
  readonly config: ClientConfig
}> = ({ children, config: configFromProps }) => {
  const rootContext = useConfig()
  const { config: rootConfig, setConfig: setRootConfig } = rootContext

  /**
   * This `useEffect` is required in order for the _page_ to be able to refresh the client config,
   * which may have been cached on the _layout_ level, where the `ConfigProvider` is managed.
   * Since the layout does not re-render on page navigation / authentication, we need to manually
   * update the config, as the user may have been authenticated in the process, which affects the client config.
   */
  useEffect(() => {
    setRootConfig(configFromProps)
  }, [configFromProps, setRootConfig])

  // If this component receives a different config than what is in context from the layout, it is stale.
  // While stale, we provide a new context value with the page config until the root context is updated.
  // Always rendering RootConfigContext keeps the element type stable so React does not unmount/remount children.
  // Unfortunately, referential equality alone does not work bc the reference is lost during server/client serialization,
  // so we need to also compare the `unauthenticated` property.
  const isStale =
    rootConfig !== configFromProps &&
    rootConfig.unauthenticated !== configFromProps.unauthenticated

  const pageContext = useMemo(
    () =>
      isStale
        ? createConfigContextValue({ config: configFromProps, setConfig: setRootConfig })
        : null,
    [isStale, configFromProps, setRootConfig],
  )

  return <RootConfigContext value={pageContext ?? rootContext}>{children}</RootConfigContext>
}
