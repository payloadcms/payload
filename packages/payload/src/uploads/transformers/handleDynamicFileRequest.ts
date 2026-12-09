import { isDeepStrictEqual } from 'node:util'

import type { Collection } from '../../collections/config/types.js'
import type { PayloadRequest } from '../../types/index.js'
import type { LazySourceGetter } from './createLazySourceGetter.js'
import type { PlannedTransformerPipeline } from './planTransformerPipeline.js'
import type { ResolvedUploadDocument } from './resolveUploadDocument.js'
import type { UploadTransformer } from './types.js'

import { APIError } from '../../errors/APIError.js'
import { Forbidden } from '../../errors/Forbidden.js'
import { NotFound } from '../../errors/NotFound.js'
import { TransformerContractError } from '../../errors/TransformerContractError.js'
import { deepCopyObject } from '../../utilities/deepCopyObject.js'
import { deepFreeze } from '../../utilities/deepFreeze.js'
import { httpStatus } from '../../utilities/httpStatus.js'
import { checkFileAccess } from '../checkFileAccess.js'
import { retrieveFileResponse } from '../endpoints/getFile.js'
import { fileSelectionParams } from '../fileSelectionParams.js'
import { getVariantOwner, getVariantOwners } from '../getVariantOwners.js'
import { isOriginalFileRequest } from '../isOriginalFileRequest.js'
import { isRequestTimeFile } from '../isRequestTimeFile.js'
import { planPersistedDefaultStages } from '../transformState/planPersistedDefaultStages.js'
import { areVariantsBuildableAtRequest } from '../transformState/planUpload.js'
import { createLazySourceGetter } from './createLazySourceGetter.js'
import { finalizeFileResponse } from './finalizeFileResponse.js'
import { getSourceFileResponse } from './getSourceFileResponse.js'
import { getCandidateTransformers, planTransformerPipeline } from './planTransformerPipeline.js'
import { getRequestedFile, resolveUploadDocument } from './resolveUploadDocument.js'
import { withFileTransformAccessContext } from './withFileTransformAccessContext.js'

/**
 * Orchestrates a dynamic file request end to end: resolve the document, plan the
 * request-capable transformer pipeline from the requested file's authoritative
 * MIME type (the primary file or the matched image size), enforce
 * transform-aware read access, then run every eligible transformer against a lazily-fetched
 * source: first the stages that apply the saved `_transforms` (only when no default file is
 * stored), then the stages that apply the request, each phase in declaration order. Called from `getFileHandler` only when at
 * least one transformer is configured — the zero-transformer path never reaches
 * this function.
 */
export async function handleDynamicFileRequest({
  collection,
  currentDocument,
  filename,
  historicalDocument,
  isOriginal: isOriginalParam,
  prefix,
  req,
}: {
  collection: Collection
  currentDocument?: null | ResolvedUploadDocument
  filename: string
  /**
   * A version snapshot whose version access is checked. Its file access is checked here, as for the
   * current file. Source retrieval and planning must never use current data.
   */
  historicalDocument?: ResolvedUploadDocument
  isOriginal?: boolean
  prefix?: string
  req: PayloadRequest
}): Promise<Response> {
  const resolvedDocument =
    historicalDocument ??
    (currentDocument !== undefined
      ? currentDocument
      : await resolveUploadDocument({ collection, filename, prefix, req }))

  if (!resolvedDocument) {
    // There's no mimeType to plan a pipeline from, so both access modes must pass
    // before admitting the file doesn't exist — otherwise the status code would leak
    // file existence to an access function keyed on req.fileTransform.
    for (const isTransform of [true, false]) {
      await withFileTransformAccessContext({
        callback: () => checkFileAccess({ collection, filename, prefix, req }),
        isTransform,
        req,
      })
    }
    throw new NotFound(req.t)
  }

  const isOriginalRequest = isOriginalFileRequest({
    doc: resolvedDocument,
    filename,
    isOriginal: isOriginalParam,
  })
  // Without transform params, a stored file is served as it is, with no transformer. A default
  // file built at request time shares the original's name, but is not the original.
  const hasNoTransformParams = req.searchParams?.size === 0
  const isStoredOriginalName =
    resolvedDocument.original?.filename === filename &&
    !isRequestTimeFile({ entry: resolvedDocument })

  if (isOriginalRequest || (isStoredOriginalName && hasNoTransformParams)) {
    const permittedDocument = await withFileTransformAccessContext({
      callback: () =>
        checkFileAccess({
          collection,
          currentDocument: currentDocument ?? undefined,
          filename,
          prefix,
          req,
        }),
      isTransform: false,
      req,
    })

    return retrieveFileResponse({
      collection,
      doc: permittedDocument ?? resolvedDocument,
      filename,
      isOriginal: isOriginalRequest,
      prefix,
      req,
    })
  }

  const { document, documentSnapshot, pipeline } = await authorizeDocument({
    collection,
    filename,
    isHistorical: Boolean(historicalDocument),
    prefix,
    req,
    resolvedDocument,
  })

  const requestedFile = getRequestedFile({ document, filename })
  // A file built at request time has no object, so its stages start from the original.
  const { isBuiltAtRequest } = requestedFile
  // The original can share the main file's name, so it is asked for by role, not by name.
  const originalFile = {
    filename: document.original?.filename ?? document.filename,
    isOriginal: Boolean(document.original?.filename),
  }
  const storedFile = isBuiltAtRequest ? originalFile : { filename, isOriginal: false }

  const source = createLazySourceGetter({
    retrieve: () => getSourceFileResponse({ ...storedFile, collection, document, prefix, req }),
  })

  let currentResponse: Response | undefined
  // Each stage has its own controller so a discarded body can be closed even when the
  // transformer locked it with a reader. Every remaining controller is aborted on failure.
  const handedOutBodyControllers = new Map<Response, AbortController>()

  const discardResponse = async (response: Response): Promise<void> => {
    await cancelUnusedBody(response)
    handedOutBodyControllers.get(response)?.abort()
    handedOutBodyControllers.delete(response)
  }

  // A file with no stored object has nothing to serve. Its source is the original, which must not
  // be served in its place, and a request stage must not start from the original either.
  const assertDefaultFileBuilt = (): void => {
    if (isBuiltAtRequest && !currentResponse) {
      throw new TransformerContractError(
        `No transformer built "${requestedFile.filename}", which has no stored file. A stage that applies its saved transforms must return a response.`,
      )
    }
  }

  try {
    for (const { options, purpose, transformer } of pipeline) {
      if (purpose === 'request-override') {
        assertDefaultFileBuilt()
      }

      const previousResponse = currentResponse
      const handedOutResponses: Response[] = []
      const stageSource = createHandedOutGetter({
        getterName: 'getSourceFile',
        handedOutBodyControllers,
        handedOutResponses,
        retrieve: async () => currentResponse ?? (await source.get()),
      })
      const stageOriginal = createHandedOutGetter({
        getterName: 'getOriginalFile',
        handedOutBodyControllers,
        handedOutResponses,
        retrieve: () =>
          getSourceFileResponse({ ...originalFile, collection, document, prefix, req }),
      })

      const result = await transformer.handleRequest!({
        collectionSlug: collection.config.slug,
        doc: documentSnapshot,
        documentID: document.id,
        filename: requestedFile.filename,
        getOriginalFile: stageOriginal.get,
        getSourceFile: stageSource.get,
        mimeType: requestedFile.mimeType,
        options,
        originalDoc: documentSnapshot,
        req,
        variantName: requestedFile.variantName,
      })

      if (result.response) {
        if (!stageSource.wasCalled() && previousResponse && result.response !== previousResponse) {
          await discardResponse(previousResponse)
        }

        currentResponse = result.response
      } else if (stageSource.wasCalled()) {
        throw new TransformerContractError(
          'A transformer that consumes its source must return a response.',
        )
      }

      for (const handedOutResponse of handedOutResponses) {
        if (handedOutResponse !== result.response) {
          await discardResponse(handedOutResponse)
        }
      }

      if (result.status === 'complete') {
        return finalizeFileResponse({ collection, req, response: currentResponse! })
      }
    }

    assertDefaultFileBuilt()
  } catch (err) {
    req.payload.logger.error({ err, msg: 'Error running the file transformer pipeline' })
    for (const handedOutBodyController of handedOutBodyControllers.values()) {
      handedOutBodyController.abort(err)
    }
    await cancelUnusedBody(currentResponse)
    throw err
  }

  if (currentResponse) {
    return finalizeFileResponse({ collection, req, response: currentResponse })
  }

  // No transformer produced a response — serve the stored file through the normal path
  // (Range/ETag/redirect support, existing `modifyResponseHeaders` order).
  return retrieveFileResponse({ ...storedFile, collection, doc: document, prefix, req })
}

/**
 * A single-use getter for one stage. Each response it hands out gets its own abort controller, so
 * the pipeline can close the body later even when the stage locked it with a reader.
 */
function createHandedOutGetter({
  getterName,
  handedOutBodyControllers,
  handedOutResponses,
  retrieve,
}: {
  getterName: 'getOriginalFile' | 'getSourceFile'
  /** Every handed-out body that is still open, for the whole pipeline. */
  handedOutBodyControllers: Map<Response, AbortController>
  /** The responses handed out to this stage. */
  handedOutResponses: Response[]
  retrieve: () => Promise<Response>
}): LazySourceGetter {
  return createLazySourceGetter({
    getterName,
    retrieve: async () => {
      const handedOutBodyController = new AbortController()
      const handedOutResponse = withAbortableBody({
        response: await retrieve(),
        signal: handedOutBodyController.signal,
      })
      handedOutBodyControllers.set(handedOutResponse, handedOutBodyController)
      handedOutResponses.push(handedOutResponse)

      return handedOutResponse
    },
  })
}

/**
 * Re-wraps `response` so its body can be cancelled through `signal`, closing the underlying
 * source stream (file handle, storage connection) regardless of who holds a reader on it.
 */
function withAbortableBody({
  response,
  signal,
}: {
  response: Response
  signal: AbortSignal
}): Response {
  if (!response.body) {
    return response
  }

  const stream = new TransformStream({
    start(controller) {
      // Pipe abort waits for pending writes, which can stall on an abandoned reader.
      // Error the transform to unblock those writes before the pipe cancels its source.
      signal.addEventListener('abort', () => controller.error(signal.reason), { once: true })
    },
  })

  return new Response(response.body.pipeThrough(stream, { signal }), {
    headers: response.headers,
    status: response.status,
    statusText: response.statusText,
  })
}

/**
 * Cancels a response body nothing has started reading. A locked body was handed to a transformer
 * through `withAbortableBody`, and is closed by aborting its signal instead.
 */
async function cancelUnusedBody(response: Response | undefined): Promise<void> {
  if (!response?.body || response.body.locked) {
    return
  }

  try {
    await response.body.cancel()
  } catch {
    // A clean-up failure must not replace the pipeline result or error.
  }
}

/** One planned `handleRequest` call. A transformer planned in both phases is two stages. */
type RequestStage = {
  options: unknown
  purpose: 'persisted-default' | 'request-override'
  transformer: UploadTransformer
}

/**
 * Plans the saved-state phase, when the requested file is not stored, then the request phase. Fails
 * before any file is read when a saved key that must run has no saved-state stage, or two.
 */
async function planRequestPipeline({
  collection,
  document,
  documentSnapshot,
  filename,
  isHistorical,
  req,
}: {
  collection: Collection
  document: ResolvedUploadDocument
  documentSnapshot: Readonly<ResolvedUploadDocument>
  filename: string
  isHistorical: boolean
  req: PayloadRequest
}): Promise<RequestStage[]> {
  const requestedFile = getRequestedFile({ document, filename })
  const purposes = requestedFile.isBuiltAtRequest
    ? (['persisted-default', 'request-override'] as const)
    : (['request-override'] as const)
  const pipeline: RequestStage[] = []

  for (const purpose of purposes) {
    const planArgs = {
      collectionSlug: collection.config.slug,
      doc: documentSnapshot,
      documentID: document.id,
      mimeType: requestedFile.mimeType,
      req,
    }
    let plan: PlannedTransformerPipeline

    if (purpose === 'persisted-default') {
      const persistedDefaultBuild = await planPersistedDefaultStages({
        ...planArgs,
        transforms: document._transforms,
      })
      const { coverageErrors } = persistedDefaultBuild

      if (coverageErrors.length > 0) {
        throw new APIError(
          `Cannot apply the saved transforms. ${coverageErrors.map(({ message, path }) => `${path}: ${message}`).join(' ')}`,
          httpStatus.INTERNAL_SERVER_ERROR,
        )
      }

      plan = requestedFile.variantName
        ? withoutOtherVariantOwners({
            mimeType: requestedFile.mimeType,
            plan: persistedDefaultBuild.plan,
            upload: collection.config.upload,
            variantName: requestedFile.variantName,
          })
        : persistedDefaultBuild.plan

      if (
        isHistorical &&
        requestedFile.variantName &&
        (!collection.config.upload.variants?.some(
          ({ name }) => name === requestedFile.variantName,
        ) ||
          !areVariantsBuildableAtRequest({
            requestTimeBuild: persistedDefaultBuild,
            variantsOwnerSlug: getVariantOwner({
              mimeType: requestedFile.mimeType,
              upload: collection.config.upload,
              variantName: requestedFile.variantName,
            })?.slug,
          }))
      ) {
        throw new APIError(
          `No configured transformer can build historical size "${requestedFile.variantName}".`,
          httpStatus.INTERNAL_SERVER_ERROR,
        )
      }
    } else {
      plan = await planTransformerPipeline({
        args: { ...planArgs, operation: 'request', originalDoc: documentSnapshot, purpose },
        capability: 'handleRequest',
        transformers: req.payload.config.upload.transformers,
      })
    }

    pipeline.push(
      ...plan.pipeline.map((transformer) => ({
        options: plan.options.get(transformer),
        purpose,
        transformer,
      })),
    )
  }

  return pipeline
}

/**
 * Leaves out the owners of other variants for this MIME type, as they only build their own
 * variants. An owner that applies a saved key still runs: the save checked the saved keys against
 * every stage, so the requested variant must get them too.
 */
function withoutOtherVariantOwners({
  mimeType,
  plan,
  upload,
  variantName,
}: {
  mimeType: string
  plan: PlannedTransformerPipeline
  upload: Collection['config']['upload']
  variantName: string
}): PlannedTransformerPipeline {
  const otherOwnerSlugs = new Set(
    getVariantOwners({ mimeType, upload })
      .filter(({ variantNames }) => !variantNames.includes(variantName))
      .map(({ slug }) => slug),
  )

  return {
    ...plan,
    pipeline: plan.pipeline.filter(
      (transformer) =>
        !otherOwnerSlugs.has(transformer.slug) || Boolean(plan.claims.get(transformer)?.length),
    ),
  }
}

type AccessResult = { document?: ResolvedUploadDocument; isAllowed: true } | { isAllowed: false }

/**
 * Decides which document is served and which pipeline runs, checking read access
 * before any application-defined transformer code (`canTransform`) executes.
 *
 * 1. The first access mode comes from MIME matching alone: a transform-aware check
 *    when any transformer could handle the file, otherwise an ordinary read. A historical
 *    request without request parameters starts with an ordinary read.
 * 2. If the transform-aware check is denied, an ordinary read may still be allowed
 *    (e.g. public originals, signed-in-only variants), so that mode is tried next.
 * 3. Only once a check has passed does `canTransform` plan the real pipeline.
 * 4. The access mode the final pipeline requires must itself have passed — a
 *    "variants only" policy must not leak the original when no transformer applies.
 *
 * `resolveUploadDocument` is unfiltered, so without a `prefix` it can match a
 * document the user can't read that shares the filename (filenames are only
 * unique per prefix). Whenever `checkFileAccess` returns a document, that
 * authorized document is the one served — storage adapters trust `doc` to
 * resolve the object key.
 */
async function authorizeDocument({
  collection,
  filename,
  isHistorical,
  prefix,
  req,
  resolvedDocument,
}: {
  collection: Collection
  filename: string
  isHistorical: boolean
  prefix?: string
  req: PayloadRequest
  resolvedDocument: ResolvedUploadDocument
}): Promise<{
  document: ResolvedUploadDocument
  /** A request never saves the document, so planning and every stage share this read-only copy. */
  documentSnapshot: Readonly<ResolvedUploadDocument>
  pipeline: RequestStage[]
}> {
  const accessResults = new Map<boolean, Promise<AccessResult>>()

  const checkAccess = ({ isTransform }: { isTransform: boolean }): Promise<AccessResult> => {
    if (!accessResults.has(isTransform)) {
      accessResults.set(
        isTransform,
        withFileTransformAccessContext({
          callback: () =>
            checkFileAccess({
              collection,
              filename,
              ...(isHistorical
                ? { documentID: resolvedDocument.id }
                : {
                    currentDocument: collection.config.upload.localized
                      ? resolvedDocument
                      : undefined,
                    prefix,
                  }),
              req,
            }),
          isTransform,
          req,
        }).then(
          (document) => ({
            document: document as ResolvedUploadDocument | undefined,
            isAllowed: true as const,
          }),
          (err: unknown) => {
            if (err instanceof Forbidden) {
              return { isAllowed: false as const }
            }

            throw err
          },
        ),
      )
    }

    return accessResults.get(isTransform)!
  }

  const hasCandidateTransformers =
    getCandidateTransformers({
      capability: 'handleRequest',
      mimeType: getRequestedFile({ document: resolvedDocument, filename }).mimeType,
      transformers: req.payload.config.upload.transformers,
    }).length > 0

  // A historical request without request parameters only applies the saved state, so it starts as
  // an ordinary read. The planned pipeline below still decides which access it needs.
  let isTransformAccess =
    hasCandidateTransformers && (!isHistorical || hasNonSelectionParams({ req }))
  let access = await checkAccess({ isTransform: isTransformAccess })

  if (!access.isAllowed && isTransformAccess) {
    isTransformAccess = false
    access = await checkAccess({ isTransform: isTransformAccess })
  }

  if (!access.isAllowed) {
    throw new Forbidden(req.t)
  }

  const planForDocument = async (document: ResolvedUploadDocument) => {
    const documentSnapshot = deepFreeze(deepCopyObject(document))
    const pipeline = await planRequestPipeline({
      collection,
      document,
      documentSnapshot,
      filename,
      isHistorical,
      req,
    })
    return { document, documentSnapshot, pipeline }
  }
  const planned = await planForDocument((!isHistorical && access.document) || resolvedDocument)
  // Only the request's own parameters make it a transform. Applying the saved state is an ordinary
  // read of the saved file.
  const isTransform = planned.pipeline.some(({ purpose }) => purpose === 'request-override')

  if (isTransform !== isTransformAccess) {
    const requiredAccess = await checkAccess({ isTransform })

    if (
      !requiredAccess.isAllowed ||
      (requiredAccess.document && requiredAccess.document.id !== planned.document.id)
    ) {
      throw new Forbidden(req.t)
    }
    if (
      !isHistorical &&
      requiredAccess.document &&
      !isDeepStrictEqual(requiredAccess.document, planned.document)
    ) {
      const finalPlan = await planForDocument(requiredAccess.document)
      if (
        finalPlan.pipeline.some(({ purpose }) => purpose === 'request-override') !== isTransform
      ) {
        throw new Forbidden(req.t)
      }
      return finalPlan
    }
  }

  return planned
}

const fileSelectionParamNames = new Set<string>(Object.values(fileSelectionParams))

/**
 * Whether a historical request has query parameters other than the ones that pick the file. This
 * only picks which access check runs first: other parameters, such as `locale` or a cache-buster,
 * also count. The planned pipeline then decides which access the request needs.
 */
function hasNonSelectionParams({ req }: { req: PayloadRequest }): boolean {
  return [...(req.searchParams?.keys() ?? [])].some((key) => !fileSelectionParamNames.has(key))
}
