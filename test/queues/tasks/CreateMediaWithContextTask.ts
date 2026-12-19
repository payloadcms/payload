import type { TaskConfig } from 'payload'

export const CreateMediaWithContextTask: TaskConfig<'CreateMediaWithContext'> = {
  slug: 'CreateMediaWithContext',
  handler: async ({ input, req }) => {
    req.context.owner = input.owner

    const created = await req.payload.create({
      collection: 'media',
      data: {
        owner: input.owner,
      },
      depth: input.depth,
      file: {
        name: input.filename,
        data: Buffer.from(input.content, 'utf8'),
        mimetype: 'text/plain',
        size: Buffer.byteLength(input.content, 'utf8'),
      },
      overrideAccess: true,
      req,
    })

    return {
      output: {
        filename: created.filename ?? '',
        mediaID: String(created.id),
      },
    }
  },
  inputSchema: [
    {
      name: 'content',
      type: 'text',
      required: true,
    },
    {
      name: 'depth',
      type: 'number',
      required: true,
    },
    {
      name: 'filename',
      type: 'text',
      required: true,
    },
    {
      name: 'owner',
      type: 'text',
      required: true,
    },
  ],
  outputSchema: [
    {
      name: 'filename',
      type: 'text',
      required: true,
    },
    {
      name: 'mediaID',
      type: 'text',
      required: true,
    },
  ],
}
