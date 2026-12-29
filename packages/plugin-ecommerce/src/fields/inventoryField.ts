import type { CollectionBeforeChangeHook, FieldAccess, NumberField } from 'payload'

import { MAIN_BRANCH, resolveBranch } from 'payload'

const manageInventory: FieldAccess = ({ req }) => resolveBranch({ req }) === MAIN_BRANCH

// Checkout decrements the live row independently of draft versions. Never
// write the branch's inventory back over a sale, even after preview.
export const preserveInventory: CollectionBeforeChangeHook = async ({
  collection,
  data,
  draft,
  merge,
  operation,
  originalDoc,
  req,
}) => {
  if (merge && operation === 'update') {
    if (draft) {
      // Draft versions store a full snapshot. The latest version may predate a sale.
      const live = await req.payload.db.findOne<{ id: number | string; inventory?: null | number }>(
        {
          collection: collection.slug,
          req,
          where: { id: { equals: originalDoc.id } },
        },
      )
      data.inventory = live?.inventory ?? 0
    } else {
      delete data.inventory
    }
  }
  return data
}

type Props = {
  overrides?: Partial<NumberField>
}

export const inventoryField: (props?: Props) => NumberField = (props) => {
  const { overrides } = props || {}

  // @ts-expect-error - issue with payload types
  const field: NumberField = {
    name: 'inventory',
    type: 'number',
    access: {
      create: manageInventory,
      update: manageInventory,
    },
    defaultValue: 0,
    hooks: {
      beforeChange: [
        ({ merge, operation, value }) => (merge && operation === 'create' ? 0 : value),
      ],
    },
    // @ts-expect-error - translations are not typed in plugins yet
    label: ({ t }) => t('plugin-ecommerce:inventory'),
    min: 0,
    ...(overrides || {}),
  }

  return field
}
