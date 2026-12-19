import { createPayloadRequest, type TaskConfig } from 'payload'

import { waitAtParallelJobBarrier } from '../utilities.js'

export const ReadLinkedItemAsUserTask: TaskConfig<'ReadLinkedItemAsUser'> = {
  slug: 'ReadLinkedItemAsUser',
  handler: async ({ input, req }) => {
    const { docs: users } = await req.payload.find({
      collection: 'users',
      limit: 1,
      overrideAccess: true,
      where: {
        email: {
          equals: input.userEmail,
        },
      },
    })

    const targetUser = users[0]
    if (!targetUser) {
      throw new Error(`User not found: ${input.userEmail}`)
    }

    await createPayloadRequest({
      context: { jobTag: input.tag },
      payload: req.payload,
      req,
      user: {
        ...targetUser,
        collection: 'users',
      },
    })

    await waitAtParallelJobBarrier()

    const { docs: items } = await req.payload.find({
      collection: 'linked-items',
      depth: 1,
      limit: 1,
      overrideAccess: false,
      req,
      where: {
        title: {
          equals: input.itemTitle,
        },
      },
    })

    const item = items[0]
    const populatedNote = item?.note && typeof item.note === 'object' ? item.note : null

    return {
      output: {
        contextTag: typeof req.context.jobTag === 'string' ? req.context.jobTag : '',
        populatedSecret: populatedNote ? populatedNote.secretText : '',
      },
    }
  },
  inputSchema: [
    {
      name: 'itemTitle',
      type: 'text',
      required: true,
    },
    {
      name: 'tag',
      type: 'text',
      required: true,
    },
    {
      name: 'userEmail',
      type: 'text',
      required: true,
    },
  ],
  outputSchema: [
    {
      name: 'contextTag',
      type: 'text',
      required: true,
    },
    {
      name: 'populatedSecret',
      type: 'text',
      required: true,
    },
  ],
}
