import { httpStatus } from '../utilities/httpStatus.js'
import { APIError } from './APIError.js'

/**
 * Thrown when a stored object no longer matches the `objectVersion` that `headObject` returned.
 * Storage adapters throw it from `getObject`. Payload returns `409`.
 */
export class StoredFileChangedError extends APIError {
  constructor({ cause }: { cause?: unknown } = {}) {
    super('The stored file changed while it was read.', httpStatus.CONFLICT)
    this.name = 'StoredFileChangedError'

    if (cause !== undefined) {
      this.cause = cause
    }
  }
}
