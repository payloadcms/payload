import type { Metadata } from 'next'
import type { PayloadMetadata, SanitizedConfig } from 'payload'

import { generatePageMetadata as generateMetadata } from '@payloadcms/ui/views/Root/generatePageMetadata'

import { getNextRequestI18n } from '../utilities/getNextRequestI18n.js'
import { adminViews } from './views.js'

type Args = {
  config: Promise<SanitizedConfig>
  params: Promise<{
    [key: string]: string | string[]
  }>
  searchParams: Promise<{
    [key: string]: string | string[]
  }>
}

/**
 * Payload defines its own `PayloadMetadata` so core doesn't depend on `next`. It mirrors Next's
 * `Metadata`, and this is where the two meet: if they drift apart, this fails to type check.
 */
const toNextMetadata = (metadata: PayloadMetadata): Metadata => metadata

export const generatePageMetadata = async ({
  config: configPromise,
  params: paramsPromise,
}: Args): Promise<Metadata> => {
  const config = await configPromise
  const params = await paramsPromise
  const i18n = await getNextRequestI18n({ config })

  const metadata = await generateMetadata({ adminViews, config, i18n, params })

  return toNextMetadata(metadata)
}
