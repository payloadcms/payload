// Keep cold development compiles independent of Google Fonts availability.
import '@fontsource-variable/inter'
import '@fontsource-variable/roboto-mono'
// eslint-disable-next-line payload/no-imports-from-self -- SWC removes relative CSS imports from the Next adapter.
import '@payloadcms/next/internal/font-styles'

export const fonts = [{ variable: 'payload-local-fonts' }]
