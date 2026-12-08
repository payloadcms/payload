import type { Field } from '../fields/config/types.js'
import type { Payload, PayloadRequest } from '../types/index.js'
import type { EffectiveOperation, ResolvedChange } from './effectiveOperations.js'
import type { MergeValidationRelationshipTargets } from './mergeValidationRelationships.js'
import type { MergeValidationSources } from './mergeValidationSources.js'

import { fieldIsVirtual, tabHasName } from '../fields/config/types.js'
import { cloneValidationRequest } from '../utilities/cloneValidationRequest.js'
import { hasLocalizeStatusEnabled } from '../utilities/getVersionsConfig.js'
import { traverseForLocalizedFields } from '../utilities/traverseForLocalizedFields.js'
import {
  getGlobalMergeLocales,
  readBranchGlobalWrite,
  resolveGlobalMergeWrites,
} from './globalMergeWrites.js'
import {
  attachMergeValidationSources,
  getMergeValidationSourceKey,
} from './mergeValidationSources.js'
import { branchMergeValidationContextKey } from './mergeWriteGuard.js'
import { readLocalizedBranchWrite } from './readLocalizedBranchWrite.js'
import { isolateBranchState } from './resolveBranch.js'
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
  const validationReq = createMainBranchRequest({
    req: cloneValidationRequest({ request: req }) as PayloadRequest,
  })
  const validationContext = validationReq.context as Record<PropertyKey, unknown>

  validationContext[branchMergeValidationContextKey] = true
  validationReq.operation = 'validate'

  return validationReq
}

export const prepareBranchMergeValidationCandidates = async ({
  payload,
  pending,
  pendingGlobals,
  req,
  validationSources,
}: {
  payload: Payload
  pending: ResolvedChange[]
  pendingGlobals: Record<string, unknown>[]
  req: PayloadRequest
  validationSources?: MergeValidationSources
}): Promise<BranchMergeValidationCandidate[]> => {
  const candidates: BranchMergeValidationCandidate[] = []
  const candidateSources = new Map(validationSources)

  for (const resolved of pending) {
    const collectionConfig = payload.collections[resolved.collectionSlug]!.config
    const localization = payload.config.localization
    const locales =
      localization && traverseForLocalizedFields(collectionConfig.fields)
        ? localization.localeCodes
        : undefined

    for (const write of resolved.writes) {
      if (write.trashState === 'access') {
        continue
      }

      const validationLocales =
        write.operation === 'create' && localization && !hasLocalizeStatusEnabled(collectionConfig)
          ? locales?.filter((locale) => locale === localization.defaultLocale)
          : locales
      const baseCandidate = {
        changeID: resolved.change.id as number | string,
        collectionSlug: resolved.collectionSlug,
        docID: resolved.docID,
        draft: write.draft,
        entityType: 'collection' as const,
        operation: write.operation,
      }

      if (write.operation === 'create') {
        // Execution updates the stored branch row and exposes that row through afterRead.
        for (const locale of validationLocales?.length ? validationLocales : [undefined]) {
          candidateSources.set(getMergeValidationSourceKey({ ...baseCandidate, locale }), {
            ...write.data,
            id: resolved.shadow?.id ?? resolved.docID,
          })
        }
      }

      if (write.trashState === 'apply') {
        candidates.push({ ...baseCandidate, data: { deletedAt: write.data.deletedAt ?? null } })
        continue
      }

      if (write.operation === 'delete' || !validationLocales?.length) {
        candidates.push({
          ...baseCandidate,
          data:
            write.operation === 'delete'
              ? undefined
              : prepareCollectionCandidate({
                  collectionSlug: resolved.collectionSlug,
                  data: write.data,
                  payload,
                }),
        })
        continue
      }

      for (const locale of validationLocales) {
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
          candidates.push({
            ...baseCandidate,
            data: prepareCollectionCandidate({
              collectionSlug: resolved.collectionSlug,
              data,
              payload,
            }),
            locale,
          })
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
          candidates.push({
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
          })
        }
      }
    }
  }

  return attachMergeValidationSources({ candidates, sources: candidateSources })
}

/** Checks every locale's prepared content under its draft-validation policy. */
export const defaultBranchMergeValidation: BranchMergeValidate = async ({ candidates, req }) => {
  const errors: BranchMergeValidationError[] = []
  const relationshipTargets: MergeValidationRelationshipTargets = new Map()

  for (const candidate of candidates) {
    if (
      candidate.operation === 'create' &&
      candidate.collectionSlug &&
      candidate.docID !== undefined &&
      candidate.data
    ) {
      const targets = relationshipTargets.get(candidate.collectionSlug) ?? new Set<string>()

      targets.add(String(candidate.docID))
      relationshipTargets.set(candidate.collectionSlug, targets)
    }
  }

  // Sequential passes preserve caller-owned transaction/session semantics.
  for (const candidate of candidates) {
    if (!candidate.data || candidate.operation === 'delete') {
      continue
    }

    const result = await validateMergeCandidate({ candidate, relationshipTargets, req })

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
