import { LinkJSXConverter } from './converters'

export const converters = {
  ...LinkJSXConverter({
    internalDocToHref: () => '/',
  }),
}
