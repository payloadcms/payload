import type { Field } from '../fields/config/types.js'
import type { JsonObject, Payload, PayloadRequest } from '../types/index.js'
import type { DeferredFilterOptionTargets } from './deferredFilterOptionTargets.js'
import type { EffectiveOperation, ResolvedChange } from './effectiveOperations.js'
import type { MergeValidationSources } from './mergeValidationSources.js'
import type { PromotionValidation } from './validateMergeCandidate.js'

import { getDataLoader } from '../collections/dataloader.js'
import { fieldIsVirtual, tabHasName } from '../fields/config/types.js'
import { cloneValidationRequest } from '../utilities/cloneValidationRequest.js'
import { hasLocalizeStatusEnabled } from '../utilities/getVersionsConfig.js'
import { collectDeferredFilterOptionTargets } from './deferredFilterOptionTargets.js'
import {
  getGlobalMergeLocales,
  readBranchGlobalWrite,
  resolveGlobalMergeWrites,
} from './globalMergeWrites.js'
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
    const locales =
      localization && collectionConfig.hasLocalizedFields ? localization.localeCodes : undefined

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
      const localeOrder =
        defaultLocale &&
        locales[0] !== defaultLocale &&
        write.operation === 'create' &&
        !hasLocalizeStatusEnabled(collectionConfig)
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
          yield { candidate, source }
        }
      }
    }
  }

  for (const change of pendingGlobals) {
    const branch = change.branch as string
    const globalSlug = change.globalSlug as string
    const writes = await resolveGlobalMergeWrites({ branch, globalSlug, payload, req })
    const locales = getGlobalMergeLocales({ globalSlug, payload, req })

    for (const write of writes) {
      for (const locale of locales) {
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

// Only the replacement callback receives this request. Keep access conditions private to its
// invocation when it delegates to the default validator, including with copied candidates.
const delegatedValidation = new WeakMap<
  PayloadRequest,
  {
    deferredFilterOptionTargets: DeferredFilterOptionTargets
    overrideAccess: boolean
    promotion: PromotionValidation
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
  for await (const { candidate } of candidates) {
    customCandidates.push(candidate)
  }
  const validationReq = createBranchMergeValidationRequest({ req })
  delegatedValidation.set(validationReq, {
    deferredFilterOptionTargets,
    overrideAccess,
    promotion: {},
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
      ? prepareDelegatedCandidates({ candidates, payload: req.payload })
      : candidates.map((candidate) => ({ candidate })),
    deferredFilterOptionTargets:
      delegated?.deferredFilterOptionTargets ??
      collectDeferredFilterOptionTargets({
        changes: candidates.filter(({ data, operation }) => data && operation === 'create'),
      }),
    overrideAccess: delegated?.overrideAccess ?? false,
    promotion: delegated?.promotion,
    req,
    validationSources: delegated?.validationSources,
  })
}

/** Reorder only the slots occupied by translations of the same submitted promotion. */
function* prepareDelegatedCandidates({
  candidates,
  payload,
}: {
  candidates: BranchMergeValidationCandidate[]
  payload: Payload
}): Generator<PreparedCandidate> {
  const slots = candidates.map<PreparedCandidate>((candidate) => ({ candidate }))
  const { localization } = payload.config
  if (localization && slots.length > 1) {
    const promotions = new Map<string, PreparedCandidate[]>()
    for (const slot of slots) {
      const { changeID, collectionSlug, docID, draft, locale, operation } = slot.candidate
      if (
        operation !== 'create' ||
        !collectionSlug ||
        !locale ||
        hasLocalizeStatusEnabled(payload.collections[collectionSlug]!.config)
      ) {
        continue
      }
      const key = JSON.stringify([changeID, collectionSlug, docID, draft])
      const group = promotions.get(key) ?? []
      group.push(slot)
      promotions.set(key, group)
    }
    for (const group of promotions.values()) {
      if (group.length === 1) {
        continue
      }
      const primaryIndex = group.findIndex(
        ({ candidate }) => candidate.locale === localization.defaultLocale,
      )
      if (primaryIndex < 0) {
        continue
      }
      const primary = group[primaryIndex]!.candidate
      for (let i = primaryIndex; i > 0; i--) {
        group[i]!.candidate = group[i - 1]!.candidate
      }
      group[0]!.candidate = primary
      const promotion: PromotionValidation = {}
      for (const slot of group) {
        slot.promotion = promotion
      }
    }
  }
  for (const slot of slots) {
    yield slot
    // The last slot for this document releases its prepared storage snapshot.
    delete slot.promotion
  }
}

async function validateCandidates({
  branch,
  candidates,
  deferredFilterOptionTargets,
  overrideAccess,
  promotion,
  req,
  validationSources,
}: {
  branch?: string
  candidates: AsyncIterable<PreparedCandidate> | Iterable<PreparedCandidate>
  deferredFilterOptionTargets: DeferredFilterOptionTargets
  overrideAccess: boolean
  promotion?: PromotionValidation
  req: PayloadRequest
  validationSources?: MergeValidationSources
}): Promise<BranchMergeValidationResult> {
  const errors: BranchMergeValidationError[] = []
  // Concurrent calls made by a replacement validator must not share in-flight preparations.
  const currentPromotion: PromotionValidation = { prepared: promotion?.prepared }

  // Sequential passes preserve caller-owned transaction/session semantics.
  for await (const { candidate, promotion: scopedPromotion, source } of candidates) {
    if (!candidate.data || candidate.operation === 'delete') {
      continue
    }

    const authorized = validationSources?.read(candidate)
    const activePromotion = scopedPromotion ?? currentPromotion
    const primary = activePromotion.prepared?.primary
    if (
      primary &&
      (primary.changeID !== candidate.changeID ||
        primary.collectionSlug !== candidate.collectionSlug ||
        primary.docID !== candidate.docID ||
        primary.draft !== candidate.draft ||
        primary.locale === candidate.locale)
    ) {
      activePromotion.prepared = undefined
    }
    const result = await validateMergeCandidate({
      accessWhere: authorized?.where,
      branch,
      candidate,
      deferredFilterOptionTargets,
      isStoredTranslation:
        Boolean(source || branch) && isPromotedTranslation({ candidate, payload: req.payload }),
      overrideAccess,
      promotion: activePromotion,
      req,
      source: source ?? authorized?.source,
    })

    currentPromotion.prepared = activePromotion.prepared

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

  if (promotion) {
    promotion.prepared = currentPromotion.prepared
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
