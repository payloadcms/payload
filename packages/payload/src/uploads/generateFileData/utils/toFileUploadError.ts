import type { PayloadRequest } from '../../../types/index.js'

import { FileUploadError, ValidationError } from '../../../errors/index.js'
import { TransformerContractError } from '../../../errors/TransformerContractError.js'
import { UploadReservationConflict } from '../../filenameReservations.js'

/**
 * Preserve validation errors, upload conflicts and transformer contract errors. Other errors
 * become a generic file upload error after logging.
 */
export function toFileUploadError({ err, req }: { err: unknown; req: PayloadRequest }): Error {
  if (err instanceof ValidationError || err instanceof UploadReservationConflict) {
    return err
  }

  req.payload.logger.error(err)

  return err instanceof TransformerContractError ? err : new FileUploadError(req.t)
}
