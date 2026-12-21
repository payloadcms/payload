import type { Field } from '../fields/config/types.js'
import type { JsonObject, Payload, PayloadRequest } from '../types/index.js'
import type { DeferredFilterOptionTargets } from './deferredFilterOptionTargets.js'
import type { EffectiveOperation, ResolvedChange } from './effectiveOperations.js'
import type { MergeValidationSources } from './mergeValidationSources.js'
import type { PromotionValidation } from './validateMergeCandidate.js'

import { getDataLoader } from '../collections/dataloader.js'
import { getOriginalPartialIndexValues } from '../collections/operations/utilities/validateUniqueConstraints.js'
import { fieldIsVirtual, tabHasName } from '../fields/config/types.js'
import { cloneValidationRequest } from '../utilities/cloneValidationRequest.js'
import { hasLocalizeStatusEnabled } from '../utilities/getVersionsConfig.js'
import { collectDeferredFilterOptionTargets } from './deferredFilterOptionTargets.js'
import { readBranchGlobalWrite, resolveGlobalMergeWrites } from './globalMergeWrites.js'
import {
  branchMergeValidationContextKey,
  isBranchMergeValidationRequest,
} from './mergeWriteGuard.js'
import { readLocalizedBranchWrite } from './readLocalizedBranchWrite.js'
import { isolateBranchState, resetBranchState } from './resolveBranch.js'
import { stripBranchMergeData, stripBranchMergeGlobalData } from './stripBranchMergeData.js'
import { branchDocIDField, branchField, branchParentField, MAIN_BRANCH } from './types.js'
import { validateMergeCandidate } from './validateMergeCandidate.js'

export type BranchMergeValidationCandidate = {
  changeID: number | string
  collectionSlug?: string
  data?: Record<string, unknown>
  docID?: number | string
  /** Draft-save intent for the write; each locale can have its own publication status. */
  draft: boolean
  entityType: 'collection' | 'global'
  globalSlug?: string
  locale?: string
  operation: EffectiveOperation
}

export type BranchMergeValidationError = {
  changeID: number | string
  collectionSlug?: string
  docID?: number | string
  globalSlug?: string
  locale?: string
  message: string
  path?: string
}

export type BranchMergeValidationResult = {
  errors: BranchMergeValidationError[]
  valid: boolean
}

export type BranchMergeValidate = (args: {
  branch: string
  candidates: BranchMergeValidationCandidate[]
  req: PayloadRequest
  target: 'main'
}) => BranchMergeValidationResult | Promise<BranchMergeValidationResult>

export const createMainBranchRequest = ({ req }: { req: PayloadRequest }): PayloadRequest => {
  const targetReq = isolateBranchState({ req })

  targetReq.branch = MAIN_BRANCH
  targetReq.query = { ...targetReq.query }
  delete targetReq.query.branch
  delete (targetReq.context as Record<string, unknown>)._branchBypass

  return targetReq
}

export const createBranchMergeValidationRequest = ({
  req,
}: {
  req: PayloadRequest
}): PayloadRequest => {
  const validationReq = cloneValidationRequest({
    deferPropertyCopies: true,
    request: req,
  }) as PayloadRequest
  const validationContext = validationReq.context as Record<PropertyKey, unknown>

  validationReq.branch = MAIN_BRANCH
  delete validationReq.query.branch
  resetBranchState({ req: validationReq })
  delete validationContext._branchBypass
  // Promotion also validates stored translations using a clone of the live write request.
  if (validationContext.isMerge) {
    delete validationContext.isMerge
    delete validationContext.branch
    delete validationContext.changedBy
  }
  validationContext[branchMergeValidationContextKey] = true
  validationReq.operation = 'validate'
  validationReq.payloadDataLoader = getDataLoader(validationReq)

  return validationReq
}

type PendingValidation = {
  payload: Payload
  pending: ResolvedChange[]
  pendingGlobals: Record<string, unknown>[]
  req: PayloadRequest
}

type PreparedCandidate = {
  candidate: BranchMergeValidationCandidate
  originalIndexValues?: Map<string, unknown>
  promotedDraftWithLocales?: JsonObject
  promotion?: PromotionValidation
  source?: JsonObject
}

async function* prepareCandidates({
  native,
  payload,
  pending,
  pendingGlobals,
  req,
}: { native: boolean } & PendingValidation): AsyncGenerator<PreparedCandidate> {
  for (const resolved of pending) {
    const collectionConfig = payload.collections[resolved.collectionSlug]!.config
    const localization = payload.config.localization

    for (const write of resolved.writes) {
      if (write.trashState === 'access') {
        continue
      }

      const baseCandidate = {
        changeID: resolved.change.id as number | string,
        collectionSlug: resolved.collectionSlug,
        docID: resolved.docID,
        draft: write.draft,
        entityType: 'collection' as const,
        operation: write.operation,
      }

      const source = write.operation === 'create' ? (resolved.shadow ?? undefined) : undefined

      if (write.trashState === 'apply') {
        yield { candidate: { ...baseCandidate, data: { deletedAt: write.data.deletedAt ?? null } } }
        continue
      }

      const locales = write.locales
      if (write.operation === 'delete' || !locales?.length) {
        yield {
          candidate: {
            ...baseCandidate,
            data:
              write.operation === 'delete'
                ? undefined
                : prepareCollectionCandidate({
                    collectionSlug: resolved.collectionSlug,
                    data: write.data,
                    payload,
                  }),
          },
          source,
        }
        continue
      }

      const defaultLocale = localization && localization.defaultLocale
      const promotedDraftWithLocales =
        source && write.draft && write.data !== source ? write.data : undefined
      const carriesTranslations =
        write.operation === 'create' &&
        locales.length > 1 &&
        !hasLocalizeStatusEnabled(collectionConfig)
      const promotion: PromotionValidation | undefined =
        native && carriesTranslations ? {} : undefined
      const localeOrder =
        carriesTranslations && defaultLocale && locales[0] !== defaultLocale
          ? [defaultLocale, ...locales.filter((locale) => locale !== defaultLocale)]
          : locales
      for (const locale of localeOrder) {
        // These translations are carried with the stored row, including in write-time validation.
        if (
          native &&
          source &&
          isPromotedTranslation({ candidate: { ...baseCandidate, locale }, payload })
        ) {
          yield {
            candidate: {
              ...baseCandidate,
              data: write.data,
              locale,
            },
            promotion,
            source: write.data,
          }
          continue
        }

        const data = await readLocalizedBranchWrite({
          branch: resolved.change.branch as string,
          collectionSlug: resolved.collectionSlug,
          docID: resolved.docID,
          draft: write.draft,
          locale,
          payload,
          req,
        })

        if (data) {
          const candidate = {
            ...baseCandidate,
            data: prepareCollectionCandidate({
              collectionSlug: resolved.collectionSlug,
              data,
              payload,
            }),
            locale,
          }
          yield { candidate, promotedDraftWithLocales, promotion, source }
        }
      }
    }
  }

  for (const change of pendingGlobals) {
    const branch = change.branch as string
    const globalSlug = change.globalSlug as string
    const writes = await resolveGlobalMergeWrites({ branch, globalSlug, payload, req })

    for (const write of writes) {
      for (const locale of write.locales) {
        const data = await readBranchGlobalWrite({
          branch,
          draft: write.draft,
          globalSlug,
          locale,
          payload,
          req,
        })

        if (data) {
          yield {
            candidate: {
              changeID: change.id as number | string,
              data: stripNonWritableFields({
                data: stripBranchMergeGlobalData({
                  data,
                  fields: payload.globals.config.find(({ slug }) => slug === globalSlug)!.fields,
                }),
                fields: payload.globals.config.find(({ slug }) => slug === globalSlug)!.fields,
                payload,
              }),
              draft: write.draft,
              entityType: 'global',
              globalSlug,
              locale,
              operation: 'update',
            },
          }
        }
      }
    }
  }
}

// Promotion writes one locale when all translations share the same publication status.
function isPromotedTranslation({
  candidate,
  payload,
}: {
  candidate: BranchMergeValidationCandidate
  payload: Payload
}): boolean {
  const localization = payload.config.localization
  return Boolean(
    candidate.operation === 'create' &&
    candidate.collectionSlug &&
    localization &&
    candidate.locale &&
    candidate.locale !== localization.defaultLocale &&
    !hasLocalizeStatusEnabled(payload.collections[candidate.collectionSlug]!.config),
  )
}

type DelegatedPromotion = {
  draftWithLocales?: JsonObject
  indexValuesByLocale?: Map<string, Map<string, unknown>>
  previousBatch?: PromotionValidation
}

// Only the replacement callback receives this request. Keep access conditions private to its
// invocation when it delegates to the default validator, including with copied candidates.
const delegatedValidation = new WeakMap<
  PayloadRequest,
  {
    deferredFilterOptionTargets: DeferredFilterOptionTargets
    overrideAccess: boolean
    promotions: Map<string, DelegatedPromotion>
    validationSources?: MergeValidationSources
  }
>()

export async function validatePendingMerge({
  branch,
  overrideAccess,
  payload,
  pending,
  pendingGlobals,
  req,
  validationSources,
}: {
  branch: string
  overrideAccess: boolean
  validationSources?: MergeValidationSources
} & PendingValidation): Promise<BranchMergeValidationResult> {
  const validate = payload.config.branching.validate
  const native = validate === defaultBranchMergeValidation
  const candidates = prepareCandidates({ native, payload, pending, pendingGlobals, req })
  const deferredFilterOptionTargets = collectDeferredFilterOptionTargets({
    changes: pending.filter(({ writes }) => writes.some(({ operation }) => operation === 'create')),
  })
  if (native) {
    return validateCandidates({
      candidates,
      deferredFilterOptionTargets,
      overrideAccess,
      req,
      validationSources,
    })
  }

  const customCandidates: BranchMergeValidationCandidate[] = []
  const promotions = new Map<string, DelegatedPromotion>()
  for await (const { candidate, promotedDraftWithLocales } of candidates) {
    const indexValues =
      payload.db.name === 'mongoose' &&
      candidate.data &&
      isPromotedTranslation({ candidate, payload })
        ? getOriginalPartialIndexValues({
            collection: payload.collections[candidate.collectionSlug!]!.config,
            data: candidate.data,
          })
        : undefined
    if (promotedDraftWithLocales || indexValues) {
      const promotion = getDelegatedPromotion({ candidate, promotions })
      promotion.draftWithLocales = promotedDraftWithLocales
      if (indexValues) {
        promotion.indexValuesByLocale ??= new Map()
        promotion.indexValuesByLocale.set(candidate.locale!, indexValues)
      }
    }
    customCandidates.push(candidate)
  }
  const validationReq = createBranchMergeValidationRequest({ req })
  delegatedValidation.set(validationReq, {
    deferredFilterOptionTargets,
    overrideAccess,
    promotions,
    validationSources,
  })
  try {
    return await validate({
      branch,
      candidates: customCandidates,
      req: validationReq,
      target: MAIN_BRANCH,
    })
  } finally {
    delegatedValidation.delete(validationReq)
  }
}

export const defaultBranchMergeValidation: BranchMergeValidate = ({ branch, candidates, req }) => {
  const delegated = delegatedValidation.get(req)
  return validateCandidates({
    branch: isBranchMergeValidationRequest({ req }) ? branch : undefined,
    candidates: delegated
      ? prepareDelegatedCandidates({
          candidates,
          payload: req.payload,
          promotions: delegated.promotions,
        })
      : candidates.map((candidate) => ({ candidate })),
    deferredFilterOptionTargets:
      delegated?.deferredFilterOptionTargets ??
      collectDeferredFilterOptionTargets({
        changes: candidates.filter(({ data, operation }) => data && operation === 'create'),
      }),
    overrideAccess: delegated?.overrideAccess ?? false,
    req,
    validationSources: delegated?.validationSources,
  })
}

/** Reorder only the slots occupied by translations of the same submitted promotion. */
function* prepareDelegatedCandidates({
  candidates,
  payload,
  promotions,
}: {
  candidates: BranchMergeValidationCandidate[]
  payload: Payload
  promotions: Map<string, DelegatedPromotion>
}): Generator<PreparedCandidate> {
  const slots = candidates.map<PreparedCandidate>((candidate) => ({ candidate }))
  const { localization } = payload.config
  if (!localization) {
    yield* slots
    return
  }
  const groups = new Map<DelegatedPromotion, PreparedCandidate[]>()
  for (const slot of slots) {
    const { collectionSlug, locale, operation } = slot.candidate
    if (operation !== 'create' || !collectionSlug || !locale) {
      continue
    }
    const saved = getDelegatedPromotion({ candidate: slot.candidate, promotions })
    slot.promotedDraftWithLocales = saved.draftWithLocales
    if (
      localization.localeCodes.length < 2 ||
      hasLocalizeStatusEnabled(payload.collections[collectionSlug]!.config)
    ) {
      continue
    }
    const group = groups.get(saved) ?? []
    group.push(slot)
    groups.set(saved, group)
  }
  for (const [saved, group] of groups) {
    const primaryIndex = group.findIndex(
      ({ candidate }) => candidate.locale === localization.defaultLocale,
    )
    if (primaryIndex > 0) {
      const primary = group[primaryIndex]!.candidate
      for (let i = primaryIndex; i > 0; i--) {
        group[i]!.candidate = group[i - 1]!.candidate
      }
      group[0]!.candidate = primary
    }
    // A fresh primary belongs to this batch. A translation-only batch reuses its last completed primary.
    const promotion = primaryIndex < 0 ? saved.previousBatch : {}
    for (const slot of group) {
      slot.originalIndexValues = saved.indexValuesByLocale?.get(slot.candidate.locale!)
      slot.promotion = promotion
    }
  }
  yield* slots
  // Publish completed preparations after the batch, so concurrent delegates keep their own inputs.
  for (const [saved, group] of groups) {
    const first = group[0]!
    if (first.candidate.locale === localization.defaultLocale) {
      saved.previousBatch = first.promotion?.prepared ? first.promotion : undefined
    }
  }
}

function getDelegatedPromotion({
  candidate: { changeID, collectionSlug, docID, draft },
  promotions,
}: {
  candidate: BranchMergeValidationCandidate
  promotions: Map<string, DelegatedPromotion>
}): DelegatedPromotion {
  const key = JSON.stringify([changeID, collectionSlug, docID, draft])
  let promotion = promotions.get(key)
  if (!promotion) {
    promotion = {}
    promotions.set(key, promotion)
  }
  return promotion
}

async function validateCandidates({
  branch,
  candidates,
  deferredFilterOptionTargets,
  overrideAccess,
  req,
  validationSources,
}: {
  branch?: string
  candidates: AsyncIterable<PreparedCandidate> | Iterable<PreparedCandidate>
  deferredFilterOptionTargets: DeferredFilterOptionTargets
  overrideAccess: boolean
  req: PayloadRequest
  validationSources?: MergeValidationSources
}): Promise<BranchMergeValidationResult> {
  const errors: BranchMergeValidationError[] = []

  // Sequential passes preserve caller-owned transaction/session semantics.
  for await (const {
    candidate,
    originalIndexValues,
    promotedDraftWithLocales,
    promotion,
    source,
  } of candidates) {
    if (!candidate.data || candidate.operation === 'delete') {
      continue
    }

    const authorized = validationSources?.read(candidate)
    const result = await validateMergeCandidate({
      accessWhere: authorized?.where,
      branch,
      candidate,
      deferredFilterOptionTargets,
      isStoredTranslation:
        Boolean(source || branch) && isPromotedTranslation({ candidate, payload: req.payload }),
      originalIndexValues,
      overrideAccess,
      promotedDraftWithLocales,
      promotion,
      req,
      source: source ?? authorized?.source,
    })

    // A branch-scoped unique index also reports its internal discriminator. Keep the
    // actionable content errors, retaining the original errors if none remain.
    const contentErrors = result.errors.filter(
      ({ path }) => path !== branchField && path !== branchDocIDField && path !== branchParentField,
    )

    for (const fieldError of contentErrors.length ? contentErrors : result.errors) {
      errors.push({
        changeID: candidate.changeID,
        collectionSlug: candidate.collectionSlug,
        docID: candidate.docID,
        globalSlug: candidate.globalSlug,
        locale: candidate.locale,
        message: fieldError.message,
        path: fieldError.path ? `data.${fieldError.path}` : undefined,
      })
    }
  }

  return { errors, valid: errors.length === 0 }
}

const prepareCollectionCandidate = ({
  collectionSlug,
  data,
  payload,
}: {
  collectionSlug: string
  data: Record<string, unknown>
  payload: Payload
}): Record<string, unknown> =>
  stripNonWritableFields({
    data: stripBranchMergeData({
      data,
      fields: payload.collections[collectionSlug]!.config.fields,
    }),
    fields: payload.collections[collectionSlug]!.config.fields,
    payload,
  })

const stripNonWritableFields = ({
  data,
  fields,
  payload,
}: {
  data: Record<string, unknown>
  fields: Field[]
  payload: Payload
}): Record<string, unknown> => {
  let writableData = { ...data }

  for (const field of fields) {
    if ('name' in field && field.name && (field.type === 'join' || fieldIsVirtual(field))) {
      delete writableData[field.name]
      continue
    }

    if (field.type === 'row' || field.type === 'collapsible') {
      writableData = stripNonWritableFields({
        data: writableData,
        fields: field.fields,
        payload,
      })
      continue
    }

    if (field.type === 'tabs') {
      for (const tab of field.tabs) {
        if (!tabHasName(tab)) {
          writableData = stripNonWritableFields({
            data: writableData,
            fields: tab.fields,
            payload,
          })
          continue
        }

        const tabData = writableData[tab.name]

        if (isRecord(tabData)) {
          writableData[tab.name] = stripNonWritableFields({
            data: tabData,
            fields: tab.fields,
            payload,
          })
        }
      }

      continue
    }

    if (field.type === 'group') {
      if (!('name' in field) || !field.name) {
        writableData = stripNonWritableFields({
          data: writableData,
          fields: field.fields,
          payload,
        })
        continue
      }

      const groupData = writableData[field.name]

      if (isRecord(groupData)) {
        writableData[field.name] = stripNonWritableFields({
          data: groupData,
          fields: field.fields,
          payload,
        })
      }

      continue
    }

    if (field.type === 'array' && field.name) {
      const rows = writableData[field.name]

      if (Array.isArray(rows)) {
        writableData[field.name] = rows.map((row) =>
          isRecord(row)
            ? stripNonWritableFields({
                data: row,
                fields: field.fields,
                payload,
              })
            : row,
        )
      }

      continue
    }

    if (field.type === 'blocks' && field.name) {
      const rows = writableData[field.name]

      if (Array.isArray(rows)) {
        writableData[field.name] = rows.map((row) => {
          if (!isRecord(row) || typeof row.blockType !== 'string') {
            return row
          }

          const block =
            payload.config.blocks?.find(({ slug }) => slug === row.blockType) ??
            field.blocks.find(
              (candidate) => typeof candidate !== 'string' && candidate.slug === row.blockType,
            )

          return !block || typeof block === 'string'
            ? row
            : stripNonWritableFields({
                data: row,
                fields: block.fields,
                payload,
              })
        })
      }
    }
  }

  return writableData
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  Boolean(value && typeof value === 'object' && !Array.isArray(value))
