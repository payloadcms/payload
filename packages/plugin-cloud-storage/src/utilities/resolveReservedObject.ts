import type { ReservedObject } from 'payload'

import { toReservedObject } from 'payload/internal'

import { resolveSignedURLKey } from './resolveSignedURLKey.js'

/**
 * Reserves the object an upload session writes to. It is keyed the same way as a single client
 * upload, so a segmented upload claims the same filename and storage path.
 */
export const resolveReservedObject = async (
  args: Omit<Parameters<typeof resolveSignedURLKey>[0], 'adapterData'>,
): Promise<ReservedObject> => toReservedObject(await resolveSignedURLKey(args))
