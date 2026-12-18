import type { MetaConfig, MetadataIconDescriptor } from 'payload'

import * as qs from 'qs-esm'

import { payloadFaviconDark, payloadFaviconLight, staticOGImage } from '../assets/index.js'
import { getMetaTitleText } from './getMetaTitleText.js'

const appendTitleSuffix = (
  title: MetaConfig['title'],
  suffix: string | undefined,
): MetaConfig['title'] => {
  if (!suffix || !title) {
    return title ?? undefined
  }
  if (typeof title === 'string') {
    return `${title} ${suffix}`
  }

  if ('default' in title) {
    return { default: `${title.default} ${suffix}`, template: `${title.template} ${suffix}` }
  }

  if ('template' in title) {
    return {
      absolute: `${title.absolute} ${suffix}`,
      template: title.template !== null ? `${title.template} ${suffix}` : null,
    }
  }

  return { absolute: `${title.absolute} ${suffix}` }
}

const defaultOpenGraph: MetaConfig['openGraph'] = {
  description:
    'Payload is a headless CMS and application framework built with TypeScript, Node.js, and React.',
  siteName: 'Payload App',
  title: 'Payload App',
}

export const formatMetadata = async (
  args: { serverURL?: string } & MetaConfig,
): Promise<MetaConfig> => {
  const { defaultOGImageType, serverURL, titleSuffix, ...rest } = args
  const incomingMetadata: MetaConfig = rest

  const faviconDark = payloadFaviconDark as { src: string } | string
  const faviconLight = payloadFaviconLight as { src: string } | string
  const ogImage = staticOGImage as { src: string } | string

  const icons: MetaConfig['icons'] =
    incomingMetadata.icons ||
    ([
      {
        type: 'image/png',
        rel: 'icon',
        sizes: '32x32',
        url: typeof faviconDark === 'object' ? faviconDark.src : faviconDark,
      },
      {
        type: 'image/png',
        media: '(prefers-color-scheme: dark)',
        rel: 'icon',
        sizes: '32x32',
        url: typeof faviconLight === 'object' ? faviconLight.src : faviconLight,
      },
    ] satisfies Array<MetadataIconDescriptor>)

  const metaTitle: MetaConfig['title'] = appendTitleSuffix(incomingMetadata.title, titleSuffix)

  const titleStringForOg: string | undefined =
    typeof incomingMetadata.openGraph?.title === 'string'
      ? incomingMetadata.openGraph.title
      : getMetaTitleText(incomingMetadata.title)

  const ogTitle = [titleStringForOg, titleSuffix].filter(Boolean).join(' ')

  const mergedOpenGraph: MetaConfig['openGraph'] = {
    ...(defaultOpenGraph || {}),
    ...(defaultOGImageType === 'dynamic'
      ? {
          images: [
            {
              alt: ogTitle,
              height: 630,
              url: `/api/og${qs.stringify(
                {
                  description:
                    incomingMetadata.openGraph?.description || defaultOpenGraph.description,
                  title: ogTitle,
                },
                {
                  addQueryPrefix: true,
                },
              )}`,
              width: 1200,
            },
          ],
        }
      : {}),
    ...(defaultOGImageType === 'static'
      ? {
          images: [
            {
              alt: ogTitle,
              height: 480,
              url: typeof ogImage === 'object' ? ogImage.src : ogImage,
              width: 640,
            },
          ],
        }
      : {}),
    title: ogTitle,
    ...(incomingMetadata.openGraph || {}),
  }

  return Promise.resolve({
    ...incomingMetadata,
    icons,
    metadataBase: new URL(
      serverURL ||
        process.env.PAYLOAD_PUBLIC_SERVER_URL ||
        `http://localhost:${process.env.PORT || 3000}`,
    ),
    openGraph: mergedOpenGraph,
    title: metaTitle,
  })
}
