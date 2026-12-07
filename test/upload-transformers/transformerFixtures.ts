import type { UploadTransformer } from 'payload'

import { registerUploadVariants } from 'payload'
import sharp from 'sharp'

import {
  requestVariantsMediaSlug,
  severalOwnersMediaSlug,
  unstoredRequestVariantsMediaSlug,
} from './shared.js'

/**
 * A copy of a transformer whose `canTransform` calls the original's, as a plugin makes when it
 * wraps each transformer in `upload.transformers`. Most plugins copy with spread (`spread`), which
 * keeps only the enumerable own properties. Others copy every property descriptor
 * (`descriptors`). Both copies must keep the Sharp marker, but each is a different object.
 */
export const copyTransformer = ({
  method,
  transformer,
}: {
  method: 'descriptors' | 'spread'
  transformer: UploadTransformer
}): UploadTransformer => {
  const canTransform = (args: Parameters<NonNullable<UploadTransformer['canTransform']>>[0]) =>
    transformer.canTransform ? transformer.canTransform(args) : true

  if (method === 'spread') {
    return { ...transformer, canTransform }
  }

  return Object.create(Object.getPrototypeOf(transformer), {
    ...Object.getOwnPropertyDescriptors(transformer),
    canTransform: { configurable: true, enumerable: true, value: canTransform, writable: true },
  })
}

/**
 * Call counters for the fake transformers below, reset by each test that needs
 * them. Each transformer's `canTransform` recognizes its own dedicated query
 * parameter so a single collection/MIME type can exercise every pipeline shape
 * from `test/upload-transformers/int.spec.ts` without needing a transformer per
 * collection.
 */
export const transformerCallCounts = {
  appendSuffix: 0,
  consumeWithoutResponse: 0,
  dynamicOnlySharp: 0,
  noop: 0,
  redirect: 0,
  sourceConsumingError: 0,
  throwing: 0,
  uppercase: 0,
}

/**
 * Read access checks and `canTransform` calls in the order they ran, so a test can prove
 * access is decided before any transformer code runs.
 */
export const fileRequestEvents: string[] = []

/** Each `handleRequest` call of the request-time variant owners, so a test can check which owners ran. */
export const pdfOwnerRequestCalls: { slug: string; variantName?: string }[] = []

export function resetTransformerCallCounts(): void {
  for (const key of Object.keys(transformerCallCounts) as (keyof typeof transformerCallCounts)[]) {
    transformerCallCounts[key] = 0
  }
  fileRequestEvents.length = 0
  pdfOwnerRequestCalls.length = 0
}

/**
 * Counts `TransformerMedia` collection hook invocations, so a test can prove a
 * dynamic-transform request never enters the document-mutation pipeline.
 */
export const transformerMediaHookCallCounts = {
  afterChange: 0,
  beforeChange: 0,
  beforeDelete: 0,
}

export function resetTransformerMediaHookCallCounts(): void {
  for (const key of Object.keys(
    transformerMediaHookCallCounts,
  ) as (keyof typeof transformerMediaHookCallCounts)[]) {
    transformerMediaHookCallCounts[key] = 0
  }
}

/**
 * Sharp for the dynamic-only `sharpTransformer`, counted so a test can prove an
 * upload owned by another Sharp instance never runs through this one.
 */
export const countingDynamicOnlySharp = ((...args: Parameters<typeof sharp>) => {
  transformerCallCounts.dynamicOnlySharp += 1
  return sharp(...args)
}) as typeof sharp

const hasQueryParam = (paramName: string) => (args: { req: { searchParams?: URLSearchParams } }) =>
  args.req.searchParams?.has(paramName) ?? false

export const appendSuffixTransformer: UploadTransformer = {
  slug: 'append-suffix',
  canTransform: (args) => {
    fileRequestEvents.push('canTransform')
    return hasQueryParam('suffix')(args)
  },
  handleRequest: async ({ getSourceFile }) => {
    transformerCallCounts.appendSuffix += 1
    const source = await getSourceFile()
    const text = await source.text()
    return {
      response: new Response(`${text}-suffix`, { headers: source.headers }),
      status: 'continue',
    }
  },
  mimeTypes: ['application/pdf'],
}

export const uppercaseTransformer: UploadTransformer = {
  slug: 'uppercase',
  canTransform: hasQueryParam('uppercase'),
  handleRequest: async ({ getSourceFile }) => {
    transformerCallCounts.uppercase += 1
    const source = await getSourceFile()
    const text = await source.text()
    return {
      response: new Response(text.toUpperCase(), { headers: source.headers }),
      status: 'complete',
    }
  },
  mimeTypes: ['application/pdf'],
}

export const redirectTransformer: UploadTransformer = {
  slug: 'redirect',
  canTransform: hasQueryParam('redirect'),
  handleRequest: () => {
    transformerCallCounts.redirect += 1
    return Promise.resolve({
      response: Response.redirect('https://example.com/redirected', 302),
      status: 'complete',
    })
  },
  mimeTypes: ['application/pdf'],
}

export const noopTransformer: UploadTransformer = {
  slug: 'noop',
  canTransform: hasQueryParam('noop'),
  handleRequest: () => {
    transformerCallCounts.noop += 1
    return Promise.resolve({ status: 'continue' })
  },
  mimeTypes: ['application/pdf'],
}

export const throwingTransformer: UploadTransformer = {
  slug: 'throw',
  canTransform: hasQueryParam('throwerror'),
  handleRequest: () => {
    transformerCallCounts.throwing += 1
    throw new Error('fake transformer failure')
  },
  mimeTypes: ['application/pdf'],
}

export const sourceConsumingErrorTransformer: UploadTransformer = {
  slug: 'source-error',
  canTransform: hasQueryParam('sourceerror'),
  handleRequest: async ({ getSourceFile }) => {
    transformerCallCounts.sourceConsumingError += 1
    await getSourceFile()
    throw new Error('fake failure after consuming the source')
  },
  mimeTypes: ['application/pdf'],
}

export const consumeWithoutResponseTransformer: UploadTransformer = {
  slug: 'consume-without-response',
  canTransform: hasQueryParam('consumenoresponse'),
  handleRequest: async ({ getSourceFile }) => {
    transformerCallCounts.consumeWithoutResponse += 1
    await getSourceFile()
    return { status: 'continue' }
  },
  mimeTypes: ['application/pdf'],
}

/**
 * Replaces a JSON upload with the `File` a test passes as `context.transformedFile`, so a test
 * controls the name, type and bytes of the transformer's output.
 */
export const replaceFileTransformer: UploadTransformer = {
  slug: 'replace-file',
  canTransform: ({ req }) => req.context.transformedFile instanceof File,
  mimeTypes: ['application/json'],
  transformFile: ({ req }) =>
    Promise.resolve({ file: req.context.transformedFile as File, status: 'complete' }),
}

type Crop = { height: number; width: number; x: number; y: number }

const requestVariantsCollectionSlugs: string[] = [
  requestVariantsMediaSlug,
  unstoredRequestVariantsMediaSlug,
]

/**
 * Registers a `card` size and applies the saved crop when the file is requested, as a CDN
 * transformer would. It never runs at upload, so the collection stores only the original. With
 * `req.context.declineRequestVariants`, it declines the file, as a CDN declines a file it cannot
 * build.
 */
export const requestVariantsTransformer: UploadTransformer = {
  slug: 'request-variants',
  canTransform: ({ collectionSlug, operation, purpose, req }) =>
    requestVariantsCollectionSlugs.includes(collectionSlug) &&
    operation === 'request' &&
    purpose === 'persisted-default' &&
    !req.context.declineRequestVariants
      ? { canTransform: true, handledTransformKeys: ['crop', 'focalPoint'] }
      : false,
  handleRequest: async ({ doc, getOriginalFile, mimeType }) => {
    const crop = (doc._transforms as { crop?: Crop } | null)?.crop
    const original = sharp(Buffer.from(await (await getOriginalFile()).arrayBuffer()))
    const cropped = crop
      ? original.extract({ height: crop.height, left: crop.x, top: crop.y, width: crop.width })
      : original

    return {
      response: new Response(new Uint8Array(await cropped.toBuffer()), {
        headers: { 'Content-Type': mimeType },
      }),
      status: 'continue',
    }
  },
  init: (config) =>
    registerUploadVariants({
      collections: {
        [requestVariantsMediaSlug]: { variants: [{ name: 'card' }] },
        [unstoredRequestVariantsMediaSlug]: { variants: [{ name: 'card' }] },
      },
      config,
      transformerSlug: 'request-variants',
    }),
  // Not JPEG, so a test can upload a file that this transformer cannot build at request time.
  mimeTypes: ['image/png'],
}

/**
 * Makes one variant and builds it from the original when it is requested, as a document preview
 * service would. It never runs at upload.
 */
const createRequestTimeVariantOwner = ({
  slug,
  mimeTypes,
  variantName,
}: {
  mimeTypes: string[]
  slug: string
  variantName: string
}): UploadTransformer => ({
  slug,
  canTransform: ({ collectionSlug, operation, purpose }) =>
    collectionSlug === severalOwnersMediaSlug &&
    operation === 'request' &&
    purpose === 'persisted-default',
  handleRequest: async ({ getOriginalFile, variantName: requestedVariantName }) => {
    pdfOwnerRequestCalls.push({ slug, variantName: requestedVariantName })

    return { response: await getOriginalFile(), status: 'continue' }
  },
  init: (config) =>
    registerUploadVariants({
      collections: { [severalOwnersMediaSlug]: { variants: [{ name: variantName }] } },
      config,
      transformerSlug: slug,
    }),
  mimeTypes,
})

/** Owns `preview` for PDFs. */
export const pdfPreviewTransformer = createRequestTimeVariantOwner({
  slug: 'pdf-preview',
  mimeTypes: ['application/pdf'],
  variantName: 'preview',
})

/** Owns `cover` for PDFs, a second request-time owner for the same MIME type. */
export const pdfCoverTransformer = createRequestTimeVariantOwner({
  slug: 'pdf-cover',
  mimeTypes: ['application/pdf'],
  variantName: 'cover',
})

/** Owns `badge` for PNGs, next to the variants that Sharp stores for them. */
export const pngBadgeTransformer = createRequestTimeVariantOwner({
  slug: 'png-badge',
  mimeTypes: ['image/png'],
  variantName: 'badge',
})

export const testTransformers: UploadTransformer[] = [
  appendSuffixTransformer,
  uppercaseTransformer,
  redirectTransformer,
  noopTransformer,
  throwingTransformer,
  sourceConsumingErrorTransformer,
  consumeWithoutResponseTransformer,
  replaceFileTransformer,
]
