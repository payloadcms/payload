import type { SharpDependency } from '@payloadcms/transformer-sharp'
import type {
  Config,
  GlobalUploadConfig,
  HandleTransformRequestResult,
  PayloadRequest,
  TransformDefinition,
  TransformFileResult,
  TransformVariantArgs,
  TransformVariantResult,
  UploadTransformer,
} from 'payload'
import type { generatePayloadFileURL as generatePayloadFileURLFromShared } from 'payload/shared'

import { generatePayloadFileURL } from 'payload'
import { describe, expect, test } from 'tstyche'

import type { ContractMedia, PlainAttachment } from './payload-types.js'

describe('upload transformer contracts', () => {
  test('should require a file when a transformFile result is complete', () => {
    expect<{ status: 'complete' }>().type.not.toBeAssignableTo<TransformFileResult>()
  })

  test('should require a file when a transformVariant result is complete', () => {
    expect<{ status: 'complete' }>().type.not.toBeAssignableTo<TransformVariantResult>()
  })

  test('should type transformVariant as an optional hook that takes TransformVariantArgs', () => {
    expect<UploadTransformer['transformVariant']>().type.toBe<
      ((args: TransformVariantArgs) => Promise<TransformVariantResult>) | undefined
    >()
  })

  test('should require a response when a handleTransformRequest result is complete', () => {
    expect<{ status: 'complete' }>().type.not.toBeAssignableTo<HandleTransformRequestResult>()
  })

  test('should type PayloadRequest["fileTransform"] as an optional literal true, never a boolean', () => {
    expect<PayloadRequest['fileTransform']>().type.toBe<true | undefined>()
  })

  test('should type Config["upload"] as GlobalUploadConfig rather than the bare multipart options bag', () => {
    expect<Config['upload']>().type.toBe<GlobalUploadConfig | undefined>()
  })

  test('should export the same generatePayloadFileURL from payload and payload/shared', () => {
    expect(generatePayloadFileURL).type.toBe<typeof generatePayloadFileURLFromShared>()
  })

  test('should accept a custom Sharp wrapper with the existing input and options signature', () => {
    type ExistingSharpWrapper = (
      ...args: Parameters<SharpDependency>
    ) => ReturnType<SharpDependency>

    expect<ExistingSharpWrapper>().type.toBeAssignableTo<SharpDependency>()
  })

  test('should reject a draft-4 boolean required in a transform definition schema, which the runtime check ignores', () => {
    type DraftFourRequiredSchema = {
      properties: { text: { required: true; type: 'string' } }
      type: 'object'
    }

    expect<DraftFourRequiredSchema>().type.not.toBeAssignableTo<TransformDefinition['schema']>()
  })

  test('should add a key from transformDefinitions to only the generated type of collections with that transformer', () => {
    expect<NonNullable<ContractMedia['_transforms']>['watermark']>().type.toBe<
      { opacity?: number; text: string } | undefined
    >()
    expect<NonNullable<PlainAttachment['_transforms']>['watermark']>().type.toBe<unknown>()
  })
})
