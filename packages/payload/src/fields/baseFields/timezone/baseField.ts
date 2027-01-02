import type { StaticLabel } from '../../../config/types.js'
import type { SelectField } from '../../config/types.js'

export const baseTimezoneField: (
  args: { label?: StaticLabel } & Partial<SelectField>,
) => SelectField = ({ name, defaultValue, label, options, required }) => {
  return {
    name: name!,
    type: 'select',
    admin: {
      disabled: {
        bulkEdit: true,
        column: true,
        filter: true,
        groupBy: true,
      },
      hidden: true,
    },
    defaultValue,
    label,
    options: options!,
    required,
  }
}
