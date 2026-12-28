import { describe, expect, it, vi } from 'vitest'

import type { PayloadRequest } from '../../types/index.js'
import type { UploadTransformer } from '../transformers/types.js'
import type { SanitizedUploadConfig } from '../types.js'

import { planUploadRebuild, resolveTransformKeyCoverage } from './planUpload.js'

const stage = (handledTransformKeys?: string[]): UploadTransformer => ({
  slug: 'stage',
  canTransform: () => (handledTransformKeys ? { canTransform: true, handledTransformKeys } : true),
  mimeTypes: ['text/*'],
  transformFile: vi.fn(),
})

// Planning only reads the collection's upload settings. No initialized Payload instance is needed.
const mediaRequest = ({ upload }: { upload: Partial<SanitizedUploadConfig> }) =>
  ({ payload: { collections: { media: { config: { upload } } } } }) as PayloadRequest

const rotate = { rotate: { angle: 90 } }
const watermark = { watermark: 'draft' }

describe('planUploadRebuild', () => {
  it.for([
    {
      name: 'rebuild an external source without planning',
      args: { isExternalSource: true, previousTransforms: null },
      expected: { hasPlan: false, outcome: 'rebuild' },
    },
    {
      name: 'not rebuild or plan when _transforms did not change',
      args: { previousTransforms: structuredClone(rotate) },
      expected: { hasPlan: false, outcome: 'keep' },
      next: rotate,
    },
    {
      name: 'rebuild without a plan when the stored MIME type is unknown',
      args: { previousTransforms: null, storedMimeType: undefined },
      expected: { hasPlan: false, outcome: 'rebuild' },
      next: rotate,
    },
    {
      name: 'rebuild with a plan when a built-in key is removed',
      args: { previousTransforms: rotate },
      expected: { hasPlan: true, outcome: 'rebuild' },
    },
    {
      name: 'rebuild a duplicate with no _transforms change',
      args: { isDuplicating: true },
      expected: { hasPlan: true, outcome: 'rebuild' },
    },
    {
      name: 'rebuild for a crop sent in the uploadEdits query',
      args: { hasCropOrResizeEdit: true, hasCropOrFocalPointEdit: true, previousTransforms: null },
      expected: { hasPlan: true, outcome: 'rebuild' },
    },
    {
      name: 'not rebuild when a changed custom key has no claim',
      args: { previousTransforms: null },
      expected: { hasPlan: true, outcome: 'keep' },
      next: watermark,
      transformers: [stage()],
    },
    {
      name: 'rebuild when a planned stage claims a changed custom key',
      args: { previousTransforms: null },
      expected: { hasPlan: true, outcome: 'rebuild' },
      next: watermark,
      transformers: [stage(['watermark'])],
    },
  ])('should $name', async ({ args, expected, next = null, transformers = [] }) => {
    const result = await planUploadRebuild({
      canApplyAtRequest: false,
      collectionSlug: 'media',
      hasCropOrResizeEdit: false,
      hasFocalPointEdit: false,
      isDuplicating: false,
      isExternalSource: false,
      hasCropOrFocalPointEdit: false,
      pipelineDoc: { _transforms: next },
      pipelineOriginalDoc: Object.freeze({ _transforms: next }),
      previousTransforms: undefined,
      req: mediaRequest({ upload: { transformers } }),
      storedMimeType: 'text/markdown',
      ...args,
    })

    expect({ hasPlan: Boolean(result.rebuildPlan), outcome: result.outcome }).toEqual(expected)
  })
})

describe('resolveTransformKeyCoverage', () => {
  const crop = { height: 20, width: 30, x: 0, y: 0 }

  const pdfRequestStage: UploadTransformer = {
    slug: 'pdf-request',
    canTransform: ({ operation, purpose }) =>
      operation === 'request' && purpose === 'persisted-default'
        ? { canTransform: true, handledTransformKeys: ['crop'] }
        : false,
    handleRequest: vi.fn(),
    mimeTypes: ['application/pdf'],
  }

  const sharpStage: UploadTransformer = {
    slug: 'sharp',
    mimeTypes: ['image/*'],
    transformFile: vi.fn(),
  }

  it('should not require the Sharp variants owner at request time for a PDF', async () => {
    const doc = { _transforms: { crop } }

    const result = await resolveTransformKeyCoverage({
      canApplyAtRequest: true,
      collectionSlug: 'media',
      mimeType: 'application/pdf',
      pipelineDoc: doc,
      pipelineOriginalDoc: Object.freeze(doc),
      plan: { claims: new Map(), options: new Map(), pipeline: [] },
      req: mediaRequest({
        upload: {
          transformers: [sharpStage, pdfRequestStage],
          variantOwners: [
            { slug: 'sharp', mimeTypes: sharpStage.mimeTypes, variantNames: ['card'] },
          ],
          variants: [{ name: 'card' }],
        },
      }),
    })

    expect(result).toEqual({ isAppliedAtRequest: true })
  })
})
