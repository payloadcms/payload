import type { Metadata } from './metadata.generated.js'

/**
 * Framework-agnostic page metadata for the Admin Panel, used by `admin.meta` on the root config,
 * collections, globals and views.
 *
 * This is the Next.js `Metadata` type, copied into `metadata.generated.ts` by
 * `pnpm generate:metadata-types` so Payload doesn't depend on `next` for its types.
 *
 * @see https://nextjs.org/docs/app/api-reference/functions/generate-metadata
 */
export type PayloadMetadata = Metadata

export type {
  AlternateURLs as MetadataAlternateURLs,
  Icon as MetadataIcon,
  IconDescriptor as MetadataIconDescriptor,
  Icons as MetadataIcons,
  OpenGraph as MetadataOpenGraph,
  Robots as MetadataRobots,
  TemplateString as MetadataTemplateString,
  Twitter as MetadataTwitter,
} from './metadata.generated.js'
