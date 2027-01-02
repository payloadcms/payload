import type { CollectionBeforeChangeHook, CollectionConfig, Field } from 'payload'

import { assertBranchReadable } from 'payload'

import type { FormBuilderPluginConfig } from '../../types.js'

import { defaultPaymentFields } from './fields/defaultPaymentFields.js'
import { createCharge } from './hooks/createCharge.js'
import { handleUploads } from './hooks/handleUploads.js'
import { sendEmail } from './hooks/sendEmail.js'

// all settings can be overridden by the config
export const generateSubmissionCollection = (
  formConfig: FormBuilderPluginConfig,
): CollectionConfig => {
  const formSlug = formConfig?.formOverrides?.slug || 'forms'

  const enablePaymentFields = Boolean(formConfig?.fields?.payment)

  const uploadCollections = formConfig?.uploadCollections

  const defaultFields: Field[] = [
    {
      name: 'form',
      type: 'relationship',
      relationTo: formSlug,
      required: true,
      // @ts-expect-error - vestiges of when tsconfig was not strict. Feel free to improve
      validate: async (value, { req: { payload }, req }) => {
        /* Don't run in the client side */
        if (!payload) {
          return true
        }

        if (payload) {
          let _existingForm

          try {
            _existingForm = await payload.findByID({
              id: value,
              collection: formSlug,
              overrideAccess: true,
              req,
            })

            return true
          } catch (_error) {
            return 'Cannot create this submission because this form does not exist.'
          }
        }
      },
    },
    {
      name: 'submissionData',
      type: 'array',
      fields: [
        {
          name: 'field',
          type: 'text',
          required: true,
        },
        {
          name: 'value',
          type: 'textarea',
          required: true,
          validate: (value: unknown) => {
            // TODO:
            // create a validation function that dynamically
            // relies on the field type and its options as configured.

            // How to access sibling data from this field?
            // Need the `name` of the field in order to validate it.

            // Might not be possible to use this validation function.
            // Instead, might need to do all validation in a `beforeValidate` collection hook.

            if (typeof value !== 'undefined') {
              return true
            }

            return 'This field is required.'
          },
        },
      ],
    },
    ...(uploadCollections && uploadCollections.length > 0
      ? ([
          {
            name: 'submissionUploads',
            type: 'array',
            fields: [
              {
                name: 'field',
                type: 'text',
                required: true,
              },
              {
                name: 'value',
                type: 'upload',
                hasMany: true,
                relationTo: uploadCollections,
                required: true,
              },
            ],
          },
        ] as Field[])
      : []),
    ...(enablePaymentFields ? [defaultPaymentFields] : []),
  ]

  const newConfig: CollectionConfig = {
    branching: false,
    ...(formConfig?.formSubmissionOverrides || {}),
    slug: formConfig?.formSubmissionOverrides?.slug || 'form-submissions',
    access: {
      create: () => true,
      read: ({ req }) => req.user?.collection === req.payload.config.admin.user,
      update: () => false,
      ...(formConfig?.formSubmissionOverrides?.access || {}),
    },
    admin: {
      ...(formConfig?.formSubmissionOverrides?.admin || {}),
      enableRichTextRelationship: false,
    },
    fields:
      formConfig?.formSubmissionOverrides?.fields &&
      typeof formConfig?.formSubmissionOverrides?.fields === 'function'
        ? formConfig.formSubmissionOverrides.fields({ defaultFields })
        : defaultFields,
    hooks: {
      ...(formConfig?.formSubmissionOverrides?.hooks || {}),
      afterChange: [
        (data) => sendEmail(data, formConfig),
        ...(formConfig?.formSubmissionOverrides?.hooks?.afterChange || []),
      ],
      beforeChange: [
        ...(uploadCollections && uploadCollections.length > 0
          ? [(data: Parameters<CollectionBeforeChangeHook>[0]) => handleUploads(data, formConfig)]
          : []),
        (data) => createCharge(data, formConfig),
        ...(formConfig?.formSubmissionOverrides?.hooks?.beforeChange || []),
      ],
      beforeOperation: [
        async ({ operation, overrideAccess, req }) => {
          // Submissions are shared, but their form may contain staged payment and email settings.
          if (operation === 'create' && !overrideAccess) {
            await assertBranchReadable({ collectionSlug: formSlug, req })
          }
        },
        ...(formConfig?.formSubmissionOverrides?.hooks?.beforeOperation || []),
      ],
    },
  }
  return newConfig
}
