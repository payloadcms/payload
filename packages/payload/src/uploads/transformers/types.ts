import type { core } from 'zod'

import type { CollectionConfig } from '../../collections/config/types.js'
import type { Document, JsonObject, PayloadRequest } from '../../types/index.js'
import type { UploadConfig, UploadVariantRegistration } from '../types.js'

/**
 * A lazy, storage-neutral, read-only view of a file. No bytes are read until a method is
 * called, and each call reads the file again. A byte range is up to `numberOfBytes` bytes
 * starting at `startByte`. A range that runs past `sizeInBytes` stops at the end of the file.
 * A source over a client upload in storage makes one storage request for each call.
 */
export type FileSource = {
  filename: string
  mimeType: string
  /**
   * Loads one small byte range into memory. There is no limit on how many bytes one read loads
   * yet; a limit belongs to the Metadata API. `signal` is checked only before and after the read.
   */
  readFileBytes: (args: {
    numberOfBytes: number
    signal?: AbortSignal
    startByte: number
  }) => Promise<Uint8Array>
  sizeInBytes: number
  /**
   * Streams the byte range, or the whole file when called with no range. A transformer that
   * needs the whole file in memory must enforce its own byte limit while it reads the stream.
   */
  streamFile: (args?: {
    numberOfBytes?: number
    signal?: AbortSignal
    startByte?: number
  }) => Promise<ReadableStream<Uint8Array>>
}

export type CanTransformArgs = {
  collectionSlug: string
  /** The current document. Read-only: routing must not change it. */
  doc: Readonly<Document>
  documentID?: number | string
  mimeType: string
  operation: 'request' | 'upload'
  /**
   * A frozen snapshot of the document, taken before the pipeline runs. This is not the hooks
   * `originalDoc`: on an update, it already includes the incoming data.
   */
  originalDoc: Readonly<Document>
  /**
   * The phase a request plan is for. `persisted-default` applies the saved `_transforms`, and runs
   * only when the requested file is not stored. `request-override` applies the request's own parameters.
   * Not set on upload.
   */
  purpose?: 'persisted-default' | 'request-override'
  req: PayloadRequest
  /**
   * @experimental This argument can change in a minor release while variant conversions are
   * designed.
   *
   * The variant whose run core plans. Set on upload when core plans the stages that run on a
   * variant after its owner's `transformVariant` returns it, with the same value that
   * `TransformFileArgs.variantName` gets. `undefined` for the main file, and not set on request.
   * A stage that applies only main-file keys, such as a crop, returns `false` when it is set. A
   * stage that runs on a variant and claims a key makes a change to that key make the variant again.
   */
  variantName?: string
}

/**
 * `true` or `false` decides only whether the transformer runs. The object form also lists the
 * saved `_transforms` keys this stage applies, and the options this stage gets. Every saved key
 * that must run needs exactly one claiming stage, or the operation fails before any file work.
 */
export type CanTransformResult<TOptions = unknown> =
  | {
      canTransform: true
      /**
       * The `_transforms` keys this stage applies, for example `['crop']`. A transformer with only
       * `transformVariant` is not a stage, so its keys are ignored. To say which keys a variant is
       * built from, set `usesTransformKeys` on the variant returned from `init`.
       */
      handledTransformKeys?: string[]
      /**
       * Passed as `options` to this stage's `transformFile` or `handleRequest`. A transformer
       * planned in both request phases gets the options of each phase's own `canTransform` call.
       */
      options?: TOptions
    }
  | boolean

export type TransformFileArgs<TOptions = unknown> = {
  collectionSlug: string
  /**
   * The working copy of the document, passed in order through the stages. A stage may change
   * `doc._transforms`, and later stages see the change. Payload saves the final value, after the
   * normal hooks and validation. A change to any other field fails the upload.
   */
  doc: Document
  /** The current pipeline file. The same file as `source`. */
  file: File
  /** The options from this stage's `canTransform` result, or `undefined`. */
  options: TOptions
  /**
   * A frozen snapshot of the document, taken before the pipeline runs. This is not the hooks
   * `originalDoc`: on an update, it already includes the incoming data.
   */
  originalDoc: Readonly<Document>
  /**
   * The retained original file, before any transformer changed it. In a run on a variant that a
   * `transformVariant` hook made, this is still the upload's original, not the variant: for the
   * PNG poster of a video, it is the video.
   */
  originalSource: FileSource
  req: PayloadRequest
  /** The current pipeline file: the upload, or the file that the previous stage returned. */
  source: FileSource
  /**
   * The variant this run finishes. Set when core runs this stage on a variant that its owner made
   * with `transformVariant`; `undefined` for the main file. The variant's owner decides whether
   * main-file keys such as `crop` apply to its variants (Sharp makes its sizes from the uncropped
   * original). A stage that applies them returns `false` from `canTransform` when
   * `CanTransformArgs.variantName` is set, so it does not run on variants or claim keys for them.
   */
  variantName?: string
}

export type TransformFileResult =
  | {
      file: File
      status: 'complete'
    }
  | {
      file?: File
      status: 'continue'
    }

/**
 * @experimental This API can change in a minor release while variant conversions are designed.
 */
export type TransformVariantArgs<TOptions = unknown> = {
  collectionSlug: string
  /**
   * Read-only. The crop and focal point are in `doc._transforms`. The later stages that run on the
   * variant get the same read-only `doc`. A change to `focalPoint` or a custom key alone rebuilds
   * the file only when a stage claims the key or a variant lists it in its `usesTransformKeys`. A
   * variant that lists its keys is kept as stored when a rebuild changes none of them.
   */
  doc: Readonly<Document>
  /** The options from this transformer's `canTransform` result, or `undefined`. */
  options: TOptions
  /**
   * The retained original file, before any transformer changed it. Build the variant from this
   * file: core runs the later `transformFile` stages on the variant, so each one is applied once.
   */
  originalSource: FileSource
  req: PayloadRequest
  /**
   * Stop the work when this is aborted. It is `req.signal` when the request has one. Otherwise it
   * is a signal that is never aborted.
   */
  signal: AbortSignal
  /**
   * The main file after the pipeline, so the main file's `transformFile` stages already ran on it.
   * Core runs the stages for the variant's type on the variant too, so a variant built from this
   * file gets a stage twice when the stage matches both types.
   */
  source: FileSource
  /** The variant to make. Core calls the hook once for each variant this transformer owns. */
  variantName: string
}

/**
 * @experimental This API can change in a minor release while variant conversions are designed.
 *
 * - `complete`: core runs the other eligible stages on `file`, then stores it as the variant.
 * - `skip`: the variant is saved as `null`, and the upload still succeeds. Use it for an expected
 *   failure, such as a codec the transformer cannot read. Throw for an unexpected failure: the
 *   upload then fails.
 */
export type TransformVariantResult =
  | {
      file: File
      /**
       * The file's height. Core measures common image types itself. Pass it for a file type core
       * cannot measure, or the variant is saved with no size.
       */
      height?: number
      status: 'complete'
      /**
       * The file's width. Core measures common image types itself. Pass it for a file type core
       * cannot measure, or the variant is saved with no size.
       */
      width?: number
    }
  | { status: 'skip' }

export type HandleTransformRequestArgs<TOptions = unknown> = {
  collectionSlug: string
  /** The requested document. Read-only: a request does not save changes. */
  doc: Readonly<Document>
  documentID: number | string
  filename: string
  /**
   * Reads the retained original file. Each stage gets its own getter, which can be called once.
   * Payload closes the response when the stage does not return it.
   */
  getOriginalFile: () => Promise<Response>
  getSourceFile: () => Promise<Response>
  mimeType: string
  /** The options from this phase's `canTransform` result, or `undefined`. */
  options: TOptions
  /** A frozen snapshot of the requested document. */
  originalDoc: Readonly<Document>
  req: PayloadRequest
  /** The name of the requested size in `upload.variants`, or `undefined` for the main file. */
  variantName?: string
}

export type HandleTransformRequestResult =
  | {
      response: Response
      status: 'complete'
    }
  | {
      response?: Response
      status: 'continue'
    }

/**
 * Checks a declared `_transforms` value for rules that its JSON Schema cannot express, for example
 * rules that depend on other fields. Returns `true`, or an error message. As for transformers,
 * `originalDoc` is the frozen document at the start of the pipeline, not the stored document.
 */
export type TransformValidate<TValue = unknown> = (
  value: TValue,
  context: {
    /** The complete proposed `_transforms` value. */
    transforms: Readonly<JsonObject>
  } & Pick<CanTransformArgs, 'collectionSlug' | 'doc' | 'originalDoc' | 'req'>,
) => Promise<string | true> | string | true

/**
 * The JSON Schema of a declared `_transforms` value, in the draft that Payload checks values with
 * (draft 2020-12). Older rules that this draft does not have, such as draft 4's `required: true`,
 * are not checked, so this type does not allow them.
 */
export type TransformValueSchema = core.JSONSchema.JSONSchema

/**
 * A custom `_transforms` key and the shape of its value. Payload adds it to the collection's
 * `_transforms` schema and generated document type. A stage claims the key with
 * `handledTransformKeys`.
 */
export type TransformDefinition<TValue = unknown> = {
  /** The `_transforms` key. It cannot be a built-in key, and only one transformer can define it. */
  key: string
  /** The JSON Schema of the value. Its `description` becomes the JSDoc of the generated type. */
  schema: TransformValueSchema
  /** Runs after the schema check, on every supplied value and on a value that a stage changes. */
  validate?: TransformValidate<TValue>
}

/**
 * A capability adapter that can transform files during upload, handle dynamic
 * file requests, or both. Configured on each collection under `upload.transformers`.
 */
export type UploadTransformer = {
  /**
   * Inexpensive, side-effect-free routing predicate. Must not fetch the source,
   * call an external service, or perform the transformation.
   */
  canTransform?: (args: CanTransformArgs) => CanTransformResult | Promise<CanTransformResult>
  /**
   * Handles one stage of a dynamic transformation request.
   */
  handleRequest?: (args: HandleTransformRequestArgs) => Promise<HandleTransformRequestResult>
  /**
   * Runs for each collection using this transformer, after plugins and before storage adapters
   * initialize. Return the variants this transformer provides and whether it adjusts the main image.
   */
  init?: (args: {
    collection: Readonly<{ upload: Readonly<UploadConfig> } & Omit<CollectionConfig, 'upload'>>
  }) => Promise<UploadTransformerRegistration | void> | UploadTransformerRegistration | void
  /**
   * MIME patterns this transformer supports: exact values (`image/png`), a category
   * wildcard (`image/*`), or the universal wildcard matching every type and subtype.
   */
  mimeTypes: string[]
  /**
   * Must be unique within the collection.
   */
  slug: string
  /** Whether this transformer can provide the collection's `upload.imageSizes`. */
  supportsImageSizes?: boolean
  /**
   * Custom `_transforms` keys that this transformer declares, with the shape of each value.
   */
  transformDefinitions?: TransformDefinition[]
  /**
   * One-file-in, one-file-out upload processing primitive. Never writes to storage.
   */
  transformFile?: (args: TransformFileArgs) => Promise<TransformFileResult>
  /**
   * @experimental Makes one stored variant. Core calls it once for each variant this transformer
   * registered through `init` for the file's MIME type. Never writes to storage.
   */
  transformVariant?: (args: TransformVariantArgs) => Promise<TransformVariantResult>
}

export type UploadTransformerRegistration = {
  /** Whether the transformer sets upload-time adjustments for the main image. */
  hasImageAdjustments?: boolean
  /** Stored or request-time variants the transformer provides for this collection. */
  variants?: UploadVariantRegistration[]
}
