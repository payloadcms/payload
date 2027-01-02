import type { SetColumnID } from '../../types.js'

export const setColumnID: SetColumnID = ({ adapter, columns, fields }) => {
  const idField = fields.find((field) => field.name === 'id')
  if (idField) {
    if (idField.type === 'number') {
      columns.id = {
        name: 'id',
        type: 'numeric',
        primaryKey: true,
      }

      return 'numeric'
    }

    if (idField.type === 'text') {
      columns.id = {
        name: 'id',
        type: 'varchar',
        primaryKey: true,
      }
      return 'varchar'
    }

    if (idField.type === 'uuid') {
      columns.id = {
        name: 'id',
        type: 'uuid',
        defaultV7: true,
        primaryKey: true,
      }
      return 'uuid'
    }
  }

  if (adapter.idType === 'uuid') {
    columns.id = {
      name: 'id',
      type: 'uuid',
      defaultRandom: true,
      primaryKey: true,
    }

    return 'uuid'
  }

  if (adapter.idType === 'uuidv7') {
    columns.id = {
      name: 'id',
      type: 'uuid',
      defaultV7: true,
      primaryKey: true,
    }

    return 'uuid'
  }

  columns.id = {
    name: 'id',
    type: 'serial',
    primaryKey: true,
  }

  return 'integer'
}
