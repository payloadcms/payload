import { httpStatus } from '../utilities/httpStatus.js'
import { APIError, errorClassId } from './APIError.js'

/**
 * Thrown when a file transformer violates the `handleRequest`/`getSourceFile`
 * contract — e.g. calling `getSourceFile` more than once, or consuming it and
 * returning `continue` without a replacement response. Payload logs the cause
 * and returns `500`, the same as any other uncaught transformer error.
 */
export class TransformerContractError extends APIError {
  static override readonly [errorClassId] = 'TransformerContractError'

  constructor(message: string) {
    super(message, httpStatus.INTERNAL_SERVER_ERROR)
    this.name = 'TransformerContractError'
  }
}
