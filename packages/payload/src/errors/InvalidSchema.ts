import { httpStatus } from '../utilities/httpStatus.js'
import { APIError, errorClassId } from './APIError.js'

export class InvalidSchema extends APIError {
  static override readonly [errorClassId] = 'InvalidSchema'

  constructor(message: string, results: any) {
    super(message, httpStatus.INTERNAL_SERVER_ERROR, results)
    this.name = 'InvalidSchema'
  }
}
