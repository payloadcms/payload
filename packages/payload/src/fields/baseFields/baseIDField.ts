import type { TextField } from '../config/types.js'

import { generateObjectIdHex } from '../../utilities/objectIdHex.js'

export const baseIDField: TextField = {
  name: 'id',
  type: 'text',
  admin: {
    hidden: true,
  },
  defaultValue: () => generateObjectIdHex(),
  hooks: {
    beforeChange: [({ value }) => value || generateObjectIdHex()],
    // Duplicated rows receive new public identities independently of their database storage keys.
    beforeDuplicate: [() => generateObjectIdHex()],
  },
  label: 'ID',
}
