import { fromJsonSchema, type StandardSchemaWithJSON } from '@modelcontextprotocol/server'

import type { ToolInputSchema } from '../types.js'

/** Normalize a tool/prompt input to a Standard Schema. Raw JSON Schema gets wrapped; Standard Schema instances pass through. */
export const toStandardSchema = (schema: ToolInputSchema): StandardSchemaWithJSON =>
  typeof schema === 'object' && schema !== null && '~standard' in schema
    ? schema
    : fromJsonSchema(schema)

/**
 * Normalize a tool's `output` for the SDK. The SDK checks `structuredContent` against the schema's
 * input side and sends it unchanged, but advertises the output side in `tools/list`. The two differ
 * for a plain `z.object` (extra keys), `.default()`, and transforms, so clients could reject results
 * the server accepted. Advertising the input side describes the value that is actually sent.
 */
export const toOutputSchema = ({ schema }: { schema: ToolInputSchema }): StandardSchemaWithJSON => {
  const standard = toStandardSchema(schema)['~standard']

  return {
    '~standard': {
      jsonSchema: {
        input: (options) => standard.jsonSchema.input(options),
        output: (options) => standard.jsonSchema.input(options),
      },
      types: standard.types,
      validate: (value) => standard.validate(value),
      vendor: standard.vendor,
      version: standard.version,
    },
  }
}
