import { describe, expect, it } from 'vitest'

import type { PayloadRequest } from '../../types/index.js'
import type { PlannedHookOwner, UploadPlan } from '../transformState/planUpload.js'

import { createFileSource } from '../transformers/createFileSource.js'
import { runHookOwnersOnSource } from './runUploadTransformers.js'

describe('runHookOwnersOnSource', () => {
  it('should fail the upload only after the variants that were running finish', async () => {
    const finishedVariantNames: string[] = []
    const hookOwner: PlannedHookOwner = {
      options: undefined,
      owner: { slug: 'thumbs', mimeTypes: ['image/png'], variantNames: ['broken', 'slow'] },
      transformer: {
        slug: 'thumbs',
        mimeTypes: ['image/png'],
        transformVariant: async ({ variantName }) => {
          if (variantName === 'broken') {
            await Promise.resolve()
            throw new Error('cannot make this variant')
          }

          await new Promise((resolve) => setTimeout(resolve, 10))
          finishedVariantNames.push(variantName)

          return { status: 'skip' }
        },
      },
    }
    const plan: UploadPlan = {
      claims: new Map(),
      hookOwners: [hookOwner],
      mimeType: 'image/png',
      options: new Map(),
      pipeline: [],
    }

    await expect(
      runHookOwnersOnSource({
        collectionSlug: 'media',
        fileSource: createFileSource({ file: new File(['x'], 'a.png', { type: 'image/png' }) }),
        pipelineDoc: {},
        pipelineOriginalDoc: Object.freeze({}),
        // Only the config that planning the later stages reads.
        req: { payload: { config: { upload: { transformers: [] } } } } as unknown as PayloadRequest,
        stages: { hookOwners: [hookOwner], plan },
      }),
    ).rejects.toThrow('cannot make this variant')

    // `slow` started with `broken`, and the upload waited for it before it failed.
    expect(finishedVariantNames).toEqual(['slow'])
  })
})
