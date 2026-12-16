import { httpStatus } from '../utilities/httpStatus.js'
import { APIError, errorClassId } from './APIError.js'

export class Locked extends APIError {
  static override readonly [errorClassId] = 'Locked'

  constructor(message: string) {
    super(message, httpStatus.LOCKED)
    this.name = 'Locked'
  }
}
