import type { DrizzleAdapter } from '../types.js'

import { fitIdentifierLength } from '../utilities/fitIdentifierLength.js'

export const getArrayRowIDIndexName = ({
  adapter,
  tableName,
}: {
  adapter: Pick<DrizzleAdapter, 'name'>
  tableName: string
}) => fitIdentifierLength({ name: tableName, adapter, suffix: '_parent_uuid_idx' })
