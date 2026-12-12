import type { Payload } from 'payload'

/** Add unrelated uploads and revisions without writing image files to disk. */
export async function seedLocalizedUploadHistory({
  from,
  payload,
  to,
}: {
  from: number
  payload: Payload
  to: number
}) {
  const collection = 'localized-media'
  const batchSize = 25

  for (let start = from; start < to; start += batchSize) {
    const count = Math.min(batchSize, to - start)
    await Promise.all(
      Array.from({ length: count }, async (_, offset) => {
        const name = 'unrelated-' + (start + offset)
        const data = { filename: { en: name + '-en.png', fr: name + '-fr.png' } }
        const { id } = await payload.db.create({ collection, data })
        const timestamp = new Date().toISOString()
        await payload.db.createVersion({
          autosave: false,
          collectionSlug: collection,
          createdAt: timestamp,
          parent: id,
          updatedAt: timestamp,
          versionData: data,
        })
      }),
    )
  }
}
