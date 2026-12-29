import { isValidObjectIdHex } from './objectIdHex.js'

const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export const isValidID = (
  value: unknown,
  type: 'number' | 'ObjectID' | 'text' | 'uuid',
): boolean => {
  if (type === 'uuid') {
    return typeof value === 'string' && uuidRegex.test(value)
  }

  if (type === 'text' && value) {
    return typeof value === 'string' || isValidObjectIdHex(value)
  }

  if (type === 'number' && typeof value === 'number' && !Number.isNaN(value)) {
    return true
  }

  if (type === 'ObjectID') {
    return isValidObjectIdHex(value)
  }

  return false
}
