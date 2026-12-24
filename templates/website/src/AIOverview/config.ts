import type { GlobalConfig } from 'payload'

import { revalidateAIOverview } from './hooks/revalidateAIOverview'

export const AIOverview: GlobalConfig = {
  slug: 'ai-overview',
  label: 'AI Overview',
  access: {
    read: () => true,
  },
  admin: {
    description:
      'The text that opens /llms.txt, a file AI assistants can read to learn about your site. Links to your published pages and posts are added below it.',
  },
  fields: [
    {
      name: 'title',
      type: 'text',
      defaultValue: 'Payload Website Template',
      required: true,
    },
    {
      name: 'summary',
      type: 'text',
      admin: {
        description: 'One sentence that says what your site is.',
      },
    },
    {
      name: 'details',
      type: 'textarea',
      admin: {
        description: 'Anything else an assistant should know. Supports Markdown.',
      },
    },
  ],
  hooks: {
    afterChange: [revalidateAIOverview],
  },
  versions: false,
}
