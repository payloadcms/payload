/**
 * Framework-agnostic page metadata for the Admin Panel, used by `admin.meta` on the root config,
 * collections, globals and views.
 *
 * The shape follows the Next.js `Metadata` API so existing configs keep working, but it's defined
 * here so Payload doesn't depend on `next` for its types. `@payloadcms/next` checks that this type
 * stays assignable to Next's `Metadata`.
 *
 * @see https://nextjs.org/docs/app/api-reference/functions/generate-metadata
 */
export type PayloadMetadata = {
  abstract?: null | string
  alternates?: MetadataAlternateURLs | null
  appleWebApp?: boolean | MetadataAppleWebApp | null
  applicationName?: null | string
  appLinks?: MetadataAppLinks | null
  archives?: Array<string> | null | string
  assets?: Array<string> | null | string
  authors?: Array<MetadataAuthor> | MetadataAuthor | null
  bookmarks?: Array<string> | null | string
  category?: null | string
  classification?: null | string
  /**
   * @deprecated Next.js moved this to the `viewport` export.
   */
  colorScheme?: MetadataColorScheme | null
  creator?: null | string
  description?: null | string
  facebook?: MetadataFacebook | null
  formatDetection?: MetadataFormatDetection | null
  generator?: null | string
  icons?: Array<MetadataIcon> | MetadataIcons | MetadataIconURL | null
  itunes?: MetadataItunesApp | null
  keywords?: Array<string> | null | string
  manifest?: null | string | URL
  /**
   * Base URL that relative URLs in other fields (like Open Graph images) resolve against.
   */
  metadataBase?: null | string | URL
  openGraph?: MetadataOpenGraph | null
  other?: Record<string, Array<number | string> | number | string>
  pagination?: {
    next?: null | string | URL
    previous?: null | string | URL
  }
  pinterest?: MetadataPinterest | null
  publisher?: null | string
  referrer?: MetadataReferrer | null
  robots?: MetadataRobots | null | string
  /**
   * @deprecated Next.js moved this to the `viewport` export.
   */
  themeColor?: Array<MetadataThemeColor> | MetadataThemeColor | null | string
  title?: MetadataTemplateString | null | string
  twitter?: MetadataTwitter | null
  verification?: MetadataVerification
  /**
   * @deprecated Next.js moved this to the `viewport` export.
   */
  viewport?: MetadataViewport | null | string
}

/**
 * `default` is used when a child segment doesn't set a title, `template` wraps child titles
 * (`%s` is replaced), and `absolute` ignores any parent template.
 */
export type MetadataTemplateString =
  | {
      absolute: string
    }
  | {
      absolute: string
      template: null | string
    }
  | {
      default: string
      template: string
    }

export type MetadataAuthor = {
  name?: string
  url?: string | URL
}

export type MetadataReferrer =
  | 'no-referrer'
  | 'no-referrer-when-downgrade'
  | 'origin'
  | 'origin-when-cross-origin'
  | 'same-origin'
  | 'strict-origin'
  | 'strict-origin-when-cross-origin'

export type MetadataColorScheme =
  | 'dark'
  | 'dark light'
  | 'light'
  | 'light dark'
  | 'normal'
  | 'only light'

export type MetadataThemeColor = {
  color: string
  media?: string
}

export type MetadataViewport = {
  height?: number | string
  initialScale?: number
  interactiveWidget?: 'overlays-content' | 'resizes-content' | 'resizes-visual'
  maximumScale?: number
  minimumScale?: number
  userScalable?: boolean
  viewportFit?: 'auto' | 'contain' | 'cover'
  width?: number | string
}

type MetadataRobotsInfo = {
  follow?: boolean
  index?: boolean
  indexifembedded?: boolean
  'max-image-preview'?: 'large' | 'none' | 'standard'
  'max-snippet'?: number
  'max-video-preview'?: number | string
  noarchive?: boolean
  nocache?: boolean
  noimageindex?: boolean
  nositelinkssearchbox?: boolean
  nosnippet?: boolean
  notranslate?: boolean
  unavailable_after?: string
}

export type MetadataRobots = {
  googleBot?: MetadataRobotsInfo | string
} & MetadataRobotsInfo

export type MetadataAlternateLinkDescriptor = {
  title?: string
  url: string | URL
}

type MetadataAlternateURL = Array<MetadataAlternateLinkDescriptor> | null | string | URL

export type MetadataAlternateURLs = {
  canonical?: MetadataAlternateLinkDescriptor | null | string | URL
  /**
   * Keyed by `hreflang`, like `en-US` or `x-default`.
   */
  languages?: Record<string, MetadataAlternateURL | undefined>
  media?: Record<string, MetadataAlternateURL>
  types?: Record<string, MetadataAlternateURL>
}

export type MetadataIconURL = string | URL

export type MetadataIconDescriptor = {
  color?: string
  fetchPriority?: 'auto' | 'high' | 'low'
  media?: string
  /**
   * Defaults to `icon`, unless the descriptor is nested in `MetadataIcons`.
   */
  rel?: string
  sizes?: string
  type?: string
  url: string | URL
}

export type MetadataIcon = MetadataIconDescriptor | MetadataIconURL

export type MetadataIcons = {
  /** `rel="apple-touch-icon"` */
  apple?: Array<MetadataIcon> | MetadataIcon
  /** `rel="icon"` */
  icon?: Array<MetadataIcon> | MetadataIcon
  /** `rel` comes from each descriptor and defaults to `icon` */
  other?: Array<MetadataIconDescriptor> | MetadataIconDescriptor
  /** `rel="shortcut icon"` */
  shortcut?: Array<MetadataIcon> | MetadataIcon
}

export type MetadataOGImageDescriptor = {
  alt?: string
  height?: number | string
  secureUrl?: string | URL
  type?: string
  url: string | URL
  width?: number | string
}

export type MetadataOGImage = MetadataOGImageDescriptor | string | URL

type MetadataOGAudioDescriptor = {
  secureUrl?: string | URL
  type?: string
  url: string | URL
}

type MetadataOGVideoDescriptor = {
  height?: number | string
  secureUrl?: string | URL
  type?: string
  url: string | URL
  width?: number | string
}

type MetadataOGTrack = {
  disc?: number
  track?: number
  url: string | URL
}

type MetadataOGActor = {
  role?: string
  url: string | URL
}

type MetadataURLList = Array<string | URL> | null | string | URL

type MetadataOpenGraphBase = {
  alternateLocale?: Array<string> | string
  audio?: Array<MetadataOGAudioDescriptor | string | URL> | MetadataOGAudioDescriptor | string | URL
  countryName?: string
  description?: string
  determiner?: '' | 'a' | 'an' | 'auto' | 'the'
  emails?: Array<string> | string
  faxNumbers?: Array<string> | string
  images?: Array<MetadataOGImage> | MetadataOGImage
  locale?: string
  phoneNumbers?: Array<string> | string
  siteName?: string
  title?: MetadataTemplateString | string
  ttl?: number
  url?: null | string | URL
  videos?:
    | Array<MetadataOGVideoDescriptor | string | URL>
    | MetadataOGVideoDescriptor
    | string
    | URL
}

type MetadataOpenGraphVideoDetails = {
  actors?: Array<MetadataOGActor | string | URL> | MetadataOGActor | null | string | URL
  directors?: MetadataURLList
  duration?: null | number
  releaseDate?: null | string
  tags?: Array<string> | null | string
  writers?: MetadataURLList
}

/**
 * Open Graph metadata. Setting `type` unlocks the extra fields for that object type.
 *
 * @see https://ogp.me
 */
export type MetadataOpenGraph =
  | ({
      albums?: Array<MetadataOGTrack | string | URL> | MetadataOGTrack | null | string | URL
      duration?: null | number
      musicians?: MetadataURLList
      type: 'music.song'
    } & MetadataOpenGraphBase)
  | ({
      authors?: MetadataURLList
      expirationTime?: string
      modifiedTime?: string
      publishedTime?: string
      section?: null | string
      tags?: Array<string> | null | string
      type: 'article'
    } & MetadataOpenGraphBase)
  | ({
      authors?: MetadataURLList
      isbn?: null | string
      releaseDate?: null | string
      tags?: Array<string> | null | string
      type: 'book'
    } & MetadataOpenGraphBase)
  | ({
      creators?: MetadataURLList
      songs?: Array<MetadataOGTrack | string | URL> | MetadataOGTrack | null | string | URL
      type: 'music.playlist'
    } & MetadataOpenGraphBase)
  | ({
      creators?: MetadataURLList
      type: 'music.radio_station'
    } & MetadataOpenGraphBase)
  | ({
      firstName?: null | string
      gender?: null | string
      lastName?: null | string
      type: 'profile'
      username?: null | string
    } & MetadataOpenGraphBase)
  | ({
      musicians?: MetadataURLList
      releaseDate?: null | string
      songs?: Array<MetadataOGTrack | string | URL> | MetadataOGTrack | null | string | URL
      type: 'music.album'
    } & MetadataOpenGraphBase)
  | ({
      series?: null | string | URL
      type: 'video.episode'
    } & MetadataOpenGraphBase &
      MetadataOpenGraphVideoDetails)
  | ({
      type: 'video.movie'
    } & MetadataOpenGraphBase &
      MetadataOpenGraphVideoDetails)
  | ({
      type: 'video.other' | 'video.tv_show' | 'website'
    } & MetadataOpenGraphBase)
  | MetadataOpenGraphBase

export type MetadataTwitterImageDescriptor = {
  alt?: string
  height?: number | string
  secureUrl?: string | URL
  type?: string
  url: string | URL
  width?: number | string
}

export type MetadataTwitterImage = MetadataTwitterImageDescriptor | string | URL

type MetadataTwitterBase = {
  creator?: null | string
  creatorId?: null | string
  description?: null | string
  images?: Array<MetadataTwitterImage> | MetadataTwitterImage
  site?: null | string
  siteId?: null | string
  title?: MetadataTemplateString | string
}

type MetadataTwitterPlayerDescriptor = {
  height: number
  playerUrl: string | URL
  streamUrl: string | URL
  width: number
}

type MetadataTwitterAppDescriptor = {
  id: {
    googleplay?: string
    ipad?: number | string
    iphone?: number | string
  }
  name?: string
  url?: {
    googleplay?: string | URL
    ipad?: string | URL
    iphone?: string | URL
  }
}

/**
 * Twitter (X) card metadata. Falls back to Open Graph values when not set.
 */
export type MetadataTwitter =
  | ({
      app: MetadataTwitterAppDescriptor
      card: 'app'
    } & MetadataTwitterBase)
  | ({
      card: 'player'
      players: Array<MetadataTwitterPlayerDescriptor> | MetadataTwitterPlayerDescriptor
    } & MetadataTwitterBase)
  | ({
      card: 'summary' | 'summary_large_image'
    } & MetadataTwitterBase)
  | MetadataTwitterBase

export type MetadataVerification = {
  google?: (number | string)[] | null | number | string
  me?: (number | string)[] | null | number | string
  other?: Record<string, (number | string)[] | number | string>
  yahoo?: (number | string)[] | null | number | string
  yandex?: (number | string)[] | null | number | string
}

type MetadataAppleImage =
  | {
      media?: string
      url: string
    }
  | string

export type MetadataAppleWebApp = {
  capable?: boolean
  startupImage?: Array<MetadataAppleImage> | MetadataAppleImage
  statusBarStyle?: 'black' | 'black-translucent' | 'default'
  title?: string
}

type MetadataAppLinksApple = {
  app_name?: string
  app_store_id?: number | string
  url: string | URL
}

type MetadataAppLinksAndroid = {
  app_name?: string
  class?: string
  package: string
  url?: string | URL
}

type MetadataAppLinksWindows = {
  app_id?: string
  app_name?: string
  url: string | URL
}

type MetadataAppLinksWeb = {
  should_fallback?: boolean
  url: string | URL
}

export type MetadataAppLinks = {
  android?: Array<MetadataAppLinksAndroid> | MetadataAppLinksAndroid
  ios?: Array<MetadataAppLinksApple> | MetadataAppLinksApple
  ipad?: Array<MetadataAppLinksApple> | MetadataAppLinksApple
  iphone?: Array<MetadataAppLinksApple> | MetadataAppLinksApple
  web?: Array<MetadataAppLinksWeb> | MetadataAppLinksWeb
  windows?: Array<MetadataAppLinksWindows> | MetadataAppLinksWindows
  windows_phone?: Array<MetadataAppLinksWindows> | MetadataAppLinksWindows
  windows_universal?: Array<MetadataAppLinksWindows> | MetadataAppLinksWindows
}

export type MetadataItunesApp = {
  appArgument?: string
  appId: string
}

export type MetadataFacebook =
  | {
      admins: Array<string> | string
      appId?: undefined
    }
  | {
      admins?: Array<string>
      appId?: string
    }
  | {
      admins?: undefined
      appId: string
    }

export type MetadataPinterest = {
  richPin?: boolean | string
}

export type MetadataFormatDetection = {
  address?: boolean
  date?: boolean
  email?: boolean
  telephone?: boolean
  url?: boolean
}
