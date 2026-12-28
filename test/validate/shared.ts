import type { Field, JSONField, TextFieldSingleValidation } from 'payload'

import path from 'path'
import { fileURLToPath } from 'url'

const filename = fileURLToPath(import.meta.url)
const dirname = path.dirname(filename)

export const inputSchemaCollectionSlug = 'input-schema-items'
export const inputSchemaGlobalSlug = 'input-schema-settings'
export const validationCollectionSlug = 'validation-items'
export const validationFallbackCollectionSlug = 'validation-fallback-items'
export const validationGlobalSlug = 'validation-settings'
export const validationFallbackGlobalSlug = 'validation-fallback-settings'
export const validationDeniedGlobalSlug = 'validation-denied-settings'
export const validationDraftSourceGlobalSlug = 'validation-draft-source-settings'
export const validationAccessSourceGlobalSlug = 'validation-access-source-settings'
export const validationWhereCollectionSlug = 'validation-where-items'
export const validationWriteTargetGlobalSlug = 'validation-write-target-settings'
export const publishCollectionSlug = 'validation-publish-items'
export const publishGlobalSlug = 'validation-publish-settings'
export const defaultDraftPublishCollectionSlug = 'default-draft-publish-items'
export const defaultDraftPublishGlobalSlug = 'default-draft-publish-settings'
export const defaultDraftPublishUploadCollectionSlug = 'default-draft-publish-uploads'
export const defaultDraftValidationBlockSlug = 'default-draft-validation-block'
export const writeTargetsSlug = 'validation-write-targets'
export const validationUploadsSlug = 'validation-uploads'
export const validationCustomButtonsCollectionSlug = 'validation-custom-buttons-items'
export const validationRequestFailureTitle = 'Reject validation request'
export const validationTranslatedLabelTitle = 'Return translated validation label'
export const validationDeniedCollectionSlug = 'validation-denied-items'
export const validationNonLocalizedCollectionSlug = 'validation-non-localized-items'
export const validationAuthCollectionSlug = 'validation-auth-items'
export const validationCustomIDCollectionSlug = 'validation-custom-id-items'
export const validationEmptyCollectionSlug = 'validation-empty-items'
export const validationUniqueCollectionSlug = 'validation-unique-items'
export const validationUploadsDir = path.resolve(dirname, 'validation-uploads')
export const validationTempFilesDir = path.resolve(dirname, 'validation-temp-files')

export const validateAfterReadPreviousValue: TextFieldSingleValidation = (
  _value,
  { operation, previousValue, req },
) => {
  if (
    operation === 'validate' &&
    req.context.requireAfterReadPreviousValue === true &&
    previousValue !== 'after-read:stored'
  ) {
    return 'Validation must use the after-read previous value'
  }

  return true
}

export const getInputSchemaFields = (): Field[] => {
  const jsonSchema: JSONField['jsonSchema'] = {
    fileMatch: ['a://settings.json'],
    schema: { type: 'object', properties: { count: { type: 'number' } } },
    uri: 'a://settings.json',
  }
  const coordinateTuple = {
    type: 'array',
    items: [
      { type: 'number', maximum: 180, minimum: -180 },
      { type: 'number', maximum: 90, minimum: -90 },
    ],
    maxItems: 2,
    minItems: 2,
  } satisfies NonNullable<JSONField['jsonSchema']>['schema']

  return [
    { name: 'rows', type: 'array', fields: [{ name: 'label', type: 'text', required: true }] },
    { name: 'metadata', type: 'json', jsonSchema },
    {
      name: 'coordinates',
      type: 'json',
      jsonSchema: {
        fileMatch: ['a://coordinates.json'],
        schema: coordinateTuple,
        uri: 'a://coordinates.json',
      },
    },
    {
      name: 'nullableCoordinates',
      type: 'json',
      jsonSchema: {
        fileMatch: ['a://nullable-coordinates.json'],
        schema: { anyOf: [coordinateTuple, { type: 'null' }] },
        uri: 'a://nullable-coordinates.json',
      },
    },
    {
      name: 'location',
      type: 'json',
      jsonSchema: {
        fileMatch: ['a://location.json'],
        schema: {
          anyOf: [
            {
              type: 'object',
              properties: {
                coords: { ...coordinateTuple, description: 'Longitude and latitude' },
              },
            },
            { type: 'null' },
          ],
        },
        uri: 'a://location.json',
      },
    },
    {
      name: 'exclusive',
      type: 'json',
      jsonSchema: {
        fileMatch: ['a://exclusive.json'],
        schema: { oneOf: [{ type: ['object', 'null'] }, { type: 'null' }] },
        uri: 'a://exclusive.json',
      },
    },
    { name: 'settings', type: 'json', interfaceName: 'Settings', jsonSchema },
    {
      name: 'requiredSettings',
      type: 'json',
      interfaceName: 'Settings',
      jsonSchema,
      required: true,
    },
    { name: 'content', type: 'richText' },
    { name: 'requiredContent', type: 'richText', required: true },
  ]
}
