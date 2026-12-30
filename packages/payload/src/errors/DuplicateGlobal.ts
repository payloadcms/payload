import type { GlobalConfig } from '../globals/config/types.js'

import { APIError, errorClassId } from './APIError.js'

export class DuplicateGlobal extends APIError {
  static override readonly [errorClassId] = 'DuplicateGlobal'

  constructor(config: GlobalConfig) {
    super(
      `Global label "${typeof config.label === 'string' ? config.label : config.slug}" is already in use`,
    )
    this.name = 'DuplicateGlobal'
  }
}
