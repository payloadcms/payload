import type { Config } from './types.js'

import { InvalidConfiguration } from '../errors/index.js'

const REMOVED_UPLOAD_FIELDS = [
  'constructorOptions',
  'formatOptions',
  'resizeOptions',
  'trimOptions',
  'withMetadata',
]

const MIGRATION_HINT =
  'For static v3 Sharp settings, run `npx @payloadcms/codemod --transform migrate-sharp-to-transformer`.'

/** Report removed upload options from JavaScript configs together, before transformers initialize. */
export function assertNoLegacySharpConfig({ config }: { config: Config }): void {
  const errors: string[] = []

  if ('sharp' in config) {
    errors.push('The top-level `sharp` config option was removed in Payload 4.0.')
  }

  const hasGlobalTransformers = config.upload && 'transformers' in config.upload
  if (hasGlobalTransformers) {
    errors.push(
      'Global `upload.transformers` was removed. Move each transformer to the corresponding collection under `upload.transformers`.',
    )
  }

  for (const collection of config.collections ?? []) {
    const upload = collection.upload
    if (typeof upload !== 'object' || !upload) {
      continue
    }

    for (const field of REMOVED_UPLOAD_FIELDS) {
      if (field in upload) {
        errors.push(`Collection "${collection.slug}" uses the removed \`upload.${field}\` option.`)
      }
    }

    if ('variants' in upload) {
      errors.push(
        `Collection "${collection.slug}" sets \`upload.variants\`, which only a file transformer writes. Declare image sizes in \`upload.imageSizes\` and configure other variants on their transformer.`,
      )
    }
  }

  if (errors.length > 0) {
    if (!hasGlobalTransformers) {
      errors.push(MIGRATION_HINT)
    }
    throw new InvalidConfiguration(errors.join(' '))
  }
}
