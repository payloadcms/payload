import type {
  BranchingConfig,
  BranchMergeValidate,
  CollectionAfterChangeHook,
  CollectionAfterDeleteHook,
  FieldHook,
  GlobalAfterChangeHook,
  MergeInfo,
  PayloadRequest,
  RequestContext,
} from 'payload'

/**
 * Mutable hook sink, so tests can observe which document hooks merge fires
 * without rebuilding the config.
 */
export const hookSpy: {
  afterChange?: CollectionAfterChangeHook
  afterMerge?: NonNullable<BranchingConfig['hooks']>['afterMerge']
  allowRestrictedCreate?: boolean
  allowRestrictedLocalizedCreate?: boolean
  allowRestrictedNestedFieldWrite?: boolean
  beforeChange?: (args: any) => Promise<void> | void
  beforeMerge?: (args: any) => Promise<void> | void
  branchValidation?: BranchMergeValidate
  headerAfterChange?: GlobalAfterChangeHook
  headerBeforeOperation?: () => void
  headerItemHooks?: { afterChange: FieldHook; beforeChange: FieldHook; beforeValidate: FieldHook }
  homepageGlobalAccessWrites?: {
    heroTitle?: unknown
    locale?: string
    localizedTitle?: unknown
  }[]
  localizedChangeOperations?: string[]
  localizedChangeRows?: { ids: (number | string | undefined)[]; locale?: string }[]
  localizedCreateAccessTitles?: unknown[]
  mainMergeGlobalOriginalHeroTitles?: unknown[]
  mainMergeLocalizedCollectionDependencyTargetID?: number | string
  mainMergeLocalizedGlobalDependencyTargetID?: number | string
  pageBeforeChange?: () => void
  pageBeforeOperation?: (args: { operation: string; req: PayloadRequest }) => Promise<void> | void
  pageUpdateAccess?: () => void
  postAfterDelete?: CollectionAfterDeleteHook
  postBeforeOperation?: (args: {
    args: { data?: Record<string, unknown>; id?: number | string }
    req: PayloadRequest
  }) => Promise<void> | void
  postBeforeRead?: () => void
  postDefaultValueCount?: number
  postTitleAfterChange?: FieldHook
  postTitleAfterReadCount?: number
  redirectAfterChange?: CollectionAfterChangeHook
  restrictedCreateAccessResults?: boolean[]
  restrictLedgerSnapshotEntityRead?: boolean
  restrictLedgerSnapshotGlobalRead?: boolean
  restrictLocalizedReadSelect?: boolean
} = {}

// Snapshot the public values while the hook runs. Requests can be reused between operations.
export const writeContext = ({
  context,
  merge,
  operation,
  req,
}: {
  context: RequestContext
  merge?: MergeInfo
  operation?: string
  req: PayloadRequest
}) => ({
  merge,
  operation,
  target: req.branch,
  trace: context.trace,
  user: req.user?.id,
})
