import type { Payload } from 'payload'

import { generateFrontendURL, getPayload } from 'payload'
import config from '@payload-config'
import { unstable_cache } from 'next/cache'
import { getServerSideURL } from '@/utilities/getURL'

const getLinks = async (payload: Payload, collection: 'pages' | 'posts') => {
  const { docs } = await payload.find({
    collection,
    overrideAccess: false,
    draft: false,
    depth: 0,
    limit: 1000,
    pagination: false,
    where: {
      _status: {
        equals: 'published',
      },
    },
    select: {
      slug: true,
      title: true,
      meta: {
        description: true,
      },
    },
  })

  const links = await Promise.all(
    docs.map(async (doc) => {
      const url = await generateFrontendURL({ collection, doc, payload })

      if (!url) return null

      // Brackets would end the Markdown link early
      const title = doc.title.replace(/[[\]]/g, '\\$&')
      const link = `- [${title}](${new URL(url, getServerSideURL())})`

      // Each link has to stay on one line
      return [link, doc.meta?.description].filter(Boolean).join(': ').replace(/\s+/g, ' ')
    }),
  )

  return links.filter(Boolean).join('\n')
}

const getLLMsTxt = unstable_cache(
  async () => {
    const payload = await getPayload({ config })

    const [{ title, summary, details }, pages, posts] = await Promise.all([
      payload.findGlobal({ slug: 'ai-overview', depth: 0, overrideAccess: false }),
      getLinks(payload, 'pages'),
      getLinks(payload, 'posts'),
    ])

    return [
      `# ${title}`,
      summary && `> ${summary}`,
      details,
      pages && `## Pages\n\n${pages}`,
      posts && `## Posts\n\n${posts}`,
    ]
      .filter(Boolean)
      .join('\n\n')
  },
  ['llms-txt'],
  {
    // The sitemap tags are revalidated whenever a page or post is published, unpublished or deleted
    tags: ['global_ai-overview', 'pages-sitemap', 'posts-sitemap'],
  },
)

export async function GET() {
  return new Response(await getLLMsTxt(), {
    headers: { 'Content-Type': 'text/plain; charset=utf-8' },
  })
}
