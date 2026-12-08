import type { CollectionConfig, JoinField } from 'payload'

import { mongooseList } from '../../__helpers/shared/isMongoose.js'
import { getCurrentDatabaseAdapter } from '../../dbAdapters.js'
import { draftJoinArticlesSlug, draftJoinNotesSlug, draftJoinWorkspacesSlug } from '../shared.js'

export const DraftJoinWorkspaces: CollectionConfig = {
  slug: draftJoinWorkspacesSlug,
  access: { read: () => true },
  fields: [
    // Localized polymorphic membership is exercised only by the MongoDB fallback regression.
    ...(mongooseList.includes(getCurrentDatabaseAdapter())
      ? [
          {
            name: 'localizedDocuments',
            type: 'join',
            collection: [draftJoinArticlesSlug, draftJoinNotesSlug],
            on: 'localizedWorkspace',
          } satisfies JoinField,
        ]
      : []),
    { name: 'title', type: 'text' },
    {
      name: 'documents',
      access: {
        read: ({ doc, req }) =>
          !req.context.hideWorkspaceMembership || doc?.title === 'Visible workspace',
      },
      type: 'join',
      collection: [draftJoinArticlesSlug, draftJoinNotesSlug],
      on: 'workspace',
    },
  ],
}
