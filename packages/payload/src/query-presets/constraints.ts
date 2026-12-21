import { getTranslation } from '@payloadcms/translations'

import type { Config } from '../config/types.js'
import type { Field, Option } from '../fields/config/types.js'
import type { QueryPresetConstraint } from './types.js'

import { fieldAffectsData } from '../fields/config/types.js'
import { preventLockout } from './preventLockout.js'
import { operations } from './types.js'

const defaultConstraintOptions: Option[] = [
  {
    label: ({ t }) => t('general:everyone'),
    value: 'everyone',
  },
  {
    label: ({ t }) => t('general:onlyMe'),
    value: 'onlyMe',
  },
  {
    label: ({ t }) => t('general:specificUsers'),
    value: 'specificUsers',
  },
]

/** The label of each operation's section and of its "who can" select. */
const operationLabels = {
  delete: { section: 'general:delete', select: 'general:specifyWhoCanDelete' },
  read: { section: 'general:read', select: 'general:specifyWhoCanRead' },
  update: { section: 'general:update', select: 'general:specifyWhoCanUpdate' },
} as const

export const getConstraints = (config: Config): Field => ({
  name: 'access',
  type: 'group',
  admin: {
    className: 'query-preset-access-group',
    components: {
      Cell: '@payloadcms/ui#QueryPresetsAccessCell',
    },
    condition: (data) => Boolean(data?.isShared),
  },
  fields: operations.map((constraintOperation) => ({
    type: 'collapsible',
    fields: [
      {
        name: constraintOperation,
        type: 'group',
        admin: {
          hideGutter: true,
        },
        fields: [
          {
            name: 'constraint',
            type: 'select',
            defaultValue: 'onlyMe',
            filterOptions: async (args) =>
              typeof config?.queryPresets?.filterConstraints === 'function'
                ? await config.queryPresets.filterConstraints(args)
                : args.options,
            label: ({ i18n, t }) =>
              t(operationLabels[constraintOperation].select, {
                label: getTranslation(config.queryPresets?.labels?.singular || 'Preset', i18n),
              }),
            options: [
              ...defaultConstraintOptions,
              ...(config?.queryPresets?.constraints?.[constraintOperation]?.map(
                (option: QueryPresetConstraint) => ({
                  label: option.label,
                  value: option.value,
                }),
              ) || []),
            ],
          },
          {
            name: 'users',
            type: 'relationship',
            admin: {
              condition: (data) =>
                Boolean(data?.access?.[constraintOperation]?.constraint === 'specificUsers'),
            },
            hasMany: true,
            hooks: {
              beforeChange: [
                ({ data, req }) => {
                  if (data?.access?.[constraintOperation]?.constraint === 'onlyMe' && req.user) {
                    return [req.user.id]
                  }

                  if (
                    data?.access?.[constraintOperation]?.constraint === 'specificUsers' &&
                    req.user
                  ) {
                    return [...(data?.access?.[constraintOperation]?.users || []), req.user.id]
                  }
                },
              ],
            },
            label: ({ t }) => t('general:users'),
            relationTo: config.admin?.user ?? 'users', // TODO: remove this fallback when the args are properly typed as `SanitizedConfig`
          },
          ...(config?.queryPresets?.constraints?.[constraintOperation]?.reduce(
            (acc: Field[], option: QueryPresetConstraint) => {
              option.fields?.forEach((field, index) => {
                acc.push({ ...field })

                if (fieldAffectsData(field)) {
                  acc[index]!.admin = {
                    ...(acc[index]?.admin || {}),
                    condition: (data) =>
                      Boolean(data?.access?.[constraintOperation]?.constraint === option.value),
                  }
                }
              })

              return acc
            },
            [] as Field[],
          ) || []),
        ],
        label: false,
      },
    ],
    label: ({ t }) => t(operationLabels[constraintOperation].section),
  })),
  label: false,
  validate: preventLockout,
})
