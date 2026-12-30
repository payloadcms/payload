import { httpStatus } from '../utilities/httpStatus.js'
import { APIError, errorClassId } from './APIError.js'

export class InvalidConfiguration extends APIError {
  static override readonly [errorClassId] = 'InvalidConfiguration'

  constructor(message: string) {
    super(message, httpStatus.INTERNAL_SERVER_ERROR)
    this.name = 'InvalidConfiguration'
  }
}
