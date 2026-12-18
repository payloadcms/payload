import type { PayloadRequest } from '../../types/index.js'

import { Forbidden } from '../../errors/Forbidden.js'
import { getPreferenceUserKey } from '../keys.js'

/** The header can only reject a stale request. The authenticated user still owns the preference. */
export function assertPreferenceUser({ headers, t, user }: PayloadRequest) {
  const expected = headers.get('X-Payload-Preference-User')

  if (expected !== null && expected !== getPreferenceUserKey({ user })) {
    throw new Forbidden(t)
  }
}
