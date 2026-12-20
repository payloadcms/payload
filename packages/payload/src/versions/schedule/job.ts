import type { Field } from '../../fields/config/types.js'
import type { User } from '../../index.js'
import type { TaskConfig } from '../../queues/config/types/taskTypes.js'
import type { SchedulePublishTaskInput } from './types.js'

type Args = {
  authCollectionSlugs: string[]
  collections: string[]
  globals: string[]
}

export const getSchedulePublishTask = ({
  authCollectionSlugs,
  collections,
  globals,
}: Args): TaskConfig<{ input: SchedulePublishTaskInput; output: object }> => {
  return {
    slug: 'schedulePublish',
    handler: async ({ input, req }) => {
      const _status = input?.type === 'publish' || !input?.type ? 'published' : 'draft'

      let user: null | User = null

      if (input.user != null) {
        if (typeof input.user !== 'object') {
          // Legacy jobs lack enough information to restore the scheduling user identity safely, so fail closed.
          throw new Error(
            'Scheduled publish job is missing the scheduling user auth collection and cannot run.',
          )
        }

        user = (await req.payload.findByID({
          id: input.user.value,
          collection: input.user.relationTo,
          depth: 0,
          overrideAccess: true,
        })) as User

        user.collection = input.user.relationTo
      }

      const isPublishAllLocales = input.locale === undefined
      // Validate in the locale the document was scheduled from when no specific
      // locale was picked, so content written in another locale still validates.
      const locale = input.locale ?? input.validationLocale
      const isUnpublish = _status === 'draft'

      if (input.doc) {
        const collectionSlug = input.doc.relationTo

        // input.doc.value is always a string (#10481); coerce back to the real ID type.
        const idType =
          req.payload.collections[collectionSlug]?.customIDType ??
          req.payload.db?.defaultIDType ??
          'text'
        const id = idType === 'number' ? Number(input.doc.value) : input.doc.value

        await req.payload.update({
          id,
          collection: collectionSlug,
          data: {
            _status,
          },
          depth: 0,
          locale,
          overrideAccess: user === null,
          publishAllLocales: _status === 'published' && isPublishAllLocales,
          req,
          unpublishAllLocales: isUnpublish,
          user,
        })
      }

      if (input.global) {
        const globalSlug = input.global

        await req.payload.updateGlobal({
          slug: globalSlug,
          data: {
            _status,
          },
          depth: 0,
          locale,
          overrideAccess: user === null,
          publishAllLocales: _status === 'published' && isPublishAllLocales,
          req,
          unpublishAllLocales: isUnpublish,
          user,
        })
      }

      return {
        output: {},
      }
    },
    inputSchema: [
      {
        name: 'type',
        type: 'radio',
        defaultValue: 'publish',
        options: ['publish', 'unpublish'],
      },
      {
        name: 'locale',
        type: 'text',
      },
      ...(collections.length > 0
        ? [
            {
              name: 'doc',
              type: 'relationship',
              relationTo: collections,
            } satisfies Field,
          ]
        : []),
      {
        name: 'global',
        type: 'select',
        options: globals,
      },
      {
        name: 'user',
        type: 'relationship',
        relationTo: authCollectionSlugs,
      },
    ],
  }
}
