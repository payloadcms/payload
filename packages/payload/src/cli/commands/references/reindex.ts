import * as z from 'zod/mini'

import { strictObject } from '../../../utilities/zod.js'
import { defineCLICommand } from '../../defineCLICommand.js'
import { parseJSON } from '../data/input.js'
import { printJSON } from '../data/utilities.js'

export const createReindexReferencesCommand = defineCLICommand({
  cli: {
    collections: { flags: '--collections <json|@file>', parse: parseJSON },
    globals: { flags: '--globals <json|@file>', parse: parseJSON },
  },
  description: 'Index active references from existing collection documents and globals.',
  handler: async ({ args, getPayload, isJSON }) => {
    const payload = await getPayload()
    const result = await payload.reindexReferences(args)
    if (!isJSON) {
      printJSON(result)
    }
    return { exitCode: result.failed ? 1 : 0, result }
  },
  helpGroup: 'Data commands',
  input: strictObject({
    batchSize: z.optional(z.int().check(z.positive())),
    collections: z.optional(z.array(z.string())),
    globals: z.optional(z.array(z.string())),
  }),
})
