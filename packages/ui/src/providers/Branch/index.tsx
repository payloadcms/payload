'use client'

import { branchesCollectionSlug, formatAdminURL, MAIN_BRANCH } from 'payload/shared'
import React, { createContext, use, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { toast } from 'sonner'

import { confirmNavigation } from '../../elements/LeaveWithoutSaving/confirmNavigation.js'
import { useEffectEvent } from '../../hooks/useEffectEvent.js'
import { getBranchURL } from '../../utilities/getBranchURL.js'
import { useConfig } from '../Config/index.js'
import { useDocumentEvents } from '../DocumentEvents/index.js'
import { RouterAdapterContext, useRouter } from '../RouterAdapter/index.js'
import { useRouteTransition } from '../RouteTransition/index.js'
import { useTranslation } from '../Translation/index.js'

export type BranchOption = {
  /** Absent for `main`, which is a sentinel rather than a document. */
  id?: number | string
  /**
   * Merged with nothing pending since — still a usable workspace, but worth
   * distinguishing from a branch with work on it.
   */
  isMerged?: boolean
  /** A merge is queued for this branch — worth knowing before switching onto it. */
  isScheduled?: boolean
  name: string
}

export type BranchContext = {
  /** Selected branch, including the optimistic switcher label during navigation. */
  activeBranch: string
  /** Branches the user can read, excluding `main`. */
  branches: BranchOption[]
  /** Whether branching is enabled for this Payload instance. */
  isEnabled: boolean
  /** The relationship to set when creating a branch from the selector. */
  scope?: { fieldName: string; id: number | string }
  /** Keep the current branch visible when the view does not allow switching. */
  selectorDisabled?: boolean
  /** Switches the current view to the selected branch via its URL. */
  setBranch: (name: string, options?: { refresh?: boolean }) => void
}

const RequestBranchContext = createContext<string>(MAIN_BRANCH)

const Context = createContext<BranchContext>({
  activeBranch: MAIN_BRANCH,
  branches: [],
  isEnabled: false,
  setBranch: () => null,
})

export type BranchProviderProps = {
  /** Branch resolved for the request that rendered this page. */
  activeBranch: string
  branches: BranchOption[]
  children: React.ReactNode
  /** Request origin, including when no serverURL is configured. */
  origin?: string
  scope?: BranchContext['scope']
  selectorDisabled?: boolean
}

/** Holds the request branch and preserves it in admin links and navigation. */
export const BranchProvider: React.FC<BranchProviderProps> = ({
  activeBranch: activeBranchFromServer,
  branches,
  children,
  origin,
  scope,
  selectorDisabled,
}) => {
  const {
    config: {
      branching,
      routes: { admin: adminRoute },
      serverURL,
    },
  } = useConfig()

  const { t } = useTranslation()
  const selectionGeneration = useRef(0)
  const router = useRouter()
  const routerContext = use(RouterAdapterContext)
  const { startRouteTransition } = useRouteTransition()

  const isEnabled = Boolean(branching?.enabled)

  // Tracked optimistically so the trigger label updates before the server
  // components finish re-rendering.
  const [activeBranch, setActiveBranchState] = useState(activeBranchFromServer)

  const [previousServerBranch, setPreviousServerBranch] = useState(activeBranchFromServer)

  if (previousServerBranch !== activeBranchFromServer) {
    setPreviousServerBranch(activeBranchFromServer)
    setActiveBranchState(activeBranchFromServer)
  }

  const navigateToBranch = useCallback(
    async ({ branch, shouldReplace = false }: { branch: string; shouldReplace?: boolean }) => {
      const generation = ++selectionGeneration.current

      try {
        await startRouteTransition(() => {
          const url = new URL(window.location.href)

          if (branch === MAIN_BRANCH) {
            url.searchParams.delete('branch')
          } else {
            url.searchParams.set('branch', branch)
          }

          const href = `${url.pathname}${url.search}${url.hash}`

          return shouldReplace
            ? router.replace(href, { scroll: false })
            : router.push(href, { scroll: false })
        })
      } catch {
        if (generation === selectionGeneration.current) {
          setActiveBranchState(activeBranchFromServer)
          toast.error(t('error:unspecific'))
        }
      }
    },
    [activeBranchFromServer, router, startRouteTransition, t],
  )

  const setBranch = useCallback(
    (name: string, { refresh = true }: { refresh?: boolean } = {}) => {
      if (name === activeBranch) {
        return
      }

      confirmNavigation({
        navigate: () => {
          setActiveBranchState(name)

          if (refresh) {
            void navigateToBranch({ branch: name })
          }
        },
      })
    },
    [activeBranch, navigateToBranch],
  )

  // Creating a branch is a declaration of intent to work on it, so the switch
  // follows the save. Listening for the document event rather than wiring up
  // the create view means this covers every route a branch can be created
  // from — the full create page, and any drawer that ever opens onto it.
  const { mostRecentUpdate } = useDocumentEvents()

  const createdName =
    mostRecentUpdate?.entitySlug === branchesCollectionSlug &&
    mostRecentUpdate.operation === 'create'
      ? (mostRecentUpdate.doc as { name?: string } | undefined)?.name
      : undefined
  const [previousUpdate, setPreviousUpdate] = useState(mostRecentUpdate)

  if (previousUpdate !== mostRecentUpdate) {
    setPreviousUpdate(mostRecentUpdate)
    if (createdName) {
      setActiveBranchState(createdName)
    }
  }

  const navigateToCreatedBranch = useEffectEvent(({ branch }: { branch: string }) => {
    const url = new URL(window.location.href)

    // The full create view is already navigating to the saved branch. Replacing
    // its URL here would cancel that navigation and reopen the empty create form.
    if (
      !mostRecentUpdate?.drawerSlug &&
      url.pathname ===
        formatAdminURL({ adminRoute, path: `/collections/${branchesCollectionSlug}/create` })
    ) {
      return
    }

    if (url.searchParams.get('branch') !== branch) {
      void navigateToBranch({ branch, shouldReplace: true })
    }
  })

  useEffect(() => {
    if (createdName) {
      navigateToCreatedBranch({ branch: createdName })
    }
  }, [createdName])

  const navigationContext = useMemo(() => {
    if (!routerContext || !isEnabled) {
      return routerContext
    }

    return {
      ...routerContext,
      resolveHref: (href: string) =>
        getBranchURL({
          adminRoute,
          branch: activeBranchFromServer,
          currentURL: new URL(
            `${routerContext.pathname}?${routerContext.searchParams.toString()}`,
            origin || serverURL || 'http://payload.local',
          ).href,
          href,
        }),
    }
  }, [activeBranchFromServer, adminRoute, isEnabled, origin, routerContext, serverURL])

  return (
    <RouterAdapterContext value={navigationContext}>
      <RequestBranchContext value={activeBranchFromServer}>
        <Context
          value={{
            activeBranch,
            branches,
            isEnabled,
            scope,
            selectorDisabled,
            setBranch,
          }}
        >
          {children}
        </Context>
      </RequestBranchContext>
    </RouterAdapterContext>
  )
}

export const useBranch = (): BranchContext => use(Context)

/**
 * The value to pass as the `branch` argument on an API call, or `undefined`
 * when the call should run against production.
 *
 * `main` is returned as `undefined` on purpose: passing no branch already means
 * `main` everywhere in Payload, so omitting it keeps ordinary requests free of
 * a parameter that changes nothing.
 */
export const useBranchParam = (): string | undefined => {
  const { isEnabled } = useBranch()
  const requestBranch = use(RequestBranchContext)

  // Actions must use the branch that produced the displayed data until the new
  // server render arrives, even while the selector shows an optimistic choice.
  return isEnabled && requestBranch !== MAIN_BRANCH ? requestBranch : undefined
}

/**
 * Whether to render the branch switcher at all.
 *
 * Shown whenever branching is enabled, even with no branches yet: the switcher
 * hosts the "new branch" action, so hiding it until a branch exists would leave
 * a project with no way to create its first one.
 */
export const useShowBranchSelector = (): boolean => {
  const { isEnabled } = useBranch()

  return isEnabled
}
