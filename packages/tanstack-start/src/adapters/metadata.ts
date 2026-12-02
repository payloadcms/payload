import type { AnyRouteMatch } from '@tanstack/react-router'
import type { MetaConfig } from 'payload'

import { getTitleString, getViewportContent } from '@payloadcms/ui/shared'

type RouterLink = NonNullable<NonNullable<AnyRouteMatch['links']>[number]>
type RouterMeta = NonNullable<NonNullable<AnyRouteMatch['meta']>[number]>

/**
 * The TanStack Router `head()` tags for an admin page.
 *
 * The admin-page loader builds them on the server from the resolved `MetaConfig`, so only plain
 * tag attributes cross the wire. The `MetaConfig` itself can't, since its `metadataBase` is a
 * `URL`. The tags pick just the attributes set here, because the full element types include
 * event handlers, which TanStack Start rejects as unserializable loader data.
 */
export type AdminPageHead = {
  links: Pick<RouterLink, 'href' | 'hrefLang' | 'media' | 'rel' | 'sizes' | 'title' | 'type'>[]
  meta: Pick<RouterMeta, 'charSet' | 'content' | 'name' | 'property' | 'title'>[]
}

/**
 * Returns the loader's admin-page head tags, or the defaults while there are none.
 *
 * ```ts
 * export const Route = createFileRoute('/admin/$')({
 *   head: ({ loaderData }) => getAdminMeta(loaderData?.head),
 * })
 * ```
 */
export const getAdminMeta = (head?: AdminPageHead): AdminPageHead =>
  head ?? { links: [], meta: getDefaultMeta(getViewportContent()) }

const getDefaultMeta = (viewport: string): AdminPageHead['meta'] => [
  { charSet: 'utf-8' },
  { name: 'viewport', content: viewport },
]

type Content = null | number | string | undefined

/** Adds a `name` or `property` meta tag for each non-empty value, in order. */
const addMeta = (
  head: AdminPageHead,
  attribute: 'name' | 'property',
  tags: Record<string, Content>,
) => {
  for (const [key, value] of Object.entries(tags)) {
    if (value === undefined || value === null || value === '') {
      continue
    }
    const content = String(value)
    head.meta.push(attribute === 'name' ? { name: key, content } : { content, property: key })
  }
}

const asList = <T>(value: null | T | T[] | undefined): T[] =>
  Array.isArray(value) ? value : value === undefined || value === null ? [] : [value]

type URLValue = { url: string | URL } | string | URL

/** A metadata URL field may be a string, a `URL`, or a descriptor with a `url`. */
const urlOf = (value: null | undefined | URLValue): string | undefined => {
  if (value === undefined || value === null) {
    return undefined
  }
  return typeof value === 'string' || value instanceof URL ? String(value) : String(value.url)
}

/** The descriptor object of a URL field, if it is one. */
const descriptorOf = <T extends { url: string | URL }>(
  value: null | string | T | undefined | URL,
): T | undefined =>
  value && typeof value === 'object' && !(value instanceof URL) ? value : undefined

// Matches the directives Next.js serializes from an object-form `robots` value.
const robotsDirectives = [
  'noarchive',
  'nosnippet',
  'noimageindex',
  'nocache',
  'notranslate',
  'indexifembedded',
  'nositelinkssearchbox',
  'unavailable_after',
  'max-video-preview',
  'max-image-preview',
  'max-snippet',
] as const

type Robots = Exclude<NonNullable<MetaConfig['robots']>, string>
type RobotsInfo = Omit<Robots, 'googleBot'>

const resolveRobots = (robots: null | RobotsInfo | string | undefined): string | undefined => {
  if (!robots || typeof robots === 'string') {
    return robots || undefined
  }

  const directives: string[] = []

  if (typeof robots.index === 'boolean') {
    directives.push(robots.index ? 'index' : 'noindex')
  }
  if (typeof robots.follow === 'boolean') {
    directives.push(robots.follow ? 'follow' : 'nofollow')
  }
  for (const directive of robotsDirectives) {
    const value = robots[directive]
    if (value === true) {
      directives.push(directive)
    } else if (typeof value === 'string' || typeof value === 'number') {
      directives.push(`${directive}:${value}`)
    }
  }

  return directives.length ? directives.join(', ') : undefined
}

type Icon = Extract<NonNullable<MetaConfig['icons']>, unknown[]>[number]
type IconMap = Exclude<NonNullable<MetaConfig['icons']>, Icon | Icon[]>

const toIconLinks = (icons: Icon | Icon[] | undefined, rel: string): AdminPageHead['links'] =>
  asList(icons).flatMap((icon) => {
    const href = urlOf(icon)
    if (!href) {
      return []
    }
    const descriptor = descriptorOf(icon)
    return [
      {
        href,
        rel: descriptor?.rel ?? rel,
        ...(descriptor?.media ? { media: descriptor.media } : {}),
        ...(descriptor?.sizes ? { sizes: descriptor.sizes } : {}),
        ...(descriptor?.type ? { type: descriptor.type } : {}),
      },
    ]
  })

const isIconMap = (icons: MetaConfig['icons']): icons is IconMap =>
  typeof icons === 'object' &&
  icons !== null &&
  !(icons instanceof URL) &&
  !Array.isArray(icons) &&
  !('url' in icons)

/** `icons` is a URL, a descriptor, a list of either, or an object keyed by icon kind. */
const resolveIcons = (icons: MetaConfig['icons']): AdminPageHead['links'] => {
  if (!isIconMap(icons)) {
    return toIconLinks(icons ?? undefined, 'icon')
  }
  return [
    ...toIconLinks(icons.shortcut, 'shortcut icon'),
    ...toIconLinks(icons.icon, 'icon'),
    ...toIconLinks(icons.apple, 'apple-touch-icon'),
    ...toIconLinks(icons.other, 'icon'),
  ]
}

/**
 * Builds the TanStack Router `head()` tags for an admin page from its resolved `MetaConfig`,
 * mirroring the tags Next.js renders natively from the same config.
 *
 * TanStack Router keeps one tag per `name` or `property`, the last one, so only the first
 * (primary) Open Graph and Twitter image and the first value of each repeated `other` entry are
 * rendered.
 */
export const toAdminPageHead = (
  meta: MetaConfig,
  {
    pathname,
    viewport = getViewportContent(),
  }: {
    /** The page's path, which `./` canonical, alternate and `og:url` URLs are relative to. */
    pathname?: string
    viewport?: string
  } = {},
): AdminPageHead => {
  const head: AdminPageHead = { links: [], meta: getDefaultMeta(viewport) }

  // Next.js resolves relative URL fields against `metadataBase`. Crawlers ignore relative
  // `og:image` and canonical URLs, so do the same here.
  const metadataBase = meta.metadataBase ? String(meta.metadataBase) : undefined
  const toAbsoluteURL = (url: string): string => {
    if (!metadataBase || !URL.canParse(url, metadataBase)) {
      return url
    }
    return new URL(url, metadataBase).toString()
  }

  // Like Next.js, a canonical, alternate or `og:url` URL starting with `./` is relative to the page
  // itself.
  const toPageRelativeURL = (url: string): string => {
    if (!pathname || !url.startsWith('./')) {
      return toAbsoluteURL(url)
    }
    const resolved = new URL(url, `http://localhost${pathname.replace(/\/?$/, '/')}`)
    const resolvedPathname =
      resolved.pathname.length > 1 ? resolved.pathname.replace(/\/$/, '') : resolved.pathname
    return toAbsoluteURL(`${resolvedPathname}${resolved.search}${resolved.hash}`)
  }

  const title = getTitleString(meta.title)
  if (title) {
    head.meta.push({ title })
  }

  addMeta(head, 'name', {
    'application-name': meta.applicationName,
    description: meta.description,
    googlebot:
      meta.robots && typeof meta.robots === 'object'
        ? resolveRobots(meta.robots.googleBot)
        : undefined,
    keywords: Array.isArray(meta.keywords) ? meta.keywords.join(', ') : meta.keywords,
    robots: resolveRobots(meta.robots),
  })

  const og = meta.openGraph
  const ogImage = asList(og?.images)[0]
  const ogImageURL = urlOf(ogImage)
  const ogImageDescriptor = descriptorOf(ogImage)
  const ogURL = urlOf(og?.url)
  if (og) {
    addMeta(head, 'property', {
      'og:description': og.description,
      'og:image': ogImageURL ? toAbsoluteURL(ogImageURL) : undefined,
      'og:image:alt': ogImageDescriptor?.alt,
      'og:image:height': ogImageDescriptor?.height,
      'og:image:width': ogImageDescriptor?.width,
      'og:locale': og.locale,
      'og:site_name': og.siteName,
      'og:title': getTitleString(og.title),
      'og:type': 'type' in og ? og.type : undefined,
      'og:url': ogURL ? toPageRelativeURL(ogURL) : undefined,
    })
  }

  // Like Next.js, Twitter tags inherit the title, description and images from Open Graph.
  const twitter = meta.twitter
  if (og || twitter) {
    const image = twitter?.images ? asList(twitter.images)[0] : ogImage
    const imageURL = urlOf(image)
    addMeta(head, 'name', {
      'twitter:card':
        (twitter && 'card' in twitter ? twitter.card : undefined) ??
        (imageURL ? 'summary_large_image' : 'summary'),
      'twitter:creator': twitter?.creator,
      'twitter:creator:id': twitter?.creatorId,
      'twitter:description': twitter?.description ?? og?.description,
      'twitter:image': imageURL ? toAbsoluteURL(imageURL) : undefined,
      'twitter:image:alt': descriptorOf(image)?.alt,
      'twitter:site': twitter?.site,
      'twitter:site:id': twitter?.siteId,
      'twitter:title': getTitleString(twitter?.title) ?? getTitleString(og?.title),
    })
  }

  for (const [name, value] of Object.entries(meta.other ?? {})) {
    addMeta(head, 'name', { [name]: asList(value)[0] })
  }

  const canonical = urlOf(meta.alternates?.canonical)
  if (canonical) {
    head.links.push({ href: toPageRelativeURL(canonical), rel: 'canonical' })
  }

  const alternates = [
    ...Object.entries(meta.alternates?.languages ?? {}).map(([hrefLang, value]) => ({
      attributes: { hrefLang },
      value,
    })),
    ...Object.entries(meta.alternates?.media ?? {}).map(([media, value]) => ({
      attributes: { media },
      value,
    })),
    ...Object.entries(meta.alternates?.types ?? {}).map(([type, value]) => ({
      attributes: { type },
      value,
    })),
  ]
  for (const { attributes, value } of alternates) {
    for (const alternate of Array.isArray(value) ? value : [value]) {
      const href = urlOf(alternate)
      if (href) {
        const alternateTitle = descriptorOf(alternate)?.title
        head.links.push({
          ...attributes,
          href: toPageRelativeURL(href),
          rel: 'alternate',
          ...(alternateTitle ? { title: alternateTitle } : {}),
        })
      }
    }
  }

  const manifest = urlOf(meta.manifest)
  if (manifest) {
    head.links.push({ href: toAbsoluteURL(manifest), rel: 'manifest' })
  }

  head.links.push(...resolveIcons(meta.icons))

  return head
}
