import type { Payload, User } from 'payload'

import path from 'path'
import { fileURLToPath } from 'url'
import { assert, expect } from 'vitest'

import { test } from '../__helpers/int/vitest.js'
import { devUser } from '../credentials.js'
import { branchChangesSlug, branchesSlug, mediaSlug } from './shared.js'

let payload: Payload
let editor: User

const filename = fileURLToPath(import.meta.url)

const dirname = path.dirname(filename)

test.suite(
  'Branching: uploads-discard',
  { config: './config.ts', resetBetweenTests: false },
  () => {
    test.beforeAll(async ({ payloadInstance }) => {
      payload = payloadInstance

      const login = await payload.login({ collection: 'users', data: devUser })
      assert(login.user, 'Expected the seeded user to sign in.')
      editor = login.user
    })

    test.describe('Uploads on a branch', () => {
      const cleanup: (number | string)[] = []

      test.beforeAll(async () => {
        const existing = await payload.find({
          user: editor,
          collection: branchesSlug,
          pagination: false,
          where: { name: { equals: 'uploadwork' } },
        })

        if (!existing.docs.length) {
          await payload.create({
            user: editor,
            collection: branchesSlug,
            data: { name: 'uploadwork' },
          })
        }
      })

      test.afterEach(async () => {
        const shadows = await payload.find({
          overrideAccess: true,
          branch: false,
          collection: mediaSlug,
          pagination: false,
          where: { _branch: { not_equals: 'main' } },
        })

        for (const shadow of shadows.docs) {
          await payload.delete({
            user: editor,
            id: shadow.id,
            branch: false,
            collection: mediaSlug,
          })
        }

        for (const id of cleanup) {
          await payload
            .delete({ user: editor, id, branch: false, collection: mediaSlug })
            .catch(() => {})
        }
        cleanup.length = 0

        const changes = await payload.find({
          overrideAccess: true,
          collection: branchChangesSlug,
          pagination: false,
          where: { branch: { equals: 'uploadwork' } },
        })

        for (const change of changes.docs) {
          await payload.delete({
            overrideAccess: true,
            id: change.id,
            collection: branchChangesSlug,
          })
        }
      })

      const createOnMain = async (name: string) => {
        const data = Buffer.from(`bytes for ${name}`)
        const doc = await payload.create({
          user: editor,
          collection: mediaSlug,
          data: { alt: 'on main' },
          file: {
            name,
            data,
            mimetype: 'text/plain',
            size: data.length,
          },
        })
        cleanup.push(doc.id)

        return doc
      }

      test('should remove a replacement file when discarding a branch upload edit', async () => {
        const fs = await import('fs')
        const media = await createOnMain('keep-original-on-discard.txt')
        const mainFilePath = path.resolve(dirname, 'media', media.filename)
        const replacementData = Buffer.from('discarded branch replacement bytes')
        const replaced = await payload.update({
          user: editor,
          id: media.id,
          branch: 'uploadwork',
          collection: mediaSlug,
          data: { alt: 'discarded replacement' },
          file: {
            name: 'discarded-branch-replacement.txt',
            data: replacementData,
            mimetype: 'text/plain',
            size: replacementData.length,
          },
        })
        const replacementFilePath = path.resolve(dirname, 'media', replaced.filename)

        expect(replaced.filename).toContain('uploadwork')

        await payload.branches.discard({ user: editor, branch: 'uploadwork' })

        const onMain = await payload.findByID({ user: editor, id: media.id, collection: mediaSlug })

        expect(fs.existsSync(mainFilePath)).toBe(true)
        expect(fs.existsSync(replacementFilePath)).toBe(false)
        expect(onMain.filename).toBe(media.filename)
      })
    })
  },
)
