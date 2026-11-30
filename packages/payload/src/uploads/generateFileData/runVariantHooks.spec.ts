import { describe, expect, it } from 'vitest'

import type { PayloadRequest } from '../../types/index.js'
import type {
  TransformVariantArgs,
  TransformVariantResult,
  UploadTransformer,
} from '../transformers/types.js'
import type { PlannedHookOwner } from '../transformState/planUpload.js'

import { createFileSource } from '../transformers/createFileSource.js'
import { runVariantHooks } from './runVariantHooks.js'

const variantNames = ['a', 'b', 'c', 'd', 'e', 'f']
const source = createFileSource({ file: new File(['x'], 'image.png', { type: 'image/png' }) })
// Only the config that planning the later stages reads.
const createRequest = ({ transformers }: { transformers: UploadTransformer[] }) =>
  ({ payload: { config: { upload: { transformers } } } }) as unknown as PayloadRequest
const wait = (milliseconds: number) => new Promise((resolve) => setTimeout(resolve, milliseconds))

const createHookOwner = ({
  transformVariant,
}: {
  transformVariant: (args: TransformVariantArgs) => Promise<TransformVariantResult>
}): PlannedHookOwner => ({
  options: undefined,
  owner: { slug: 'thumbs', mimeTypes: ['image/png'], variantNames },
  transformer: { slug: 'thumbs', mimeTypes: ['image/png'], transformVariant },
})

const toResult = ({ variantName }: { variantName: string }): TransformVariantResult => ({
  file: new File([variantName], `${variantName}.png`, { type: 'image/png' }),
  status: 'complete',
})

const run = ({
  hookOwner,
  laterStages = [],
}: {
  hookOwner: PlannedHookOwner
  /** The configured transformers that core plans as later stages on each variant. */
  laterStages?: UploadTransformer[]
}) =>
  runVariantHooks({
    collectionSlug: 'media',
    doc: Object.freeze({}),
    hookOwner,
    originalSource: source,
    pipelineOriginalDoc: Object.freeze({}),
    req: createRequest({ transformers: laterStages }),
    signal: new AbortController().signal,
    source,
  })

describe('runVariantHooks', () => {
  it('should make at most 4 variants of one owner at once', async () => {
    let inFlight = 0
    let maxInFlight = 0

    await run({
      hookOwner: createHookOwner({
        transformVariant: async ({ variantName }) => {
          inFlight += 1
          maxInFlight = Math.max(maxInFlight, inFlight)
          await wait(5)
          inFlight -= 1
          return toResult({ variantName })
        },
      }),
    })

    expect(maxInFlight).toBe(4)
  })

  it('should keep the variant order when later variants finish first', async () => {
    const results = await run({
      hookOwner: createHookOwner({
        transformVariant: async ({ variantName }) => {
          await wait((variantNames.length - variantNames.indexOf(variantName)) * 5)
          return toResult({ variantName })
        },
      }),
    })

    expect(results.map(({ fieldPath }) => fieldPath)).toEqual(
      variantNames.map((name) => `variants.${name}`),
    )
  })

  it('should give each later stage the name of the variant it finishes', async () => {
    const seenVariantNames: (string | undefined)[] = []
    const laterStage: UploadTransformer = {
      slug: 'later',
      mimeTypes: ['image/png'],
      transformFile: ({ variantName }) => {
        seenVariantNames.push(variantName)
        return Promise.resolve({ status: 'continue' })
      },
    }

    await run({
      hookOwner: createHookOwner({
        transformVariant: ({ variantName }) => Promise.resolve(toResult({ variantName })),
      }),
      laterStages: [laterStage],
    })

    // The calls run in parallel, so the lists are compared sorted.
    expect(seenVariantNames.sort()).toEqual([...variantNames].sort())
  })
})
