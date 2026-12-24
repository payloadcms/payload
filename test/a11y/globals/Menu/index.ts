import type { GlobalConfig } from 'payload'

export const menuSlug = 'menu'

export const MenuGlobal: GlobalConfig = {
  slug: menuSlug,
  generateFrontendURL: () => 'https://example.com/accessibility-post',
  fields: [
    {
      name: 'globalText',
      type: 'text',
    },
  ],
  versions: true,
}
