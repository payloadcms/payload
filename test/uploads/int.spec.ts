/* eslint vitest/no-standalone-expect: ["error", { "additionalTestBlockFunctions": ["test", "test.options", "test.for", "test.each"] }] -- Tests use the shared fixture wrapper. */
import type { AddressInfo } from 'net'
import type { CollectionSlug, PayloadRequest, UploadInstructions } from 'payload'

import { randomUUID } from 'crypto'
import fs from 'fs'
import { createServer } from 'http'
import os from 'os'
import path from 'path'
import {
  _internal_safeFetchGlobal,
  createPayloadRequestFromWebRequest,
  getFileByPath,
} from 'payload'
import sharp from 'sharp'
import { fileURLToPath } from 'url'
import { promisify } from 'util'
import { expect, vitest } from 'vitest'

import type { Enlarge, Media } from './payload-types.js'

// eslint-disable-next-line payload/no-relative-monorepo-imports
import { checkFileRestrictions } from '../../packages/payload/src/uploads/checkFileRestrictions.js'
// eslint-disable-next-line payload/no-relative-monorepo-imports
import { downloadFileToBuffer } from '../../packages/payload/src/uploads/downloadFileToBuffer.js'
// eslint-disable-next-line payload/no-relative-monorepo-imports
import { tempFileHandler } from '../../packages/payload/src/uploads/fetchAPI-multipart/handlers.js'
import { test } from '../__helpers/int/vitest.js'
import { createStreamableFile } from './createStreamableFile.js'
import {
  adminThumbnailSizeSlug,
  allowListMediaSlug,
  animatedTypeMedia,
  anyImagesSlug,
  clientUploadTempFileSlug,
  enlargeSlug,
  fileAccessMediaSlug,
  focalNoSizesSlug,
  focalOnlySlug,
  mediaSlug,
  mediaWithoutWriteAccessSlug,
  noRestrictFileMimeTypesSlug,
  noRestrictFileTypesSlug,
  pdfOnlySlug,
  prefixMediaSlug,
  reduceSlug,
  relationSlug,
  restrictedMimeTypesSlug,
  restrictFileTypesSlug,
  skipAllowListSafeFetchMediaSlug,
  skipSafeFetchHeaderFilterSlug,
  skipSafeFetchMediaSlug,
  svgOnlySlug,
  unstoredMediaSlug,
  usersSlug,
} from './shared.js'

const filename = fileURLToPath(import.meta.url)
const dirname = path.dirname(filename)
const stat = promisify(fs.stat)

// D1 limits tables to 100 columns, and this config's media collection has more image size columns
const suiteOptions: Parameters<typeof test.suite>[1] = {
  config: './config.ts',
  db: (adapter) => adapter !== 'd1',
  resetBetweenTests: false,
}

test.suite('Collections - Uploads', suiteOptions, () => {
  let token: string

  test.beforeAll(async ({ restClientInstance: restClient }) => {
    const result = await restClient.login({ slug: usersSlug })

    token = result.token
  })

  test('should inspect temp-file SVG without whole-file reads', async () => {
    const fileContent = Buffer.from(
      '<svg xmlns="http://www.w3.org/2000/svg"><text>Reference</text></svg>',
    )
    const tmpFile = path.join(os.tmpdir(), `payload-test-${randomUUID()}`)
    await fs.promises.writeFile(tmpFile, fileContent)
    const readFileSpy = vitest.spyOn(fs.promises, 'readFile')

    try {
      await expect(
        checkFileRestrictions({
          collection: {
            slug: 'media',
            upload: { staticDir: '/tmp' },
          } as any,
          file: {
            name: 'reference.svg',
            data: Buffer.alloc(0),
            mimetype: 'image/svg+xml',
            size: fileContent.length,
            tempFilePath: tmpFile,
          },
          req: {
            payload: {
              logger: { error: () => {}, warn: () => {} },
            },
          } as unknown as PayloadRequest,
        }),
      ).resolves.toEqual({ ext: 'svg', mime: 'image/svg+xml' })

      expect(readFileSpy).not.toHaveBeenCalled()
    } finally {
      readFileSpy.mockRestore()
      await fs.promises.unlink(tmpFile)
    }
  })

  for (const [description, name, mimetype, content, mimeTypes] of [
    [
      'default collection metadata',
      'reference.svg',
      'image/svg+xml',
      '<svg xmlns="http://www.w3.org/2000/svg"><script>reference()</script></svg>',
      [],
    ],
    [
      'XML-declared SVG content',
      'reference.svg',
      'application/xml',
      '<?xml version="1.0"?><svg xmlns="http://www.w3.org/2000/svg" onload="reference()"/>',
      ['image/svg+xml'],
    ],
    [
      'detected XML content with neutral metadata',
      'reference.txt',
      'text/plain',
      '<?xml version="1.0"?><svg xmlns="http://www.w3.org/2000/svg"><script>reference()</script></svg>',
      [],
    ],
    [
      'decoded URL attributes',
      'reference.svg',
      'image/svg+xml',
      '<svg xmlns="http://www.w3.org/2000/svg"><a href="j&#x61;vascript:reference"/></svg>',
      [],
    ],
    [
      'nested SVG data URLs',
      'reference.svg',
      'image/svg+xml',
      '<svg xmlns="http://www.w3.org/2000/svg"><image href="data:image/svg+xml,%3Csvg/%3E"/></svg>',
      [],
    ],
    [
      'UTF-16 XML-declared SVG content',
      'reference.xml',
      'application/xml',
      Buffer.concat([
        Buffer.from([0xff, 0xfe]),
        Buffer.from(
          '<?xml version="1.0" encoding="UTF-16"?><svg xmlns="http://www.w3.org/2000/svg" onload="reference()"/>',
          'utf16le',
        ),
      ]),
      [],
    ],
    [
      'SVG content in an unsupported XML encoding',
      'reference.svg',
      'image/svg+xml',
      '<?xml version="1.0" encoding="ISO-2022-JP"?><svg xmlns="http://www.w3.org/2000/svg"/>',
      ['image/svg+xml'],
    ],
    [
      'SVG uploads without an SVG root in an unsupported XML encoding',
      'reference.svg',
      'image/svg+xml',
      '<?xml version="1.0" encoding="ISO-2022-JP"?><reference xmlns="urn:example"/>',
      [],
    ],
    [
      'XML uploads with an SVG root in their declared encoding',
      'reference.xml',
      'application/xml',
      Buffer.concat([
        Buffer.from('<?xml version="1.0" encoding="ISO-2022-JP"?><s'),
        Buffer.from([0x1b, 0x28, 0x42]),
        Buffer.from('vg xmlns="http://www.w3.org/2000/svg"/>'),
      ]),
      [],
    ],
  ] as const) {
    test(`should apply SVG content rules for ${description}`, async () => {
      const svgContent = Buffer.from(content)

      await expect(
        checkFileRestrictions({
          collection: {
            slug: 'media',
            upload: { mimeTypes: [...mimeTypes], staticDir: '/tmp' },
          } as any,
          file: {
            name,
            data: svgContent,
            mimetype,
            size: svgContent.length,
          },
          req: {
            payload: {
              logger: { error: () => {}, warn: () => {} },
            },
          } as unknown as PayloadRequest,
        }),
      ).rejects.toMatchObject({
        data: {
          errors: [{ message: 'SVG file contains potentially harmful content.', path: 'file' }],
        },
      })
    })
  }

  test('should accept ordinary SVG text content', async () => {
    const svgContent = Buffer.from(
      '<svg xmlns="http://www.w3.org/2000/svg"><text>JavaScript: reference</text></svg>',
    )

    await expect(
      checkFileRestrictions({
        collection: {
          slug: 'media',
          upload: { staticDir: '/tmp' },
        } as any,
        file: {
          name: 'reference.svg',
          data: svgContent,
          mimetype: 'image/svg+xml',
          size: svgContent.length,
        },
        req: {
          payload: {
            logger: { error: () => {}, warn: () => {} },
          },
        } as unknown as PayloadRequest,
      }),
    ).resolves.toEqual({ ext: 'svg', mime: 'image/svg+xml' })
  })

  test('should accept non-SVG XML uploads in other declared encodings', async () => {
    const xmlContent = Buffer.from(
      '<?xml version="1.0" encoding="Shift_JIS"?><feed xmlns="http://www.w3.org/2005/Atom"><title>Reference</title></feed>',
    )

    await expect(
      checkFileRestrictions({
        collection: {
          slug: 'media',
          upload: { staticDir: '/tmp' },
        } as any,
        file: {
          name: 'reference.xml',
          data: xmlContent,
          mimetype: 'application/xml',
          size: xmlContent.length,
        },
        req: {
          payload: {
            logger: { error: () => {}, warn: () => {} },
          },
        } as unknown as PayloadRequest,
      }),
    ).resolves.toEqual({ ext: 'xml', mime: 'application/xml' })
  })

  test('should accept ordinary non-SVG XML content', async () => {
    const xmlContent = Buffer.from(
      '<?xml version="1.0"?><feed xmlns="http://www.w3.org/2005/Atom"><title>Reference</title></feed>',
    )

    await expect(
      checkFileRestrictions({
        collection: {
          slug: 'media',
          upload: { staticDir: '/tmp' },
        } as any,
        file: {
          name: 'reference.txt',
          data: xmlContent,
          mimetype: 'application/atom+xml; charset=utf-8',
          size: xmlContent.length,
        },
        req: {
          payload: {
            logger: { error: () => {}, warn: () => {} },
          },
        } as unknown as PayloadRequest,
      }),
    ).resolves.not.toThrow()
  })

  test('should apply the default media policy to XHTML metadata', async () => {
    const xhtmlContent = Buffer.from(
      '<html xmlns="http://www.w3.org/1999/xhtml"><body><p>Reference</p></body></html>',
    )

    await expect(
      checkFileRestrictions({
        collection: {
          slug: 'media',
          upload: { staticDir: '/tmp' },
        } as any,
        file: {
          name: 'reference.txt',
          data: xhtmlContent,
          mimetype: 'application/xhtml+xml; charset=utf-8',
          size: xhtmlContent.length,
        },
        req: {
          payload: {
            logger: { error: () => {}, warn: () => {} },
          },
        } as unknown as PayloadRequest,
      }),
    ).rejects.toMatchObject({ name: 'ValidationError' })
  })

  test.describe('file access with generated image sizes', () => {
    const createdIDs: (number | string)[] = []
    const staticDir = path.resolve(dirname, `./${fileAccessMediaSlug}`)

    test.afterEach(async ({ payload }) => {
      for (const id of createdIDs) {
        await payload.delete({
          id,
          collection: fileAccessMediaSlug,
          overrideAccess: true,
        })
      }
      createdIDs.length = 0
      fs.rmSync(staticDir, { force: true, recursive: true })
    })

    test('should mark a size as stored when a new file stores it, after an earlier owner built it at request time', async ({
      payload,
    }) => {
      const getImage = async (name: string) => {
        const file = await getFileByPath(path.resolve(dirname, './image.png'))
        file!.name = `${name}-${randomUUID()}.png`
        return file
      }
      const data = { prefix: 'public', visibility: 'public' }
      const doc = await payload.create({
        collection: fileAccessMediaSlug as CollectionSlug,
        data,
        file: await getImage('owner-change'),
        overrideAccess: true,
      })
      createdIDs.push(doc.id)
      await payload.db.updateOne({
        id: doc.id,
        collection: fileAccessMediaSlug,
        data: { variants: { thumbnail: { _stored: false } } },
      })

      await payload.update({
        id: doc.id,
        collection: fileAccessMediaSlug as CollectionSlug,
        data,
        file: await getImage('replacement'),
        overrideAccess: true,
      })

      const saved = await payload.db.findOne<{
        variants?: { thumbnail?: { _stored?: boolean | null } }
      }>({
        collection: fileAccessMediaSlug,
        where: { id: { equals: doc.id } },
      })
      expect(saved?.variants?.thumbnail?._stored).not.toBe(false)
    })

    test('should keep generated file data bound to its upload document', async ({
      payload,
      restClient,
    }) => {
      const restrictedFile = await getFileByPath(path.resolve(dirname, './test-image.png'))

      restrictedFile!.name = `restricted-${randomUUID()}.png`
      const restrictedDoc = await payload.create({
        collection: fileAccessMediaSlug as CollectionSlug,
        data: { prefix: 'restricted', visibility: 'restricted' },
        file: restrictedFile,
        overrideAccess: true,
      })

      createdIDs.push(restrictedDoc.id)

      const readableFile = await getFileByPath(path.resolve(dirname, './image.png'))

      readableFile!.name = `readable-${randomUUID()}.png`
      const readableDoc = await payload.create({
        collection: fileAccessMediaSlug as CollectionSlug,
        data: { prefix: 'public', visibility: 'public' },
        file: readableFile,
        overrideAccess: true,
      })

      createdIDs.push(readableDoc.id)

      const updateResponse = await restClient.PATCH(`/${fileAccessMediaSlug}/${readableDoc.id}`, {
        body: JSON.stringify({
          filename: restrictedDoc.filename,
          prefix: 'restricted',
          url: restrictedDoc.url,
          variants: {
            thumbnail: {
              ...readableDoc.variants.thumbnail,
              filename: restrictedDoc.variants.thumbnail.filename,
            },
          },
          visibility: 'public',
        }),
      })

      expect(updateResponse.status).toBe(200)

      const updatedDoc = await payload.findByID({
        id: readableDoc.id,
        collection: fileAccessMediaSlug,
        overrideAccess: true,
      })

      expect(updatedDoc.filename).toBe(readableDoc.filename)
      expect(updatedDoc.prefix).toBe('public')
      expect(updatedDoc.variants.thumbnail.filename).toBe(readableDoc.variants.thumbnail.filename)
      expect(updatedDoc.url).toBe(readableDoc.url)

      const fileResponse = await restClient.GET(
        `/${fileAccessMediaSlug}/file/${restrictedDoc.filename}`,
      )

      expect(fileResponse.status).toBe(403)
    })

    test('should reject invalid submitted filenames', async ({ payload, restClient }) => {
      const file = await getFileByPath(path.resolve(dirname, './image.png'))
      file!.name = `valid-${randomUUID()}.png`

      const doc = await payload.create({
        collection: fileAccessMediaSlug as CollectionSlug,
        data: { prefix: 'public', visibility: 'public' },
        file,
        overrideAccess: true,
      })
      createdIDs.push(doc.id)

      const filenameResponse = await restClient.PATCH(`/${fileAccessMediaSlug}/${doc.id}`, {
        body: JSON.stringify({ filename: '../invalid.png' }),
      })
      expect(filenameResponse.status).toBe(400)

      const sizeFilenameResponse = await restClient.PATCH(`/${fileAccessMediaSlug}/${doc.id}`, {
        body: JSON.stringify({
          variants: { thumbnail: { filename: '..\\invalid-thumbnail.png' } },
        }),
      })
      expect(sizeFilenameResponse.status).toBe(400)
    })

    test('should use stored file data when editing an image', async ({ payload, restClient }) => {
      const file = await getFileByPath(path.resolve(dirname, './image.png'))
      file!.name = `editable-${randomUUID()}.png`

      const doc = await payload.create({
        collection: fileAccessMediaSlug as CollectionSlug,
        data: { prefix: 'public', visibility: 'public' },
        file,
        overrideAccess: true,
      })
      createdIDs.push(doc.id)

      const updateResponse = await restClient.PATCH(`/${fileAccessMediaSlug}/${doc.id}`, {
        body: JSON.stringify({ focalX: 75, focalY: 25 }),
      })
      expect(updateResponse.status).toBe(200)

      const updatedDoc = await payload.findByID({
        id: doc.id,
        collection: fileAccessMediaSlug,
        overrideAccess: true,
      })

      expect(updatedDoc.filename).toBe(doc.filename)
      expect(updatedDoc.focalX).toBe(75)
      expect(updatedDoc.focalY).toBe(25)
      expect(updatedDoc.prefix).toBe('public')
      expect(updatedDoc.variants.thumbnail.filename).toBe(doc.variants.thumbnail.filename)
      expect(updatedDoc.url).toBe(doc.url)
    })

    test('should preserve each document file data during a bulk metadata update', async ({
      payload,
      restClient,
    }) => {
      const docs = await Promise.all(
        ['first', 'second'].map(async (name) => {
          const file = await getFileByPath(path.resolve(dirname, './image.png'))
          file!.name = `${name}-${randomUUID()}.png`

          const doc = await payload.create({
            collection: fileAccessMediaSlug as CollectionSlug,
            data: { prefix: name, visibility: 'public' },
            file,
            overrideAccess: true,
          })
          createdIDs.push(doc.id)
          return doc
        }),
      )

      const updateResponse = await restClient.PATCH(`/${fileAccessMediaSlug}`, {
        body: JSON.stringify({
          filename: 'submitted.png',
          prefix: 'submitted',
          url: '/api/file-access-media/file/submitted.png',
          variants: { thumbnail: { filename: 'submitted-thumbnail.png' } },
        }),
        query: { where: { id: { in: docs.map(({ id }) => id) } } },
      })
      expect(updateResponse.status).toBe(200)

      for (const doc of docs) {
        const updatedDoc = await payload.findByID({
          id: doc.id,
          collection: fileAccessMediaSlug,
          overrideAccess: true,
        })

        expect(updatedDoc.filename).toBe(doc.filename)
        expect(updatedDoc.prefix).toBe(doc.prefix)
        expect(updatedDoc.requestMetadata).toContain('PATCH:application/json:')
        expect(updatedDoc.variants.thumbnail.filename).toBe(doc.variants.thumbnail.filename)
        expect(updatedDoc.url).toBe(doc.url)
      }
    })

    test('should replace and crop files independently during a bulk update', async ({
      payload,
      restClient,
    }) => {
      const docs = await Promise.all(
        ['first', 'second'].map(async (name) => {
          const file = await getFileByPath(path.resolve(dirname, './image.png'))
          file!.name = `${name}-${randomUUID()}.png`

          const doc = await payload.create({
            collection: fileAccessMediaSlug as CollectionSlug,
            data: { prefix: name, visibility: 'public' },
            file,
            overrideAccess: true,
          })
          createdIDs.push(doc.id)
          return doc
        }),
      )
      const replacementPath = path.resolve(dirname, './test-image.png')
      const metadata = await sharp(replacementPath).metadata()
      const height = Math.floor(metadata.height / 2)
      const width = Math.floor(metadata.width / 2)
      const { file, handle } = await createStreamableFile(replacementPath)
      const formData = new FormData()
      formData.append('_payload', JSON.stringify({ prefix: 'replacement' }))
      formData.append('file', file)

      const uploadConfig = payload.config.upload
      const originalUseTempFiles = uploadConfig.useTempFiles
      uploadConfig.useTempFiles = true

      try {
        const response = await restClient.PATCH(`/${fileAccessMediaSlug}`, {
          body: formData,
          file,
          query: {
            uploadEdits: {
              crop: { height: 50, unit: '%', width: 50, x: 0, y: 0 },
              heightInPixels: height,
              widthInPixels: width,
            },
            where: { id: { in: docs.map(({ id }) => id) } },
          },
        })
        expect(response.status).toBe(200)

        const updatedDocs = await Promise.all(
          docs.map(({ id }) =>
            payload.findByID({
              id,
              collection: fileAccessMediaSlug,
              overrideAccess: true,
            }),
          ),
        )
        expect(new Set(updatedDocs.map(({ filename }) => filename)).size).toBe(2)
        expect(updatedDocs.every(({ prefix }) => prefix === 'replacement')).toBe(true)

        const outputBuffers = await Promise.all(
          updatedDocs.map(({ filename }) => fs.promises.readFile(path.join(staticDir, filename))),
        )
        for (const output of outputBuffers) {
          await expect(sharp(output).metadata()).resolves.toMatchObject({
            height,
            width,
          })
        }
        expect(outputBuffers[0]).toEqual(outputBuffers[1])
      } finally {
        uploadConfig.useTempFiles = originalUseTempFiles
        await handle.close()
      }
    })

    test('should replace a file while retaining its stored prefix', async ({
      payload,
      restClient,
    }) => {
      const file = await getFileByPath(path.resolve(dirname, './image.png'))
      file!.name = `replace-${randomUUID()}.png`

      const doc = await payload.create({
        collection: fileAccessMediaSlug as CollectionSlug,
        data: { prefix: 'public', visibility: 'public' },
        file,
        overrideAccess: true,
      })
      createdIDs.push(doc.id)

      const { file: replacement, handle } = await createStreamableFile(
        path.resolve(dirname, './test-image.png'),
      )
      const formData = new FormData()
      formData.append('file', replacement)

      const updateResponse = await restClient.PATCH(`/${fileAccessMediaSlug}/${doc.id}`, {
        body: formData,
        file: replacement,
      })
      await handle.close()
      expect(updateResponse.status).toBe(200)

      const updatedDoc = await payload.findByID({
        id: doc.id,
        collection: fileAccessMediaSlug,
        overrideAccess: true,
      })

      expect(updatedDoc.filename).not.toBe(doc.filename)
      expect(updatedDoc.prefix).toBe('public')
      expect(updatedDoc.variants.thumbnail.filename).toBeTruthy()
    })

    test('should replace a file using its submitted prefix', async ({ payload, restClient }) => {
      const file = await getFileByPath(path.resolve(dirname, './image.png'))
      file!.name = `replace-prefix-${randomUUID()}.png`

      const doc = await payload.create({
        collection: fileAccessMediaSlug as CollectionSlug,
        data: { prefix: 'current', visibility: 'public' },
        file,
        overrideAccess: true,
      })
      createdIDs.push(doc.id)

      const { file: replacement, handle } = await createStreamableFile(
        path.resolve(dirname, './test-image.png'),
      )
      const formData = new FormData()
      formData.append('_payload', JSON.stringify({ prefix: 'replacement' }))
      formData.append('file', replacement)

      const updateResponse = await restClient.PATCH(`/${fileAccessMediaSlug}/${doc.id}`, {
        body: formData,
        file: replacement,
      })
      await handle.close()
      expect(updateResponse.status).toBe(200)

      const updatedDoc = await payload.findByID({
        id: doc.id,
        collection: fileAccessMediaSlug,
        overrideAccess: true,
      })

      expect(updatedDoc.filename).not.toBe(doc.filename)
      expect(updatedDoc.prefix).toBe('replacement')
      expect(updatedDoc.variants.thumbnail.filename).toBeTruthy()
    })

    test('should restore the file referenced by the selected version manifest', async ({
      payload,
      restClient,
    }) => {
      const currentFile = await getFileByPath(path.resolve(dirname, './image.png'))
      currentFile!.name = `current-${randomUUID()}.png`
      let currentDoc = await payload.create({
        collection: fileAccessMediaSlug as CollectionSlug,
        data: { prefix: 'current', visibility: 'public' },
        file: currentFile,
        overrideAccess: true,
      })
      createdIDs.push(currentDoc.id)

      const storedURLs = { en: currentDoc.url, es: '/localized-current.png' }
      const storedThumbnailURL = '/stored-thumbnail.png'
      await payload.db.updateOne({
        id: currentDoc.id,
        collection: fileAccessMediaSlug,
        data: { ...currentDoc, thumbnailURL: storedThumbnailURL, url: storedURLs },
      })
      currentDoc = await payload.findByID({
        id: currentDoc.id,
        collection: fileAccessMediaSlug,
        overrideAccess: true,
      })

      const otherFile = await getFileByPath(path.resolve(dirname, './test-image.png'))
      otherFile!.name = `other-${randomUUID()}.png`
      const otherDoc = await payload.create({
        collection: fileAccessMediaSlug as CollectionSlug,
        data: { prefix: 'other', visibility: 'restricted' },
        file: otherFile,
        overrideAccess: true,
      })
      createdIDs.push(otherDoc.id)

      const { docs: versions } = await payload.findVersions({
        collection: fileAccessMediaSlug,
        overrideAccess: true,
        where: { parent: { equals: currentDoc.id } },
      })
      const version = versions[0]!

      await payload.db.updateVersion({
        id: version.id,
        collection: fileAccessMediaSlug,
        versionData: {
          ...version.version,
          filename: otherDoc.filename,
          filesize: 1,
          focalX: 1,
          focalY: 1,
          height: 1,
          mimeType: 'image/jpeg',
          prefix: otherDoc.prefix,
          thumbnailURL: '/version-thumbnail.jpg',
          url: { en: otherDoc.url, es: '/otro.png', fr: '/autre.png' },
          variants: otherDoc.variants,
          width: 1,
        },
      })

      const restoreResponse = await restClient.POST(
        `/${fileAccessMediaSlug}/versions/${version.id}`,
      )
      expect(restoreResponse.status).toBe(200)

      const restoredDoc = await payload.findByID({
        id: currentDoc.id,
        collection: fileAccessMediaSlug,
        overrideAccess: true,
      })
      expect(restoredDoc.filename).toBe(currentDoc.filename)
      expect(restoredDoc.filesize).toBe(currentDoc.filesize)
      expect(restoredDoc.focalX).toBe(currentDoc.focalX)
      expect(restoredDoc.focalY).toBe(currentDoc.focalY)
      expect(restoredDoc.height).toBe(currentDoc.height)
      expect(restoredDoc.mimeType).toBe(currentDoc.mimeType)
      expect(restoredDoc.prefix).toBe(currentDoc.prefix)
      expect(restoredDoc.variants).toEqual(currentDoc.variants)
      expect(restoredDoc.thumbnailURL).toBe(currentDoc.thumbnailURL)
      expect(restoredDoc.url).toBe(currentDoc.url)
      expect(restoredDoc.width).toBe(currentDoc.width)
    })
  })

  test.describe('REST API', () => {
    test.describe('create', () => {
      test('creates from upload instructions', async ({ payload, restClient }) => {
        const file = fs.readFileSync(path.join(dirname, './image.png'))
        const instructionsResponse = await restClient.POST('/upload-instructions', {
          body: JSON.stringify({
            collectionSlug: mediaSlug,
            filename: 'staged-image.png',
            filesize: file.length,
            mimeType: 'image/png',
          }),
        })
        const instructions = await instructionsResponse.json<UploadInstructions>()

        expect(instructionsResponse.status).toBe(200)
        expect(instructions.type).toBe('http')
        expect(instructions.file).toMatchObject({
          filename: 'staged-image.png',
          mimeType: 'image/png',
          size: file.length,
          uploadReference: { uploadId: expect.any(String) },
        })

        if (instructions.type !== 'http') {
          throw new Error('Expected HTTP upload instructions')
        }

        const uploadPath = new URL(instructions.request.url, restClient.serverURL).pathname.replace(
          payload.config.routes.api,
          '',
        ) as `/${string}`
        const uploadResponse = await restClient.PUT(uploadPath, {
          body: file,
          headers: instructions.request.headers,
        })

        expect(uploadResponse.status).toBe(204)

        const formData = new FormData()
        formData.append('_payload', JSON.stringify({ alt: 'Staged image' }))
        formData.append('file', JSON.stringify(instructions.file))

        const createResponse = await restClient.POST(`/${mediaSlug}`, { body: formData })
        const { doc } = await createResponse.json()

        expect(createResponse.status).toBe(201)
        expect(doc.alt).toBe('Staged image')
        expect(doc.filename).toBe('staged-image.png')
        expect(doc.width).toBeDefined()
        expect(doc.variants.tablet.filename).toBeDefined()

        await payload.delete({ id: doc.id, collection: mediaSlug, overrideAccess: true })
      })

      /**
       * The request declares one more byte than it uploads. Payload rejects the partial file so it
       * cannot be used when creating a document later.
       */
      test('rejects staged uploads smaller than the declared size', async ({
        payload,
        restClient,
      }) => {
        const file = fs.readFileSync(path.join(dirname, './image.png'))
        const instructions = await restClient
          .POST('/upload-instructions', {
            body: JSON.stringify({
              collectionSlug: mediaSlug,
              filename: 'incomplete.png',
              filesize: file.length + 1,
              mimeType: 'image/png',
            }),
          })
          .then((response) => response.json<UploadInstructions>())

        if (instructions.type !== 'http') {
          throw new Error('Expected HTTP upload instructions')
        }

        const uploadPath = new URL(instructions.request.url, restClient.serverURL).pathname.replace(
          payload.config.routes.api,
          '',
        ) as `/${string}`
        const response = await restClient.PUT(uploadPath, {
          body: file,
          headers: { 'Content-Type': 'image/png' },
        })

        expect(response.status).toBe(400)
      })

      test('rejects restricted file metadata before creating staged instructions', async ({
        restClient,
      }) => {
        const response = await restClient.POST('/upload-instructions', {
          body: JSON.stringify({
            collectionSlug: mediaSlug,
            filename: 'malware.exe',
            filesize: 2,
            mimeType: 'application/octet-stream',
          }),
        })

        expect(response.status).toBe(400)
      })

      test('rejects staged file bytes that do not match the collection MIME types', async ({
        payload,
        restClient,
      }) => {
        const executable = Buffer.alloc(64)
        executable.write('MZ')

        const instructions = await restClient
          .POST('/upload-instructions', {
            body: JSON.stringify({
              collectionSlug: pdfOnlySlug,
              filename: 'disguised.pdf',
              filesize: executable.length,
              mimeType: 'application/pdf',
            }),
          })
          .then((response) => response.json<UploadInstructions>())

        if (instructions.type !== 'http') {
          throw new Error('Expected HTTP upload instructions')
        }

        const uploadPath = new URL(instructions.request.url, restClient.serverURL).pathname.replace(
          payload.config.routes.api,
          '',
        ) as `/${string}`
        const response = await restClient.PUT(uploadPath, {
          body: executable,
          headers: instructions.request.headers,
        })

        expect(response.status).toBe(400)
      })

      test('requires authentication before staging an upload', async ({ restClient }) => {
        const response = await restClient.POST('/upload-instructions', {
          auth: false,
          body: JSON.stringify({
            collectionSlug: mediaSlug,
            filename: 'unauthorized.png',
            filesize: 1,
            mimeType: 'image/png',
          }),
        })

        expect(response.status).toBe(403)
      })

      test('requires create or update permission before staging an upload', async ({
        restClient,
      }) => {
        const response = await restClient.POST('/upload-instructions', {
          body: JSON.stringify({
            collectionSlug: mediaWithoutWriteAccessSlug,
            filename: 'forbidden.png',
            filesize: 1,
            mimeType: 'image/png',
          }),
        })

        expect(response.status).toBe(403)
      })

      test('should reject unauthenticated staged upload instructions with overrideAccess in the body', async ({
        restClient,
      }) => {
        const response = await restClient.POST('/upload-instructions', {
          auth: false,
          body: JSON.stringify({
            collectionSlug: mediaSlug,
            filename: 'unauthorized.png',
            filesize: 1,
            mimeType: 'image/png',
            overrideAccess: true,
          }),
        })

        expect(response.status).toBe(403)
      })

      test('rejects a file payload missing an upload reference with a 400', async ({
        restClient,
      }) => {
        const formData = new FormData()
        formData.append('_payload', JSON.stringify({ alt: 'Missing reference' }))
        formData.append('file', JSON.stringify({ filename: 'no-reference.png' }))

        const response = await restClient.POST(`/${mediaSlug}`, { body: formData })

        expect(response.status).toBe(400)
      })

      test('creates from form data given a png', async ({ restClient }) => {
        const formData = new FormData()
        const filePath = path.join(dirname, './image.png')
        const { file, handle } = await createStreamableFile(filePath)
        formData.append('file', file)

        const response = await restClient.POST(`/${mediaSlug}`, {
          body: formData,
          file,
        })
        const { doc } = await response.json()

        await handle.close()

        expect(response.status).toBe(201)

        const { variants } = doc
        const expectedPath = path.join(dirname, './media')

        // Check for files
        expect(await fileExists(path.join(expectedPath, doc.filename))).toBe(true)
        expect(
          await fileExists(path.join(expectedPath, variants.maintainedAspectRatio.filename)),
        ).toBe(true)
        expect(await fileExists(path.join(expectedPath, variants.tablet.filename))).toBe(true)
        expect(await fileExists(path.join(expectedPath, variants.mobile.filename))).toBe(true)
        expect(await fileExists(path.join(expectedPath, variants.icon.filename))).toBe(true)

        // Check api response
        expect(doc.mimeType).toEqual('image/png')
        expect(doc.focalX).toEqual(50)
        expect(doc.focalY).toEqual(50)
        expect(variants.maintainedAspectRatio.url).toContain('/api/media/file/image')
        expect(variants.maintainedAspectRatio.url).toContain('.png')
        expect(variants.maintainedAspectRatio.width).toEqual(1024)
        expect(variants.maintainedAspectRatio.height).toEqual(1024)
        expect(variants).toHaveProperty('tablet')
        expect(variants).toHaveProperty('mobile')
        expect(variants).toHaveProperty('icon')
      })

      test('creates from a remote source without reusing submitted file identity', async ({
        payload,
        restClient,
      }) => {
        const originalFile = await getFileByPath(path.resolve(dirname, './image.png'))
        originalFile!.name = `remote-source-${randomUUID()}.png`
        const originalBytes = Buffer.from(originalFile!.data)
        const createdIDs: (number | string)[] = []
        const originalDoc = await payload.create({
          collection: skipSafeFetchMediaSlug as CollectionSlug,
          data: {},
          file: originalFile,
          overrideAccess: true,
        })
        createdIDs.push(originalDoc.id)

        const remoteBytes = await fs.promises.readFile(path.resolve(dirname, './test-image.png'))
        const sourceServer = createServer((_req, res) => {
          res.writeHead(200, {
            'Content-Length': remoteBytes.length,
            'Content-Type': 'image/png',
          })
          res.end(remoteBytes)
        })
        await new Promise((resolve) => sourceServer.listen(0, '127.0.0.1', resolve))
        const sourceURL = `http://127.0.0.1:${(sourceServer.address() as AddressInfo).port}/image.png`

        try {
          const response = await restClient.POST(`/${skipSafeFetchMediaSlug}`, {
            body: JSON.stringify({
              filename: originalDoc.filename,
              url: sourceURL,
            }),
          })
          expect(response.status).toBe(201)

          const { doc } = await response.json<{
            doc: { filename: string; id: number | string; url: string }
          }>()
          createdIDs.push(doc.id)

          expect(doc.filename).not.toBe(originalDoc.filename)
          expect(doc.url).not.toBe(sourceURL)
          const stored = await payload.db.findOne({
            collection: skipSafeFetchMediaSlug,
            where: { id: { equals: doc.id } },
          })

          expect(stored?.original?.filename).toBe(doc.filename)
          expect(stored?.filename).toBe(stored?.original?.filename)
          await expect(
            fs.promises.readFile(path.resolve(dirname, './media', doc.filename)),
          ).resolves.toEqual(remoteBytes)
          await expect(
            fs.promises.readFile(path.resolve(dirname, './media', originalDoc.filename)),
          ).resolves.toEqual(originalBytes)
        } finally {
          await Promise.all(
            createdIDs.map((id) =>
              payload.delete({
                id,
                collection: skipSafeFetchMediaSlug,
                overrideAccess: true,
              }),
            ),
          )
          await new Promise((resolve) => sourceServer.close(resolve))
        }
      })

      test.describe('pasteURL restrictions on remote sources', () => {
        let sourceRequestCount: number
        let sourceServer: ReturnType<typeof createServer>
        let sourcePort: number

        test.beforeEach(async () => {
          const remoteBytes = await fs.promises.readFile(path.resolve(dirname, './test-image.png'))

          sourceRequestCount = 0
          sourceServer = createServer((_req, res) => {
            sourceRequestCount++
            res.writeHead(200, {
              'Content-Length': remoteBytes.length,
              'Content-Type': 'image/png',
            })
            res.end(remoteBytes)
          })
          await new Promise((resolve) => sourceServer.listen(0, '127.0.0.1', resolve))
          sourcePort = (sourceServer.address() as AddressInfo).port
        })

        test.afterEach(async () => {
          sourceServer.closeAllConnections()
          await new Promise((resolve) => sourceServer.close(resolve))
        })

        test('should reject a remote source when pasteURL is false', async ({ restClient }) => {
          const response = await restClient.POST(`/${mediaSlug}`, {
            body: JSON.stringify({
              filename: 'image.png',
              url: `http://127.0.0.1:${sourcePort}/image.png`,
            }),
          })

          const { errors } = await response.json<{ errors: { message: string }[] }>()

          expect(response.status).toBe(400)
          expect(errors[0]?.message).toContain('Uploading files from URLs is disabled')
          expect(sourceRequestCount).toBe(0)
        })

        test('should reject a remote source that is not in the pasteURL allowList', async ({
          restClient,
        }) => {
          const response = await restClient.POST(`/${allowListMediaSlug}`, {
            body: JSON.stringify({
              filename: 'image.png',
              url: `https://127.0.0.1:${sourcePort}/image.png`,
            }),
          })

          const { errors } = await response.json<{ errors: { message: string }[] }>()

          expect(response.status).toBe(400)
          expect(errors[0]?.message).toContain('The provided file URL is not allowed.')
          expect(sourceRequestCount).toBe(0)
        })

        test('should fetch a remote source that is in the pasteURL allowList', async ({
          payload,
          restClient,
        }) => {
          const response = await restClient.POST(`/${allowListMediaSlug}`, {
            body: JSON.stringify({
              filename: 'image.png',
              url: `http://127.0.0.1:${sourcePort}/image.png`,
            }),
          })

          expect(response.status).toBe(201)

          const { doc } = await response.json<{ doc: { id: number | string } }>()

          await payload.delete({ id: doc.id, collection: allowListMediaSlug, overrideAccess: true })

          expect(sourceRequestCount).toBe(1)
        })
      })

      test('should URL encode filenames with spaces in both main url and size urls', async ({
        payload,
      }) => {
        const filePath = path.resolve(dirname, './image.png')
        const file = await getFileByPath(filePath)
        file!.name = 'my test image.png'

        const mediaDoc = await payload.create({
          collection: mediaSlug,
          data: {},
          file,
          overrideAccess: true,
        })

        expect(mediaDoc.url).toBeDefined()
        expect(mediaDoc.url).toContain('%20')
        expect(mediaDoc.url).not.toContain(' ')

        // Check that size URLs are also properly encoded
        expect(mediaDoc.variants?.tablet?.url).toBeDefined()
        expect(mediaDoc.variants?.tablet?.url).toContain('%20')
        expect(mediaDoc.variants?.tablet?.url).not.toContain(' ')

        expect(mediaDoc.variants?.icon?.url).toBeDefined()
        expect(mediaDoc.variants?.icon?.url).toContain('%20')
        expect(mediaDoc.variants?.icon?.url).not.toContain(' ')

        await payload.delete({ id: mediaDoc.id, collection: mediaSlug, overrideAccess: true })
      })

      test('creates from form data given an svg', async ({ restClient }) => {
        const filePath = path.join(dirname, './image.svg')
        const formData = new FormData()
        const { file, handle } = await createStreamableFile(filePath)
        formData.append('file', file)

        const response = await restClient.POST(`/${mediaSlug}`, {
          body: formData,
          file,
        })

        const { doc } = await response.json()

        await handle.close()

        expect(response.status).toBe(201)

        // Check for files
        expect(await fileExists(path.join(dirname, './media', doc.filename))).toBe(true)

        // Check api response
        expect(doc.mimeType).toEqual('image/svg+xml')
        expect(doc.variants.maintainedAspectRatio.url).toBeFalsy()
        expect(doc.width).toBeDefined()
        expect(doc.height).toBeDefined()
      })

      test('should upload svg in an image mimetype restricted collection', async ({
        restClient,
      }) => {
        const filePath = path.join(dirname, './image.svg')
        const formData = new FormData()
        const { file, handle } = await createStreamableFile(filePath)
        formData.append('file', file)

        const response = await restClient.POST(`/any-images`, {
          body: formData,
          file,
        })

        const { doc } = await response.json()
        await handle.close()

        expect(response.status).toBe(201)
        expect(doc.mimeType).toEqual('image/svg+xml')
      })

      test('should have valid image url', async ({ restClient }) => {
        const formData = new FormData()
        const filePath = path.join(dirname, './image.svg')
        const { file, handle } = await createStreamableFile(filePath)
        formData.append('file', file)

        const response = await restClient.POST(`/${mediaSlug}`, {
          body: formData,
          file,
        })
        const { doc } = await response.json()

        await handle.close()

        expect(response.status).toBe(201)
        const expectedPath = path.join(dirname, './media')
        expect(await fileExists(path.join(expectedPath, doc.filename))).toBe(true)

        expect(doc.url).not.toContain('undefined')
      })

      test('creates images that do not require all sizes', async ({ restClient }) => {
        const formData = new FormData()
        const filePath = path.join(dirname, './small.png')
        const { file, handle } = await createStreamableFile(filePath)
        formData.append('file', file)

        const response = await restClient.POST(`/${mediaSlug}`, {
          body: formData,
          file,
        })
        const { doc } = await response.json()

        await handle.close()

        expect(response.status).toBe(201)

        const expectedPath = path.join(dirname, './media')

        // Check for files
        expect(await fileExists(path.join(expectedPath, doc.filename))).toBe(true)
        expect(await fileExists(path.join(expectedPath, 'small-640x480.png'))).toBe(false)
        expect(await fileExists(path.join(expectedPath, doc.variants.icon.filename))).toBe(true)

        // Check api response
        expect(doc.variants.tablet.filename).toBeNull()
        expect(doc.variants.icon.filename).toBeDefined()
      })

      test('should not set url on image sizes that cannot be generated', async ({
        payload,
        restClient,
      }) => {
        // Create image too small for size generation
        const formData = new FormData()
        const filePath = path.join(dirname, './small.png')
        const { file, handle } = await createStreamableFile(filePath)
        formData.append('file', file)

        const response = await restClient.POST(`/${mediaSlug}`, {
          body: formData,
          file,
        })
        const { doc } = await response.json()

        await handle.close()

        expect(response.status).toBe(201)

        // Check ungenerated sizes are empty, including the URL
        expect(doc.variants.tablet.filename).toBeNull()
        expect(doc.variants.tablet.width).toBeNull()
        expect(doc.variants.tablet.height).toBeNull()
        expect(doc.variants.tablet.mimeType).toBeNull()
        expect(doc.variants.tablet.filesize).toBeNull()
        expect(doc.variants.tablet.url).toBeNull()

        // Also verify the database
        const dbDoc = await payload.db.findOne({
          collection: mediaSlug,
          where: { id: { equals: doc.id } },
        })

        expect(dbDoc.variants.tablet.url).toBeNull()
      })

      test('creates images from a different format', async ({ restClient }) => {
        const formData = new FormData()
        const filePath = path.join(dirname, './image.jpg')
        const { file, handle } = await createStreamableFile(filePath)
        formData.append('file', file)

        const response = await restClient.POST(`/${mediaSlug}`, {
          body: formData,
          file,
        })
        const { doc } = await response.json()

        await handle.close()

        expect(response.status).toBe(201)

        const expectedPath = path.join(dirname, './media')

        // Check for files
        expect(await fileExists(path.join(expectedPath, doc.filename))).toBe(true)
        expect(await fileExists(path.join(expectedPath, doc.variants.tablet.filename))).toBe(true)

        // Check api response
        expect(doc.filename).toContain('.png')
        expect(doc.mimeType).toEqual('image/png')
        expect(doc.variants.maintainedAspectRatio.filename).toContain('.png')
        expect(doc.variants.maintainedAspectRatio.mimeType).toContain('image/png')
        expect(doc.variants.differentFormatFromMainImage.filename).toContain('.jpg')
        expect(doc.variants.differentFormatFromMainImage.mimeType).toContain('image/jpeg')
      })

      test('creates media without storing a file', async ({ restClient }) => {
        const formData = new FormData()
        const filePath = path.join(dirname, './unstored.png')
        const { file, handle } = await createStreamableFile(filePath)
        formData.append('file', file)

        // unstored media
        const response = await restClient.POST(`/${unstoredMediaSlug}`, {
          body: formData,
          file,
        })
        const { doc } = await response.json()

        await handle.close()

        expect(response.status).toBe(201)

        // Check for files
        expect(await fileExists(path.join(dirname, './media', doc.filename))).toBe(false)

        // Check api response
        expect(doc.filename).toBeDefined()
      })

      test('should not allow creation of corrupted PDF', async ({ restClient }) => {
        const formData = new FormData()
        const filePath = path.join(dirname, './fake-pdf.pdf')
        const { file, handle } = await createStreamableFile(filePath, 'application/pdf')
        formData.append('file', file)

        const response = await restClient.POST(`/${pdfOnlySlug}`, {
          body: formData,
        })
        await handle.close()

        expect(response.status).toBe(400)
      })

      test('should not allow html file to be uploaded to PDF only collection', async ({
        restClient,
      }) => {
        const formData = new FormData()
        const filePath = path.join(dirname, './test.html')
        const { file, handle } = await createStreamableFile(filePath, 'application/pdf')
        formData.append('file', file)
        formData.append('contentType', 'application/pdf')

        const response = await restClient.POST(`/${pdfOnlySlug}`, {
          body: formData,
        })
        await handle.close()

        expect(response.status).toBe(400)
      })

      test('should not allow invalid mimeType to be created', async ({ restClient }) => {
        const formData = new FormData()
        const filePath = path.join(dirname, './image.jpg')
        const { file, handle } = await createStreamableFile(filePath, 'image/png')
        formData.append('file', file)
        formData.append('mime', 'image/png')
        formData.append('contentType', 'image/png')

        const response = await restClient.POST(`/${restrictedMimeTypesSlug}`, {
          body: formData,
        })
        await handle.close()

        expect(response.status).toBe(400)
      })

      test('should not allow corrupted SVG to be created', async ({ restClient }) => {
        const formData = new FormData()
        const filePath = path.join(dirname, './corrupt.svg')
        const { file, handle } = await createStreamableFile(filePath)
        formData.append('file', file)

        const response = await restClient.POST(`/${svgOnlySlug}`, {
          body: formData,
        })
        await handle.close()

        expect(response.status).toBe(400)
      })
    })
    test.describe('update', () => {
      test('should reject filenames with parent directory segments', async ({
        payload,
        restClient,
      }) => {
        const mediaDoc = await payload.create({
          collection: mediaSlug,
          data: {},
          file: await getFileByPath(path.resolve(dirname, './image.png')),
          overrideAccess: true,
        })

        const response = await restClient.PATCH(`/${mediaSlug}/${mediaDoc.id}`, {
          body: JSON.stringify({
            filename: `archive/../${mediaDoc.filename}`,
            variants: {
              icon: {
                filename: `archive/../${mediaDoc.variants.icon.filename}`,
              },
            },
          }),
        })

        expect(response.status).toBe(400)

        const unchangedDoc = await payload.findByID({
          id: mediaDoc.id,
          collection: mediaSlug,
          overrideAccess: true,
        })

        expect(unchangedDoc.filename).toBe(mediaDoc.filename)
        expect(unchangedDoc.variants.icon.filename).toBe(mediaDoc.variants.icon.filename)

        await payload.delete({ id: mediaDoc.id, collection: mediaSlug, overrideAccess: true })
      })

      test('should clean up unreferenced old files after replacement - by ID', async ({
        payload,
        restClient,
      }) => {
        const filePath = path.resolve(dirname, './image.png')
        const file = await getFileByPath(filePath)
        file.name = 'renamed.png'

        const mediaDoc = await payload.create({
          collection: mediaSlug,
          data: {},
          file,
          overrideAccess: true,
        })

        const formData = new FormData()
        const filePath2 = path.resolve(dirname, './small.png')
        const { file: file2, handle } = await createStreamableFile(filePath2)
        formData.append('file', file2)

        const response = await restClient.PATCH(`/${mediaSlug}/${mediaDoc.id}`, {
          body: formData,
          file: file2,
        })

        await handle.close()

        expect(response.status).toBe(200)

        const expectedPath = path.join(dirname, './media')

        expect(await fileExists(path.join(expectedPath, mediaDoc.filename))).toBe(false)
        expect(await fileExists(path.join(expectedPath, mediaDoc.variants.icon.filename))).toBe(
          false,
        )
      })

      test('should clean up unreferenced old files after replacement - where query', async ({
        payload,
        restClient,
      }) => {
        const filePath = path.resolve(dirname, './image.png')
        const file = await getFileByPath(filePath)
        file.name = 'renamed.png'

        const mediaDoc = await payload.create({
          collection: mediaSlug,
          data: {},
          file,
          overrideAccess: true,
        })

        const formData = new FormData()
        const filePath2 = path.resolve(dirname, './small.png')
        const { file: file2, handle } = await createStreamableFile(filePath2)
        formData.append('file', file2)

        const response = await restClient.PATCH(`/${mediaSlug}`, {
          body: formData,
          file: file2,
          query: {
            where: {
              id: {
                equals: mediaDoc.id,
              },
            },
          },
        })

        await handle.close()

        expect(response.status).toBe(200)

        const expectedPath = path.join(dirname, './media')

        expect(await fileExists(path.join(expectedPath, mediaDoc.filename))).toBe(false)
        expect(await fileExists(path.join(expectedPath, mediaDoc.variants.icon.filename))).toBe(
          false,
        )
      })
    })
    test.describe('delete', () => {
      test('should preserve files outside the upload directory during document deletion', async ({
        payload,
      }) => {
        const mediaDoc = await payload.create({
          collection: mediaSlug,
          data: {},
          file: await getFileByPath(path.resolve(dirname, './image.png')),
          overrideAccess: true,
        })
        const outsideFilename = `retained-${randomUUID()}.txt`
        const outsidePath = path.join(dirname, outsideFilename)

        fs.writeFileSync(outsidePath, 'retained')
        try {
          await payload.db.updateOne({
            id: mediaDoc.id,
            collection: mediaSlug,
            data: { filename: path.join('..', outsideFilename) },
          })

          await payload.delete({ id: mediaDoc.id, collection: mediaSlug, overrideAccess: true })
          expect(await fileExists(outsidePath)).toBe(true)
        } finally {
          fs.rmSync(outsidePath, { force: true })
        }
      })

      test('should remove related files when deleting by ID', async ({ restClient }) => {
        const formData = new FormData()
        const filePath = path.join(dirname, './image.png')
        const { file, handle } = await createStreamableFile(filePath)

        formData.append('file', file)

        const { doc } = await restClient
          .POST(`/${mediaSlug}`, {
            body: formData,
            file,
          })
          .then((res) => res.json())

        await handle.close()

        const response2 = await restClient.DELETE(`/${mediaSlug}/${doc.id}`)
        expect(response2.status).toBe(200)

        expect(await fileExists(path.join(dirname, doc.filename))).toBe(false)
      })

      test('should remove all related files when deleting with where query', async ({
        restClient,
      }) => {
        const formData = new FormData()
        const filePath = path.join(dirname, './image.png')
        const { file, handle } = await createStreamableFile(filePath)
        formData.append('file', file)

        const { doc } = await restClient
          .POST(`/${mediaSlug}`, {
            body: formData,
            file,
          })
          .then((res) => res.json())

        await handle.close()

        const { errors } = await restClient
          .DELETE(`/${mediaSlug}`, {
            query: {
              where: {
                id: {
                  equals: doc.id,
                },
              },
            },
          })
          .then((res) => res.json())

        expect(errors).toHaveLength(0)

        expect(await fileExists(path.join(dirname, doc.filename))).toBe(false)
      })
    })
    test.describe('read', () => {
      test('should use the image size mime type when dynamically resizing a size with a different format', async ({
        payload,
        restClient,
      }) => {
        const file = await getFileByPath(path.resolve(dirname, './image.png'))
        file.name = `size-mime-${randomUUID()}.png`

        const mediaDoc = await payload.create({
          collection: mediaSlug,
          data: {},
          file,
          overrideAccess: true,
        })

        try {
          const size = mediaDoc.variants!.differentFormatFromMainImage!

          expect(size.mimeType).toBe('image/jpeg')

          const response = await restClient.GET(`/${mediaSlug}/file/${size.filename}`, {
            query: { width: 100 },
          })
          const body = Buffer.from(await response.arrayBuffer())

          expect(response.status).toBe(200)
          await expect(sharp(body).metadata()).resolves.toMatchObject({
            format: 'jpeg',
            width: 100,
          })
          expect(response.headers.get('content-type')).toBe('image/jpeg')
        } finally {
          await payload.delete({ id: mediaDoc.id, collection: mediaSlug, overrideAccess: true })
        }
      })

      test('should serve the original file for resize parameters on a collection without dynamic resizing', async ({
        payload,
        restClient,
      }) => {
        const filePath = path.resolve(dirname, './image.png')
        const file = await getFileByPath(filePath)
        file.name = `not-dynamic-${randomUUID()}.png`

        const doc = await payload.create({
          collection: reduceSlug,
          data: {},
          file,
          overrideAccess: true,
        })

        try {
          const stored = fs.readFileSync(path.resolve(dirname, './media/reduce', doc.filename!))
          const response = await restClient.GET(`/${reduceSlug}/file/${doc.filename}`, {
            query: { width: 100 },
          })
          const body = Buffer.from(await response.arrayBuffer())

          expect(response.status).toBe(200)
          expect(body.equals(stored)).toBe(true)
        } finally {
          await payload.delete({ id: doc.id, collection: reduceSlug, overrideAccess: true })
        }
      })

      test('should serve files with hash characters in filename', async ({
        payload,
        restClient,
      }) => {
        const filePath = path.resolve(dirname, './image.png')
        const file = await getFileByPath(filePath)
        file!.name = 'file #hash.png'

        const mediaDoc = await payload.create({
          collection: mediaSlug,
          data: {},
          file,
          overrideAccess: true,
        })

        expect(mediaDoc.url).toContain('%23')
        expect(mediaDoc.url).not.toContain('#')

        expect(mediaDoc.filename).toContain('#')
        expect(mediaDoc.filename).not.toContain('%23')

        const response = await restClient.GET(`/${mediaSlug}/file/${mediaDoc.filename}`)

        expect(response.status).toBe(200)
        expect(response.headers.get('content-type')).toContain('image/png')

        await payload.delete({ id: mediaDoc.id, collection: mediaSlug, overrideAccess: true })
      })

      test('should return the media document with the correct file type', async ({
        payload,
        restClient,
      }) => {
        const filePath = path.resolve(dirname, './image.png')
        const file = await getFileByPath(filePath)
        file.name = 'renamed.png'

        const mediaDoc = await payload.create({
          collection: mediaSlug,
          data: {},
          file,
          overrideAccess: true,
        })

        const response = await restClient.GET(`/${mediaSlug}/file/${mediaDoc.filename}`)

        expect(response.status).toBe(200)

        expect(response.headers.get('content-type')).toContain('image/png')

        await payload.delete({ id: mediaDoc.id, collection: mediaSlug, overrideAccess: true })
      })
    })
  })

  test.describe('Local API', () => {
    test.describe('create', () => {
      test('should create documents when passing filePath', async ({ payload }) => {
        const expectedPath = path.join(dirname, './svg-only')

        const svgFilePath = path.resolve(dirname, './svgWithXml.svg')
        const doc = await payload.create({
          collection: svgOnlySlug as CollectionSlug,
          data: {},
          filePath: svgFilePath,
          overrideAccess: true,
        })

        expect(await fileExists(path.join(expectedPath, doc.filename))).toBe(true)
      })

      test('should create documents when passing file', async ({ payload }) => {
        const expectedPath = path.join(dirname, './with-any-image-type')

        const svgFilePath = path.resolve(dirname, './svgWithXml.svg')
        const fileBuffer = fs.readFileSync(svgFilePath)
        const doc = await payload.create({
          collection: anyImagesSlug as CollectionSlug,
          data: {},
          file: {
            name: 'svgWithXml.svg',
            data: fileBuffer,
            mimetype: 'image/svg+xml',
            size: fileBuffer.length,
          },
          overrideAccess: true,
        })

        expect(await fileExists(path.join(expectedPath, doc.filename))).toBe(true)

        await payload.delete({
          id: doc.id,
          collection: anyImagesSlug,
          overrideAccess: true,
        })
      })

      test('should create documents for JPEG XL files, which sharp cannot decode', async ({
        payload,
      }) => {
        const expectedPath = path.join(dirname, './with-any-image-type')

        // `canResizeImage` already excludes `image/jxl` from any resize or
        // sharp decode attempt, so only the header needs to be readable
        const jxlFilePath = path.resolve(dirname, './test-image.jxl')
        const fileBuffer = fs.readFileSync(jxlFilePath)
        const doc = await payload.create({
          collection: anyImagesSlug as CollectionSlug,
          data: {},
          file: {
            name: 'test-image.jxl',
            data: fileBuffer,
            mimetype: 'image/jxl',
            size: fileBuffer.length,
          },
          overrideAccess: true,
        })

        expect(await fileExists(path.join(expectedPath, doc.filename))).toBe(true)
        expect(doc.mimeType).toEqual('image/jxl')
        expect(doc.width).toEqual(800)
        expect(doc.height).toEqual(800)

        await payload.delete({
          id: doc.id,
          collection: anyImagesSlug,
          overrideAccess: true,
        })
      })

      test('should upload svg files', async ({ payload }) => {
        const expectedPath = path.join(dirname, './with-any-image-type')

        const svgFilePath = path.resolve(dirname, './svgWithXml.svg')
        const doc = await payload.create({
          collection: anyImagesSlug as CollectionSlug,
          data: {},
          filePath: svgFilePath,
          overrideAccess: true,
        })
        expect(await fileExists(path.join(expectedPath, doc.filename))).toBe(true)
        expect(doc.mimeType).toEqual('image/svg+xml')
      })

      test('should not crash when adminThumbnail size is not generated', async ({ payload }) => {
        const svgFilePath = path.resolve(dirname, './svgWithXml.svg')
        const fileBuffer = fs.readFileSync(svgFilePath)

        // SVGs cannot be resized, so variants.small should have null fields
        const doc = await payload.create({
          collection: adminThumbnailSizeSlug as CollectionSlug,
          data: {},
          file: {
            name: 'test-thumbnail.svg',
            data: fileBuffer,
            mimetype: 'image/svg+xml',
            size: fileBuffer.length,
          },
          overrideAccess: true,
        })

        expect(doc.id).toBeDefined()
        expect(doc.filename).toBeDefined()
        expect(doc.thumbnailURL).toBeNull()

        // Clean up
        await payload.delete({
          id: doc.id,
          collection: adminThumbnailSizeSlug,
          overrideAccess: true,
        })
      })
    })

    test.describe('update', () => {
      test('should reprocess the existing file when upload metadata changes', async ({
        payload,
        restClient,
      }) => {
        const sourceFile = await getFileByPath(path.resolve(dirname, './small.png'))
        const targetFile = await getFileByPath(path.resolve(dirname, './image.png'))
        const uniqueID = randomUUID()
        sourceFile.name = `source-${uniqueID}.png`
        targetFile.name = `target-${uniqueID}.png`
        const createdDocIDs: Media['id'][] = []

        try {
          const sourceDoc = await payload.create({
            collection: mediaSlug,
            data: {},
            file: sourceFile,
            overrideAccess: true,
          })
          createdDocIDs.push(sourceDoc.id)
          const targetDoc = await payload.create({
            collection: mediaSlug,
            data: {},
            file: targetFile,
            overrideAccess: true,
          })
          createdDocIDs.push(targetDoc.id)
          const targetPath = path.join(dirname, './media', targetDoc.filename)
          const targetContents = await fs.promises.readFile(targetPath)

          const response = await restClient.PATCH(`/${mediaSlug}/${sourceDoc.id}`, {
            body: JSON.stringify({
              filename: targetDoc.filename,
              url: targetDoc.url,
            }),
            query: {
              uploadEdits: {
                crop: {
                  height: 50,
                  unit: '%',
                  width: 50,
                  x: 0,
                  y: 0,
                },
                heightInPixels: 40,
                widthInPixels: 40,
              },
            },
          })
          const { doc } = await response.json()

          expect((await fs.promises.readFile(targetPath)).equals(targetContents)).toBe(true)
          expect(response.status).toBe(200)
          expect(doc.filename).not.toBe(sourceDoc.filename)
          await expect(
            sharp(path.join(dirname, './media', doc.filename)).metadata(),
          ).resolves.toMatchObject({ height: 40, width: 40 })
          expect(await fileExists(path.join(dirname, './media', sourceDoc.filename))).toBe(false)
        } finally {
          await Promise.all(
            createdDocIDs.map((id) =>
              payload.delete({ id, collection: mediaSlug, overrideAccess: true }),
            ),
          )
        }
      })

      test('should reprocess existing files during a where-based update', async ({
        payload,
        restClient,
      }) => {
        const sourceFile = await getFileByPath(path.resolve(dirname, './image.png'))
        sourceFile.name = `where-update-${randomUUID()}.png`
        const createdDocIDs: Media['id'][] = []

        try {
          const sourceDoc = await payload.create({
            collection: mediaSlug,
            data: {},
            file: sourceFile,
            overrideAccess: true,
          })
          createdDocIDs.push(sourceDoc.id)
          const sourcePath = path.join(dirname, './media', sourceDoc.filename)

          const response = await restClient.PATCH(`/${mediaSlug}`, {
            body: JSON.stringify({}),
            query: {
              uploadEdits: {
                crop: {
                  height: 50,
                  unit: '%',
                  width: 50,
                  x: 0,
                  y: 0,
                },
                heightInPixels: 40,
                widthInPixels: 40,
              },
              where: {
                id: {
                  equals: sourceDoc.id,
                },
              },
            },
          })
          const updatedDoc = await payload.findByID({
            id: sourceDoc.id,
            collection: mediaSlug,
            overrideAccess: true,
          })
          const metadata = await sharp(
            path.join(dirname, './media', updatedDoc.filename),
          ).metadata()

          expect(response.status).toBe(200)
          expect(updatedDoc.filename).not.toBe(sourceDoc.filename)
          expect(await fileExists(sourcePath)).toBe(false)
          expect(metadata).toMatchObject({ height: 40, width: 40 })
        } finally {
          await Promise.all(
            createdDocIDs.map((id) =>
              payload.delete({ id, collection: mediaSlug, overrideAccess: true }),
            ),
          )
        }
      })

      test('should isolate upload state for each document in a where-based update', async ({
        payload,
      }) => {
        const observationValue = `request-state-${randomUUID()}`
        const collectionHooks = payload.collections[mediaSlug].config.hooks
        const originalBeforeChange = collectionHooks.beforeChange
        const createdDocIDs: Media['id'][] = []
        const observedStates: Array<{
          documentFilename: string
          requestFilename: string | undefined
          uploadSizes: Record<string, Buffer> | undefined
        }> = []
        let resolveHooksStarted!: () => void
        const hooksStarted = new Promise<void>((resolve) => {
          resolveHooksStarted = resolve
        })
        let startedHookCount = 0
        // Adapters that wrap each document in its own transaction process bulk updates one at a
        // time, so holding the first hook until a second one starts would deadlock there.
        const processesDocumentsInParallel = !payload.db.bulkOperationsSingleTransaction

        collectionHooks.beforeChange = [
          ...(originalBeforeChange ?? []),
          async ({ data, operation, originalDoc, req }) => {
            if (operation !== 'update' || data.alt !== observationValue) {
              return data
            }

            startedHookCount += 1
            if (startedHookCount === 2) {
              resolveHooksStarted()
            }
            if (processesDocumentsInParallel) {
              await hooksStarted
            }
            observedStates.push({
              documentFilename: originalDoc.filename,
              requestFilename: req.file?.name,
              uploadSizes: req.payloadUploadSizes,
            })
            return data
          },
        ]

        try {
          const docs = await Promise.all(
            ['./small.png', './image.png'].map(async (filePath) => {
              const file = await getFileByPath(path.resolve(dirname, filePath))
              file.name = `request-state-${randomUUID()}.png`
              const doc = await payload.create({
                collection: mediaSlug,
                data: {},
                file,
                overrideAccess: true,
              })
              createdDocIDs.push(doc.id)
              return doc
            }),
          )

          const result = await payload.update({
            collection: mediaSlug,
            // Sharp's sizes keep their stored files for a crop alone, so the focal point also
            // changes, and each document builds its own sizes.
            data: {
              alt: observationValue,
              focalX: 30,
              focalY: 30,
            },
            overrideAccess: true,
            req: {
              query: {
                uploadEdits: {
                  crop: {
                    height: 50,
                    unit: '%',
                    width: 50,
                    x: 0,
                    y: 0,
                  },
                  heightInPixels: 40,
                  widthInPixels: 40,
                },
              },
            },
            where: {
              id: {
                in: docs.map(({ id }) => id),
              },
            },
          })

          expect(result.errors).toEqual([])
          expect(result.docs).toHaveLength(2)
          expect(observedStates).toHaveLength(2)
          for (const state of observedStates) {
            expect(state.requestFilename).toBe(state.documentFilename)
            expect(Object.keys(state.uploadSizes ?? {})).toContain('icon')
          }
          expect(observedStates[0]?.uploadSizes).not.toBe(observedStates[1]?.uploadSizes)
        } finally {
          collectionHooks.beforeChange = originalBeforeChange
          await Promise.all(
            createdDocIDs.map((id) =>
              payload.delete({ id, collection: mediaSlug, overrideAccess: true }),
            ),
          )
        }
      })

      test('should clean up unreferenced media on re-upload - by ID', async ({ payload }) => {
        // Create temp file
        const filePath = path.resolve(dirname, './temp.png')
        const file = await getFileByPath(filePath)
        file.name = 'temp.png'

        const mediaDoc = await payload.create({
          collection: mediaSlug,
          data: {},
          file,
          overrideAccess: true,
        })

        const expectedPath = path.join(dirname, './media')

        // Check that the temp file was created
        expect(await fileExists(path.join(expectedPath, mediaDoc.filename))).toBe(true)

        // Replace the temp file with a new one
        const newFilePath = path.resolve(dirname, './temp-renamed.png')
        const newFile = await getFileByPath(newFilePath)
        newFile.name = 'temp-renamed.png'

        const updatedMediaDoc = await payload.update({
          id: mediaDoc.id,
          collection: mediaSlug,
          data: {},
          file: newFile,
          overrideAccess: true,
        })

        expect(await fileExists(path.join(expectedPath, updatedMediaDoc.filename))).toBe(true)
        expect(await fileExists(path.join(expectedPath, mediaDoc.filename))).toBe(false)

        await payload.delete({
          id: updatedMediaDoc.id,
          collection: mediaSlug,
          overrideAccess: true,
        })
      })

      test('should clean up unreferenced media on re-upload - where query', async ({ payload }) => {
        // Create temp file
        const filePath = path.resolve(dirname, './temp.png')
        const file = await getFileByPath(filePath)
        file.name = 'temp.png'

        const mediaDoc = await payload.create({
          collection: mediaSlug,
          data: {},
          file,
          overrideAccess: true,
        })

        const expectedPath = path.join(dirname, './media')

        // Check that the temp file was created
        expect(await fileExists(path.join(expectedPath, mediaDoc.filename))).toBe(true)

        // Replace the temp file with a new one
        const newFilePath = path.resolve(dirname, './temp-renamed.png')
        const newFile = await getFileByPath(newFilePath)
        newFile.name = 'temp-renamed-second.png'

        const updatedMediaDoc = (await payload.update({
          collection: mediaSlug,
          data: {},
          file: newFile,
          overrideAccess: true,
          where: {
            id: { equals: mediaDoc.id },
          },
        })) as unknown as { docs: Media[] }

        expect(updatedMediaDoc.docs[0].filename).toEqual(newFile.name)
        expect(await fileExists(path.join(expectedPath, updatedMediaDoc.docs[0].filename))).toBe(
          true,
        )
        expect(await fileExists(path.join(expectedPath, mediaDoc.filename))).toBe(false)

        await payload.delete({
          id: updatedMediaDoc.docs[0].id,
          collection: mediaSlug,
          overrideAccess: true,
        })
      })

      test('should remove sizes that do not pertain to the new image - by ID', async ({
        payload,
      }) => {
        const filePath = path.resolve(dirname, './image.png')
        const file = await getFileByPath(filePath)
        const small = await getFileByPath(path.resolve(dirname, './small.png'))

        const { id } = await payload.create({
          collection: mediaSlug,
          data: {},
          file,
          overrideAccess: true,
        })

        const doc = await payload.update({
          id,
          collection: mediaSlug,
          data: {},
          file: small,
          overrideAccess: true,
        })

        expect(doc.variants.icon).toBeDefined()
        expect(doc.variants.tablet.width).toBeNull()
      })

      test('should remove sizes that do not pertain to the new image - where query', async ({
        payload,
      }) => {
        const filePath = path.resolve(dirname, './image.png')
        const file = await getFileByPath(filePath)
        const small = await getFileByPath(path.resolve(dirname, './small.png'))

        const { id } = await payload.create({
          collection: mediaSlug,
          data: {},
          file,
          overrideAccess: true,
        })

        const doc = (await payload.update({
          collection: mediaSlug,
          data: {},
          file: small,
          overrideAccess: true,
          where: {
            id: { equals: id },
          },
        })) as unknown as { docs: Media[] }

        expect(doc.docs[0].variants.icon).toBeDefined()
        expect(doc.docs[0].variants.tablet.width).toBeNull()
      })

      test('should allow removing file from upload relationship field - by ID', async ({
        payload,
      }) => {
        const filePath = path.resolve(dirname, './image.png')
        const file = await getFileByPath(filePath)
        file.name = 'renamed.png'

        const { id } = await payload.create({
          collection: mediaSlug,
          data: {},
          file,
          overrideAccess: true,
        })

        const related = await payload.create({
          collection: relationSlug,
          data: {
            image: id,
          },
          overrideAccess: true,
        })

        const doc = await payload.update({
          id: related.id,
          collection: relationSlug,
          data: {
            image: null,
          },
          overrideAccess: true,
        })

        expect(doc.image).toBeFalsy()
      })

      test('should allow update removing a relationship - where query', async ({ payload }) => {
        const filePath = path.resolve(dirname, './image.png')
        const file = await getFileByPath(filePath)
        file.name = 'renamed.png'

        const { id } = await payload.create({
          collection: mediaSlug,
          data: {},
          file,
          overrideAccess: true,
        })

        const related = await payload.create({
          collection: relationSlug,
          data: {
            image: id,
          },
          overrideAccess: true,
        })

        const doc = await payload.update({
          collection: relationSlug,
          data: {
            image: null,
          },
          overrideAccess: true,
          where: {
            id: { equals: related.id },
          },
        })

        expect(doc.docs[0].image).toBeFalsy()
      })

      test('should allow a localized upload relationship in a block', async ({ payload }) => {
        const filePath = path.resolve(dirname, './image.png')
        const file = await getFileByPath(filePath)

        const { id } = await payload.create({
          collection: mediaSlug,
          data: {},
          file,
          overrideAccess: true,
        })

        const { id: id_2 } = await payload.create({
          collection: mediaSlug,
          data: {},
          file,
          overrideAccess: true,
        })

        const res = await payload.create({
          collection: 'relation',
          data: {
            blocks: [
              {
                blockType: 'localizedMediaBlock',
                media: id,
                relatedMedia: [id],
              },
            ],
          },
          depth: 0,
          overrideAccess: true,
        })

        expect(res.blocks[0]?.media).toBe(id)
        expect(res.blocks[0]?.relatedMedia).toEqual([id])

        const res_2 = await payload.update({
          id: res.id,
          collection: 'relation',
          data: {
            blocks: [
              {
                id: res.blocks[0]?.id,
                blockType: 'localizedMediaBlock',
                media: id_2,
                relatedMedia: [id_2],
              },
            ],
          },
          depth: 0,
          overrideAccess: true,
        })

        expect(res_2.blocks[0]?.media).toBe(id_2)
        expect(res_2.blocks[0]?.relatedMedia).toEqual([id_2])
      })
    })

    test.describe('cookie filtering', () => {
      test('should not send cookies to an external URL when externalFileHeaderFilter is not defined', async ({
        payload,
      }) => {
        const testCookies = ['payload-token=123', 'other-cookie=456', 'payload-something=789'].join(
          '; ',
        )

        const fetchSpy = vitest.spyOn(global, 'fetch')

        await payload.create({
          collection: skipSafeFetchMediaSlug,
          data: {
            filename: 'fat-head-nate.png',
            url: 'https://www.payload.marketing/fat-head-nate.png',
          },
          overrideAccess: true,
          req: {
            headers: new Headers({
              authorization: 'JWT 123',
              cookie: testCookies,
            }),
          },
        })

        const [[, options]] = fetchSpy.mock.calls

        expect(options.headers).toEqual({})

        fetchSpy.mockRestore()
      })

      test('should resolve relative URLs against the configured server origin', async ({
        payload,
      }) => {
        const testCookies = ['payload-token=123', 'other-cookie=456', 'payload-something=789'].join(
          '; ',
        )
        const configuredRequests: string[] = []
        const alternateRequests: string[] = []

        const configuredServer = createServer((req, res) => {
          configuredRequests.push(req.headers.cookie ?? '')
          res.writeHead(200, { 'Content-Type': 'application/json' })
          res.end(JSON.stringify({ ok: true }))
        })
        const alternateServer = createServer((req, res) => {
          alternateRequests.push(req.headers.cookie ?? '')
          res.writeHead(200, { 'Content-Type': 'application/json' })
          res.end(JSON.stringify({ ok: true }))
        })
        await new Promise((res) => configuredServer.listen(0, undefined, undefined, res))
        await new Promise((res) => alternateServer.listen(0, undefined, undefined, res))

        const configuredPort = (configuredServer.address() as AddressInfo).port
        const alternatePort = (alternateServer.address() as AddressInfo).port
        const configuredOrigin = `http://localhost:${configuredPort}`
        const alternateOrigin = `http://localhost:${alternatePort}`

        const req = await createPayloadRequestFromWebRequest({
          config: payload.config,
          request: new Request(configuredOrigin, {
            headers: new Headers({
              cookie: testCookies,
              host: `localhost:${alternatePort}`,
              origin: alternateOrigin,
            }),
          }),
        })
        const originalServerURL = req.payload.config.serverURL
        req.payload.config.serverURL = configuredOrigin

        try {
          await downloadFileToBuffer({
            data: { url: '/api/media/image.png' },
            req,
            uploadConfig: { skipSafeFetch: true },
          })

          expect(configuredRequests).toHaveLength(1)
          expect(alternateRequests).toHaveLength(0)
          expect(configuredRequests[0]).toContain('payload-token=123')
          expect(configuredRequests[0]).toContain('payload-something=789')
          expect(configuredRequests[0]).toContain('other-cookie=456')
        } finally {
          req.payload.config.serverURL = originalServerURL
          configuredServer.closeAllConnections()
          alternateServer.closeAllConnections()
          await new Promise((res) => configuredServer.close(res))
          await new Promise((res) => alternateServer.close(res))
        }
      })

      test('should apply request origin policy to relative URLs', async ({ payload }) => {
        const receivedCookies: string[] = []
        const server = createServer((req, res) => {
          receivedCookies.push(req.headers.cookie ?? '')
          res.writeHead(200, { 'Content-Type': 'application/json' })
          res.end(JSON.stringify({ ok: true }))
        })
        await new Promise((res) => server.listen(0, undefined, undefined, res))

        const port = (server.address() as AddressInfo).port
        const requestOrigin = `http://localhost:${port}`
        const req = await createPayloadRequestFromWebRequest({
          config: payload.config,
          request: new Request(requestOrigin, {
            headers: new Headers({
              cookie: 'payload-token=123; other-cookie=456',
              host: `localhost:${port}`,
              origin: requestOrigin,
            }),
          }),
        })
        const originalCORS = req.payload.config.cors
        const originalCSRF = req.payload.config.csrf
        const originalServerURL = req.payload.config.serverURL
        req.payload.config.cors = []
        req.payload.config.csrf = []
        req.payload.config.serverURL = ''

        try {
          await downloadFileToBuffer({
            data: { url: '/api/media/image.png' },
            req,
            uploadConfig: { skipSafeFetch: true },
          })

          expect(receivedCookies).toEqual([''])

          req.payload.config.csrf = [requestOrigin]
          await downloadFileToBuffer({
            data: { url: '/api/media/image.png' },
            req,
            uploadConfig: { skipSafeFetch: true },
          })

          expect(receivedCookies).toEqual(['', 'payload-token=123; other-cookie=456'])
        } finally {
          req.payload.config.cors = originalCORS
          req.payload.config.csrf = originalCSRF
          req.payload.config.serverURL = originalServerURL
          server.closeAllConnections()
          await new Promise((res) => server.close(res))
        }
      })

      test('should not send cookies after a cross-origin redirect', async ({ payload }) => {
        const testCookies = ['payload-token=123', 'other-cookie=456', 'payload-something=789'].join(
          '; ',
        )
        let redirectedCookie = ''
        const configuredCookies: string[] = []

        const redirectedServer = createServer((req, res) => {
          redirectedCookie = req.headers.cookie ?? ''
          res.writeHead(302, { Location: `${configuredOrigin}/image.png` })
          res.end()
        })
        await new Promise((res) => redirectedServer.listen(0, undefined, undefined, res))
        const redirectedPort = (redirectedServer.address() as AddressInfo).port

        const configuredServer = createServer((req, res) => {
          configuredCookies.push(req.headers.cookie ?? '')
          if (req.url === '/api/media/image.png') {
            res.writeHead(302, { Location: `http://localhost:${redirectedPort}/image.png` })
            res.end()
          } else {
            res.writeHead(200, { 'Content-Type': 'application/json' })
            res.end(JSON.stringify({ ok: true }))
          }
        })
        await new Promise((res) => configuredServer.listen(0, undefined, undefined, res))
        const configuredPort = (configuredServer.address() as AddressInfo).port
        const configuredOrigin = `http://localhost:${configuredPort}`

        const req = await createPayloadRequestFromWebRequest({
          config: payload.config,
          request: new Request(configuredOrigin, {
            headers: new Headers({ cookie: testCookies, origin: configuredOrigin }),
          }),
        })
        const originalServerURL = req.payload.config.serverURL
        req.payload.config.serverURL = configuredOrigin

        try {
          await downloadFileToBuffer({
            data: { url: '/api/media/image.png' },
            req,
            uploadConfig: { skipSafeFetch: true },
          })

          expect(redirectedCookie).toBe('')
          expect(configuredCookies).toHaveLength(2)
          expect(configuredCookies[1]).toContain('payload-token=123')
          expect(configuredCookies[1]).toContain('payload-something=789')
        } finally {
          req.payload.config.serverURL = originalServerURL
          configuredServer.closeAllConnections()
          redirectedServer.closeAllConnections()
          await new Promise((res) => configuredServer.close(res))
          await new Promise((res) => redirectedServer.close(res))
        }
      })

      test.for([
        {
          expectedURL: 'http://files.example.com/image.png',
          receivesCookies: false,
          url: 'HTTP://files.example.com/image.png',
        },
        {
          expectedURL: 'https://app.example.com/image.png?size=large#preview',
          receivesCookies: true,
          url: '/image.png?size=large#preview',
        },
        {
          expectedURL: 'https://app.example.com/assets/image.png',
          receivesCookies: true,
          url: 'assets/image.png',
        },
        {
          expectedURL: 'https://files.example.com/image.png',
          receivesCookies: false,
          url: '//files.example.com/image.png',
        },
      ])(
        'should normalize supported file URL $url',
        async ({ expectedURL, receivesCookies, url }, { payload }) => {
          const fetchSpy = vitest.spyOn(global, 'fetch').mockResolvedValue(
            new Response(JSON.stringify({ ok: true }), {
              headers: { 'Content-Type': 'application/json' },
              status: 200,
            }),
          )
          const req = await createPayloadRequestFromWebRequest({
            config: payload.config,
            request: new Request('https://app.example.com', {
              headers: new Headers({ cookie: 'payload-token=123; other-cookie=456' }),
            }),
          })
          const originalServerURL = req.payload.config.serverURL
          req.payload.config.serverURL = 'https://app.example.com/base'

          try {
            await downloadFileToBuffer({
              data: { url },
              req,
              uploadConfig: { skipSafeFetch: true },
            })

            const [[requestedURL, options]] = fetchSpy.mock.calls
            expect(requestedURL).toBe(expectedURL)
            expect(options.headers.cookie).toBe(
              receivesCookies ? 'payload-token=123; other-cookie=456' : undefined,
            )
          } finally {
            req.payload.config.serverURL = originalServerURL
            fetchSpy.mockRestore()
          }
        },
      )

      test.for(['http://[', 'ftp://files.example.com/image.png', 'data:text/plain,image'])(
        'should reject unsupported file URL %s',
        async (url, { payload }) => {
          const req = await createPayloadRequestFromWebRequest({
            config: payload.config,
            request: new Request('https://app.example.com'),
          })

          await expect(
            downloadFileToBuffer({
              data: { url },
              req,
              uploadConfig: { skipSafeFetch: true },
            }),
          ).rejects.toMatchObject({ status: 400 })
        },
      )

      test('should keep all cookies when externalFileHeaderFilter is defined', async ({
        payload,
      }) => {
        const testCookies = ['payload-token=123', 'other-cookie=456', 'payload-something=789'].join(
          '; ',
        )

        const fetchSpy = vitest.spyOn(global, 'fetch')

        await payload.create({
          collection: skipSafeFetchHeaderFilterSlug,
          data: {
            filename: 'fat-head-nate.png',
            url: 'https://www.payload.marketing/fat-head-nate.png',
          },
          overrideAccess: true,
          req: {
            headers: new Headers({
              cookie: testCookies,
            }),
          },
        })

        const [[, options]] = fetchSpy.mock.calls
        const cookieHeader = options.headers.cookie

        expect(cookieHeader).toContain('other-cookie=456')
        expect(cookieHeader).toContain('payload-token=123')
        expect(cookieHeader).toContain('payload-something=789')

        fetchSpy.mockRestore()
      })

      test('should provide each request destination to the external file header filter', async ({
        payload,
      }) => {
        const destinations: Array<{ isSameOrigin: boolean; url: string }> = []
        let redirectedCookie = ''
        const redirectedServer = createServer((req, res) => {
          redirectedCookie = req.headers.cookie ?? ''
          res.writeHead(200, { 'Content-Type': 'application/json' })
          res.end(JSON.stringify({ ok: true }))
        })
        await new Promise((res) => redirectedServer.listen(0, undefined, undefined, res))
        const redirectedOrigin = `http://localhost:${(redirectedServer.address() as AddressInfo).port}`

        const configuredServer = createServer((_req, res) => {
          res.writeHead(302, { Location: `${redirectedOrigin}/image.png` })
          res.end()
        })
        await new Promise((res) => configuredServer.listen(0, undefined, undefined, res))
        const configuredOrigin = `http://localhost:${(configuredServer.address() as AddressInfo).port}`
        const req = await createPayloadRequestFromWebRequest({
          config: payload.config,
          request: new Request(configuredOrigin, {
            headers: new Headers({ cookie: 'payload-token=123; other-cookie=456' }),
          }),
        })
        const originalServerURL = req.payload.config.serverURL
        req.payload.config.serverURL = configuredOrigin

        try {
          await downloadFileToBuffer({
            data: { url: '/api/media/image.png' },
            req,
            uploadConfig: {
              externalFileHeaderFilter: (headers, context) => {
                destinations.push(context!)
                return headers
              },
              skipSafeFetch: true,
            },
          })

          expect(destinations).toEqual([
            { isSameOrigin: true, url: `${configuredOrigin}/api/media/image.png` },
            { isSameOrigin: false, url: `${redirectedOrigin}/image.png` },
          ])
          expect(redirectedCookie).toContain('payload-token=123')
        } finally {
          req.payload.config.serverURL = originalServerURL
          configuredServer.closeAllConnections()
          redirectedServer.closeAllConnections()
          await new Promise((res) => configuredServer.close(res))
          await new Promise((res) => redirectedServer.close(res))
        }
      })
    })

    test.describe('filters', () => {
      test.for([
        { collection: mediaSlug, errorContains: 'unsafe', url: 'http://127.0.0.1/file.png' },
        { collection: mediaSlug, errorContains: 'unsafe', url: 'http://[::1]/file.png' },
        { collection: mediaSlug, errorContains: 'unsafe', url: 'http://10.0.0.1/file.png' },
        { collection: mediaSlug, errorContains: 'unsafe', url: 'http://192.168.1.1/file.png' },
        { collection: mediaSlug, errorContains: 'unsafe', url: 'http://172.16.0.1/file.png' },
        { collection: mediaSlug, errorContains: 'unsafe', url: 'http://169.254.1.1/file.png' },
        { collection: mediaSlug, errorContains: 'unsafe', url: 'http://224.0.0.1/file.png' },
        { collection: mediaSlug, errorContains: 'unsafe', url: 'http://0.0.0.0/file.png' },
        { collection: mediaSlug, errorContains: 'unsafe', url: 'http://255.255.255.255/file.png' },
        {
          collection: allowListMediaSlug,
          errorContains: 'There was a problem while uploading the file.',
          url: 'http://127.0.0.1/file.png',
        },
        {
          collection: allowListMediaSlug,
          errorContains: 'There was a problem while uploading the file.',
          url: 'http://[::1]/file.png',
        },
        {
          collection: allowListMediaSlug,
          errorContains: 'There was a problem while uploading the file.',
          url: 'http://10.0.0.1/file.png',
        },
        {
          collection: allowListMediaSlug,
          errorContains: 'There was a problem while uploading the file.',
          url: 'http://192.168.1.1/file.png',
        },
        {
          collection: allowListMediaSlug,
          errorContains: 'There was a problem while uploading the file.',
          url: 'http://172.16.0.1/file.png',
        },
        {
          collection: allowListMediaSlug,
          errorContains: 'There was a problem while uploading the file.',
          url: 'http://169.254.1.1/file.png',
        },
        {
          collection: allowListMediaSlug,
          errorContains: 'There was a problem while uploading the file.',
          url: 'http://224.0.0.1/file.png',
        },
        {
          collection: allowListMediaSlug,
          errorContains: 'There was a problem while uploading the file.',
          url: 'http://0.0.0.0/file.png',
        },
        {
          collection: allowListMediaSlug,
          errorContains: 'There was a problem while uploading the file.',
          url: 'http://255.255.255.255/file.png',
        },
      ])(
        'should block or filter uploading from $collection with URL: $url',
        async ({ collection, errorContains, url }, { payload }) => {
          const globalCachedFn = _internal_safeFetchGlobal.lookup

          let hostname = new URL(url).hostname

          const isIPV6 = hostname.includes('::')

          // Strip brackets from IPv6 addresses
          if (isIPV6) {
            hostname = hostname.slice(1, -1)
          }

          // Here we're essentially mocking our own DNS provider, to get 'https://www.payloadcms.com/test.png' to resolve to the IP
          // we'd like to test for
          // @ts-expect-error this does not need to be mocked 100% correctly
          _internal_safeFetchGlobal.lookup = (_hostname, _options, callback) => {
            callback(null, hostname as any, isIPV6 ? 6 : 4)
          }

          await expect(
            payload.create({
              collection,
              data: {
                filename: 'test.png',
                // Need to pass a domain for lookup to be called. We monkey patch the IP lookup function above
                // to return the IP address we want to test.
                url: 'https://www.payloadcms.com/test.png',
              },
              overrideAccess: true,
            }),
          ).rejects.toThrow(
            expect.objectContaining({
              name: 'FileRetrievalError',
              message: expect.stringContaining(errorContains),
            }),
          )

          _internal_safeFetchGlobal.lookup = globalCachedFn

          // Now ensure this throws if we pass the IP address directly, without the mock
          const notUnsafe = expect.not.stringContaining('unsafe')
          const expectedMessage = expect.stringContaining(errorContains)
          const directURLFailure =
            collection === allowListMediaSlug
              ? {
                  message: notUnsafe,
                }
              : {
                  name: 'FileRetrievalError',
                  message: expectedMessage,
                }

          await expect(
            payload.create({
              collection,
              data: {
                filename: 'test.png',
                url,
              },
              overrideAccess: true,
            }),
          ).rejects.toThrow(expect.objectContaining(directURLFailure))
        },
      )
      test('should fetch when skipSafeFetch is set with a boolean', async ({ payload }) => {
        await expect(
          payload.create({
            collection: skipSafeFetchMediaSlug as CollectionSlug,
            data: {
              filename: 'test.png',
              url: 'http://127.0.0.1/file.png',
            },
            overrideAccess: true,
          }),
          // We're expecting this to throw because the file doesn't exist -- not because the url is unsafe
        ).rejects.toThrow(
          expect.objectContaining({
            name: 'FileRetrievalError',
            message: expect.not.stringContaining('unsafe'),
          }),
        )
      })

      test('should fetch when skipSafeFetch is set with an AllowList', async ({ payload }) => {
        await expect(
          payload.create({
            collection: skipAllowListSafeFetchMediaSlug as CollectionSlug,
            data: {
              filename: 'test.png',
              url: 'http://127.0.0.1/file.png',
            },
            overrideAccess: true,
          }),
          // We're expecting this to throw because the file doesn't exist -- not because the url is unsafe
        ).rejects.toThrow(
          expect.objectContaining({
            name: 'FileRetrievalError',
            message: expect.not.stringContaining('unsafe'),
          }),
        )
      })
    })

    test.describe('file restrictions', () => {
      const file: File = {
        name: `test-${randomUUID()}.html`,
        data: Buffer.from('<html><script>alert("test")</script></html>'),
        mimetype: 'text/html',
        size: 100,
      }
      test('should not allow files with restricted file types', async ({ payload }) => {
        await expect(async () =>
          payload.create({
            collection: restrictFileTypesSlug as CollectionSlug,
            data: {},
            file,
            overrideAccess: true,
          }),
        ).rejects.toThrow(
          expect.objectContaining({
            name: 'ValidationError',
            message: `The following field is invalid: file`,
          }),
        )
      })

      test('should allow files with restricted file types when allowRestrictedFileTypes is true', async ({
        payload,
      }) => {
        await expect(
          payload.create({
            collection: noRestrictFileTypesSlug as CollectionSlug,
            data: {},
            file,
            overrideAccess: true,
          }),
        ).resolves.not.toThrow()
      })

      test('should allow files with restricted file types when mimeTypes are set', async ({
        payload,
      }) => {
        await expect(
          payload.create({
            collection: noRestrictFileMimeTypesSlug as CollectionSlug,
            data: {},
            file,
            overrideAccess: true,
          }),
        ).resolves.not.toThrow()
      })

      test.describe('useTempFiles MIME type bypass', () => {
        const createdTmpFiles: string[] = []

        const mockReq = {
          payload: {
            config: { upload: { useTempFiles: true } },
            logger: { error: () => {}, warn: () => {} },
          },
        } as unknown as PayloadRequest

        test.afterEach(async () => {
          for (const tmpFile of createdTmpFiles) {
            try {
              await fs.promises.unlink(tmpFile)
            } catch {
              // ignore cleanup errors
            }
          }
          createdTmpFiles.length = 0
        })

        test('should not bypass mimeTypes restriction when useTempFiles is enabled and file is HTML', async () => {
          const htmlContent = Buffer.from('<html><script>alert("xss")</script></html>')
          const tmpFile = path.join(os.tmpdir(), `payload-test-${randomUUID()}.html`)
          createdTmpFiles.push(tmpFile)
          await fs.promises.writeFile(tmpFile, htmlContent)

          await expect(
            checkFileRestrictions({
              collection: {
                slug: 'test',
                upload: { mimeTypes: ['image/*'], staticDir: '/tmp' },
              } as any,
              file: {
                name: 'malicious.html',
                data: Buffer.alloc(0),
                mimetype: 'text/html',
                size: htmlContent.length,
                tempFilePath: tmpFile,
              },
              req: mockReq,
            }),
          ).rejects.toMatchObject({ name: 'ValidationError' })
        })

        test('should not bypass SVG content validation when useTempFiles is enabled', async () => {
          const svgContent = Buffer.from(
            '<svg xmlns="http://www.w3.org/2000/svg"><script>alert("xss")</script></svg>',
          )
          const tmpFile = path.join(os.tmpdir(), `payload-test-${randomUUID()}.svg`)
          createdTmpFiles.push(tmpFile)
          await fs.promises.writeFile(tmpFile, svgContent)

          await expect(
            checkFileRestrictions({
              collection: {
                slug: 'test',
                upload: { mimeTypes: ['image/svg+xml', 'image/*'], staticDir: '/tmp' },
              } as any,
              file: {
                name: 'malicious.svg',
                data: Buffer.alloc(0),
                mimetype: 'image/svg+xml',
                size: svgContent.length,
                tempFilePath: tmpFile,
              },
              req: mockReq,
            }),
          ).rejects.toMatchObject({ name: 'ValidationError' })
        })

        test('should allow a valid image file when useTempFiles is enabled', async () => {
          const pngData = await fs.promises.readFile(path.resolve(dirname, './image.png'))
          const tmpFile = path.join(os.tmpdir(), `payload-test-${randomUUID()}.png`)
          createdTmpFiles.push(tmpFile)
          await fs.promises.writeFile(tmpFile, pngData)

          await expect(
            checkFileRestrictions({
              collection: {
                slug: 'test',
                upload: { mimeTypes: ['image/*'], staticDir: '/tmp' },
              } as any,
              file: {
                name: 'valid.png',
                data: Buffer.alloc(0),
                mimetype: 'image/png',
                size: pngData.length,
                tempFilePath: tmpFile,
              },
              req: mockReq,
            }),
          ).resolves.not.toThrow()
        })

        test('should throw ValidationError when tempFilePath is missing and file.data is empty', async () => {
          // No tempFilePath — falls through to extension-based check, which should still reject
          await expect(
            checkFileRestrictions({
              collection: {
                slug: 'test',
                upload: { mimeTypes: ['image/*'], staticDir: '/tmp' },
              } as any,
              file: {
                name: 'malicious.html',
                data: Buffer.alloc(0),
                mimetype: 'text/html',
                size: 0,
              },
              req: mockReq,
            }),
          ).rejects.toMatchObject({ name: 'ValidationError' })
        })

        test('should reject an invalid PDF when useTempFiles is enabled', async () => {
          const invalidPdfContent = Buffer.from('not a pdf')
          const tmpFile = path.join(os.tmpdir(), `payload-test-${randomUUID()}.pdf`)
          createdTmpFiles.push(tmpFile)
          await fs.promises.writeFile(tmpFile, invalidPdfContent)

          await expect(
            checkFileRestrictions({
              collection: {
                slug: 'test',
                upload: { mimeTypes: ['application/pdf'], staticDir: '/tmp' },
              } as any,
              file: {
                name: 'invalid.pdf',
                data: Buffer.alloc(0),
                mimetype: 'application/pdf',
                size: invalidPdfContent.length,
                tempFilePath: tmpFile,
              },
              req: mockReq,
            }),
          ).rejects.toMatchObject({ name: 'ValidationError' })
        })
      })
    })
  })

  test.describe('focal point', () => {
    let file

    test.beforeAll(async () => {
      // Create image
      const filePath = path.resolve(dirname, './image.png')
      file = await getFileByPath(filePath)
      file.name = 'focal.png'
    })

    test('should be able to set focal point through local API', async ({ payload }) => {
      const doc = await payload.create({
        collection: focalOnlySlug,
        data: {
          focalX: 5,
          focalY: 5,
        },
        file,
        overrideAccess: true,
      })

      expect(doc.focalX).toEqual(5)
      expect(doc.focalY).toEqual(5)

      const updatedFocal = await payload.update({
        id: doc.id,
        collection: focalOnlySlug,
        data: {
          focalX: 10,
          focalY: 10,
        },
        overrideAccess: true,
      })

      expect(updatedFocal.focalX).toEqual(10)
      expect(updatedFocal.focalY).toEqual(10)

      const updateWithoutFocal = await payload.update({
        id: doc.id,
        collection: focalOnlySlug,
        data: {},
        overrideAccess: true,
      })

      // Expect focal point to be the same
      expect(updateWithoutFocal.focalX).toEqual(10)
      expect(updateWithoutFocal.focalY).toEqual(10)

      await payload.delete({ id: doc.id, collection: focalOnlySlug, overrideAccess: true })
    })

    test('should default focal point to 50, 50', async ({ payload }) => {
      const doc = await payload.create({
        collection: focalOnlySlug,
        data: {
          // No focal point
        },
        file,
        overrideAccess: true,
      })

      expect(doc.focalX).toEqual(50)
      expect(doc.focalY).toEqual(50)

      const updateWithoutFocal = await payload.update({
        id: doc.id,
        collection: focalOnlySlug,
        data: {},
        overrideAccess: true,
      })

      expect(updateWithoutFocal.focalX).toEqual(50)
      expect(updateWithoutFocal.focalY).toEqual(50)

      await payload.delete({ id: doc.id, collection: focalOnlySlug, overrideAccess: true })
    })

    test('should set focal point even if no sizes defined', async ({ payload }) => {
      const doc = await payload.create({
        collection: focalNoSizesSlug, // config without sizes
        data: {
          // No focal point
        },
        file,
        overrideAccess: true,
      })

      expect(doc.focalX).toEqual(50)
      expect(doc.focalY).toEqual(50)

      await payload.delete({ id: doc.id, collection: focalNoSizesSlug, overrideAccess: true })
    })
  })

  test.describe('Image Manipulation', () => {
    test('should generate image sizes from the retained original after cropping', async ({
      payload,
      restClient,
    }) => {
      const sourceFile = await getFileByPath(path.resolve(dirname, './image.png'))
      sourceFile.name = `crop-sizes-${randomUUID()}.png`

      const sourceDoc = await payload.create({
        collection: mediaSlug,
        data: {},
        file: sourceFile,
        overrideAccess: true,
      })

      try {
        const response = await restClient.PATCH(`/${mediaSlug}/${sourceDoc.id}`, {
          body: JSON.stringify({}),
          query: {
            uploadEdits: {
              crop: { height: 50, unit: '%', width: 50, x: 0, y: 0 },
              heightInPixels: 800,
              widthInPixels: 800,
            },
          },
        })
        const { doc } = (await response.json()) as { doc: Media }

        expect(response.status).toBe(200)
        expect(doc).toMatchObject({ height: 800, width: 800 })
        expect(doc.variants?.maintainedImageSize).toMatchObject({ height: 1600, width: 1600 })

        const sizePath = path.join(dirname, './media', doc.variants!.maintainedImageSize!.filename!)

        await expect(sharp(sizePath).metadata()).resolves.toMatchObject({
          height: 1600,
          width: 1600,
        })
      } finally {
        await payload.delete({ id: sourceDoc.id, collection: mediaSlug, overrideAccess: true })
      }
    })

    test.for([
      // Each format has its own orientation reader in core
      { extension: 'jpg', format: 'jpeg', mimeType: 'image/jpeg' },
      { extension: 'png', format: 'png', mimeType: 'image/png' },
      { extension: 'tiff', format: 'tiff', mimeType: 'image/tiff' },
    ] as const)(
      'should save the displayed size and crop of a $format photo turned by its orientation',
      async ({ extension, format, mimeType }, { payload, restClient }) => {
        const data = await createTurnedPhoto({ format, orientation: 6 })

        const doc = await payload.create({
          collection: 'crop-only',
          data: {},
          file: {
            name: `orientation-${randomUUID()}.${extension}`,
            data,
            mimetype: mimeType,
            size: data.length,
          },
          overrideAccess: true,
        })

        try {
          expect(doc).toMatchObject({ height: 1200, width: 800 })

          // The admin crop editor sends the top half of the photo as it is shown
          const response = await restClient.PATCH(`/crop-only/${doc.id}`, {
            body: JSON.stringify({}),
            query: {
              uploadEdits: {
                crop: { height: 50, unit: '%', width: 100, x: 0, y: 0 },
                heightInPixels: 600,
                widthInPixels: 800,
              },
            },
          })
          const { doc: cropped } = await response.json()

          expect(response.status).toBe(200)
          expect(cropped).toMatchObject({ height: 600, width: 800 })
          expect(cropped._transforms.crop).toEqual({ height: 600, width: 800, x: 0, y: 0 })

          const croppedFile = sharp(path.join(dirname, './crop-only', cropped.filename)).rotate()
          const { autoOrient } = await croppedFile.metadata()
          const { channels } = await croppedFile.stats()

          expect(autoOrient).toEqual({ height: 600, width: 800 })
          // Only the red top half of the photo as it is shown is left
          expect(channels[0]!.mean).toBeGreaterThan(245)
          expect(channels[2]!.mean).toBeLessThan(10)
        } finally {
          await payload.delete({ id: doc.id, collection: 'crop-only', overrideAccess: true })
        }
      },
    )

    test('should crop a webp photo in its stored pixels, as the crop editor shows it', async ({
      payload,
      restClient,
    }) => {
      // Browsers show a WebP unturned, and the crop editor shows the stored original
      const data = await createTurnedPhoto({ format: 'webp', orientation: 6 })

      const doc = await payload.create({
        collection: 'crop-only',
        data: {},
        file: {
          name: `orientation-${randomUUID()}.webp`,
          data,
          mimetype: 'image/webp',
          size: data.length,
        },
        overrideAccess: true,
      })

      try {
        expect(doc.original).toMatchObject({ height: 800, width: 1200 })

        // The bottom half of the stored pixels
        const response = await restClient.PATCH(`/crop-only/${doc.id}`, {
          body: JSON.stringify({}),
          query: {
            uploadEdits: {
              crop: { height: 50, unit: '%', width: 100, x: 0, y: 50 },
              heightInPixels: 400,
              widthInPixels: 1200,
            },
          },
        })
        const { doc: cropped } = await response.json()

        expect(response.status).toBe(200)
        expect(cropped._transforms.crop).toEqual({ height: 400, width: 1200, x: 0, y: 400 })
        expect(cropped).toMatchObject({ height: 400, width: 1200 })

        // The stored left half (red) is still on the left
        const croppedPath = path.join(dirname, './crop-only', cropped.filename)
        // `stats()` reads the whole input, so the left half is cut out to a buffer first
        const leftHalf = await sharp(croppedPath)
          .extract({ height: 400, left: 0, top: 0, width: 600 })
          .toBuffer()
        const { channels } = await sharp(leftHalf).stats()

        expect(channels[0]!.mean).toBeGreaterThan(245)
        expect(channels[2]!.mean).toBeLessThan(10)
      } finally {
        await payload.delete({ id: doc.id, collection: 'crop-only', overrideAccess: true })
      }
    })

    test('should save the displayed size of a photo uploaded to a temp file', async ({
      payload,
      restClient,
    }) => {
      const data = await createTurnedPhoto({ format: 'jpeg', orientation: 6 })
      const file = new File([new Uint8Array(data)], `orientation-${randomUUID()}.jpg`, {
        type: 'image/jpeg',
      })
      const formData = new FormData()
      formData.append('file', file)

      const uploadConfig = payload.config.upload
      const originalUseTempFiles = uploadConfig.useTempFiles
      uploadConfig.useTempFiles = true

      let docID: number | string | undefined

      try {
        const response = await restClient.POST('/crop-only', { body: formData, file })
        const { doc } = await response.json()
        docID = doc?.id

        expect(response.status).toBe(201)
        expect(doc).toMatchObject({ height: 1200, width: 800 })
      } finally {
        uploadConfig.useTempFiles = originalUseTempFiles

        if (docID !== undefined) {
          await payload.delete({ id: docID, collection: 'crop-only', overrideAccess: true })
        }
      }
    })

    test('should measure the stored original when cropping a doc saved with its unturned size', async ({
      payload,
      restClient,
    }) => {
      const data = await createTurnedPhoto({ format: 'jpeg', orientation: 6 })

      const doc = await payload.create({
        collection: 'crop-only',
        data: {},
        file: {
          name: `orientation-${randomUUID()}.jpg`,
          data,
          mimetype: 'image/jpeg',
          size: data.length,
        },
        overrideAccess: true,
      })

      try {
        // A doc saved before sizes followed the EXIF orientation has the stored pixel size
        // `url` is added on read, so it is not written back
        const { url: _url, ...storedOriginal } = doc.original ?? {}
        await payload.db.updateOne({
          id: doc.id,
          collection: 'crop-only',
          data: {
            height: 800,
            original: { ...storedOriginal, height: 800, width: 1200 },
            width: 1200,
          },
        })

        // An API client sends the bottom half of the photo as it is shown
        const response = await restClient.PATCH(`/crop-only/${doc.id}`, {
          body: JSON.stringify({
            _transforms: { crop: { height: 600, width: 800, x: 0, y: 600 } },
          }),
        })
        const { doc: cropped } = await response.json()

        expect(response.status).toBe(200)
        expect(cropped._transforms.crop).toEqual({ height: 600, width: 800, x: 0, y: 600 })
        expect(cropped.original).toMatchObject({ height: 1200, width: 800 })

        const croppedFile = sharp(path.join(dirname, './crop-only', cropped.filename)).rotate()
        const { channels } = await croppedFile.stats()

        expect((await croppedFile.metadata()).autoOrient).toEqual({ height: 600, width: 800 })
        // Only the blue bottom half is left
        expect(channels[0]!.mean).toBeLessThan(10)
        expect(channels[2]!.mean).toBeGreaterThan(245)
      } finally {
        await payload.delete({ id: doc.id, collection: 'crop-only', overrideAccess: true })
      }
    })

    test('should save a doc that sends back its unchanged crop saved with the unturned size', async ({
      payload,
    }) => {
      const data = await createTurnedPhoto({ format: 'jpeg', orientation: 6 })

      const doc = await payload.create({
        collection: 'crop-only',
        data: {},
        file: {
          name: `orientation-${randomUUID()}.jpg`,
          data,
          mimetype: 'image/jpeg',
          size: data.length,
        },
        overrideAccess: true,
      })

      try {
        // A doc saved before sizes followed the EXIF orientation, with a crop in those pixels
        const oldCrop = { height: 400, width: 1200, x: 0, y: 0 }
        // `url` is added on read, so it is not written back
        const { url: _url, ...storedOriginal } = doc.original ?? {}
        await payload.db.updateOne({
          id: doc.id,
          collection: 'crop-only',
          data: {
            _transforms: { crop: oldCrop },
            height: 800,
            original: { ...storedOriginal, height: 800, width: 1200 },
            width: 1200,
          },
        })

        const updated = await payload.update({
          id: doc.id,
          collection: 'crop-only',
          data: { _transforms: { crop: oldCrop } },
          overrideAccess: true,
        })

        expect(updated._transforms?.crop).toEqual(oldCrop)
      } finally {
        await payload.delete({ id: doc.id, collection: 'crop-only', overrideAccess: true })
      }
    })

    test('should enlarge images if resize options `withoutEnlargement` is set to false', async ({
      payload,
    }) => {
      const small = await getFileByPath(path.resolve(dirname, './small.png'))

      const result = await payload.create({
        collection: enlargeSlug,
        data: {},
        file: small,
        overrideAccess: true,
      })

      expect(result).toBeTruthy()

      const { variants } = result
      const expectedPath = path.join(dirname, './media/enlarge')
      const sourceName = path.parse(result.filename!).name

      // Check for files
      expect(await fileExists(path.join(expectedPath, result.filename!))).toBe(true)
      expect(await fileExists(path.join(expectedPath, variants.resizedLarger.filename))).toBe(true)
      expect(await fileExists(path.join(expectedPath, variants.resizedSmaller.filename))).toBe(true)
      expect(await fileExists(path.join(expectedPath, variants.accidentalSameSize.filename))).toBe(
        true,
      )
      expect(
        await fileExists(path.join(expectedPath, variants.sameSizeWithNewFormat.filename)),
      ).toBe(true)

      // Check api response
      expect(variants.sameSizeWithNewFormat.mimeType).toBe('image/jpeg')
      expect(variants.sameSizeWithNewFormat.filename).toBe(`${sourceName}-320x80.jpg`)

      expect(variants.resizedLarger.mimeType).toBe('image/png')
      expect(variants.resizedLarger.filename).toBe(`${sourceName}-640x480.png`)

      expect(variants.resizedSmaller.mimeType).toBe('image/png')
      expect(variants.resizedSmaller.filename).toBe(`${sourceName}-180x50.png`)

      expect(variants.accidentalSameSize.mimeType).toBe('image/png')
      expect(variants.accidentalSameSize.filename).toBe(`${sourceName}-320x80.png`)

      await payload.delete({
        id: result.id,
        collection: enlargeSlug,
        overrideAccess: true,
      })
    })

    // This test makes sure that the image resizing is not prevented if only one dimension is larger (due to payload preventing enlargement by default)
    test('should resize images if one desired dimension is smaller and the other is larger', async ({
      payload,
    }) => {
      const small = await getFileByPath(path.resolve(dirname, './small.png'))

      const result = await payload.create({
        collection: enlargeSlug,
        data: {},
        file: small,
        overrideAccess: true,
      })

      expect(result).toBeTruthy()

      const { variants } = result
      const expectedPath = path.join(dirname, './media/enlarge')
      const sourceName = path.parse(result.filename!).name

      // Check for files
      expect(
        await fileExists(path.join(expectedPath, variants.widthLowerHeightLarger.filename)),
      ).toBe(true)
      // Check api response
      expect(variants.widthLowerHeightLarger.mimeType).toBe('image/png')
      expect(variants.widthLowerHeightLarger.filename).toBe(`${sourceName}-300x300.png`)
      await payload.delete({
        id: result.id,
        collection: enlargeSlug,
        overrideAccess: true,
      })
    })

    test('should not reduce images if resize options `withoutReduction` is set to true', async ({
      payload,
    }) => {
      const small = await getFileByPath(path.resolve(dirname, './small.png'))

      const result = await payload.create({
        collection: reduceSlug,
        data: {},
        file: small,
        overrideAccess: true,
      })

      expect(result).toBeTruthy()

      const { variants } = result
      const expectedPath = path.join(dirname, './media/reduce')
      const sourceName = path.parse(result.filename!).name

      // Check for files
      expect(await fileExists(path.join(expectedPath, result.filename!))).toBe(true)
      expect(await fileExists(path.join(expectedPath, `${sourceName}-640x480.png`))).toBe(false)
      expect(await fileExists(path.join(expectedPath, `${sourceName}-180x50.png`))).toBe(false)
      expect(await fileExists(path.join(expectedPath, variants.accidentalSameSize.filename))).toBe(
        true,
      )
      expect(
        await fileExists(path.join(expectedPath, variants.sameSizeWithNewFormat.filename)),
      ).toBe(true)

      // Check api response
      expect(variants.sameSizeWithNewFormat.mimeType).toBe('image/jpeg')
      expect(variants.sameSizeWithNewFormat.filename).toBe(`${sourceName}-320x80.jpg`)

      expect(variants.resizedLarger.mimeType).toBeNull()
      expect(variants.resizedLarger.filename).toBeNull()

      expect(variants.accidentalSameSize.mimeType).toBe('image/png')
      expect(variants.resizedSmaller.filename).toBe(`${sourceName}-320x80.png`)

      expect(variants.accidentalSameSize.mimeType).toBe('image/png')
      expect(variants.accidentalSameSize.filename).toBe(`${sourceName}-320x80.png`)

      await payload.delete({ id: result.id, collection: reduceSlug, overrideAccess: true })
    })

    test('should not enlarge image if `withoutEnlargement` is set to undefined and width or height is undefined when imageSizes are larger than the uploaded image', async ({
      payload,
    }) => {
      const small = await getFileByPath(path.resolve(dirname, './small.png'))

      const result = await payload.create({
        collection: enlargeSlug,
        data: {},
        file: small,
        overrideAccess: true,
      })

      expect(result).toBeTruthy()

      const { variants } = result

      expect(variants.undefinedHeightWithoutEnlargement).toMatchObject({
        filename: null,
        filesize: null,
        height: null,
        mimeType: null,
        url: null,
        width: null,
      })

      await payload.delete({
        id: result.id,
        collection: enlargeSlug,
        overrideAccess: true,
      })
    })

    // A wrong per-frame divisor on the 44-frame, 200x200 animated.webp would report the frame
    // stack's height or fail the resize, so exact single-frame dimensions prove both paths.
    test('should report single-frame dimensions for an animated image and its variants', async ({
      payload,
    }) => {
      const doc = await payload.create({
        collection: animatedTypeMedia as CollectionSlug,
        data: { focalX: 80, focalY: 50 },
        filePath: path.resolve(dirname, './animated.webp'),
        overrideAccess: true,
      })

      expect(doc).toMatchObject({
        height: 200,
        variants: {
          focalCrop: { height: 150, width: 300 },
          squareSmall: { height: 480, width: 480 },
        },
        width: 200,
      })
    })
  })

  test.describe('Required Files', () => {
    test('should allow file to be optional if filesRequiredOnCreate is false', async ({
      payload,
    }) => {
      const successfulCreate = await payload.create({
        collection: 'optional-file',
        data: {},
        overrideAccess: true,
      })

      expect(successfulCreate.id).toBeDefined()
    })

    test('should throw an error if no file and filesRequiredOnCreate is true', async ({
      payload,
    }) => {
      await expect(async () =>
        payload.create({
          collection: 'required-file',
          data: {},
          overrideAccess: true,
        }),
      ).rejects.toThrow(
        expect.objectContaining({
          name: 'MissingFile',
          message: 'No files were uploaded.',
        }),
      )
    })
    test('should throw an error if no file and filesRequiredOnCreate is not defined', async ({
      payload,
    }) => {
      await expect(async () =>
        payload.create({
          collection: mediaSlug,
          data: {},
          overrideAccess: true,
        }),
      ).rejects.toThrow(
        expect.objectContaining({
          name: 'MissingFile',
          message: 'No files were uploaded.',
        }),
      )
    })
  })

  test.describe('Duplicate', () => {
    test('should duplicate upload collection doc', async ({ payload }) => {
      const filePath = path.resolve(dirname, './image.png')
      const file = await getFileByPath(filePath)
      file.name = 'file-to-duplicate.png'

      const mediaDoc = await payload.create({
        collection: 'media',
        data: {},
        file,
        overrideAccess: true,
      })

      expect(mediaDoc).toBeDefined()

      const duplicatedDoc = await payload.duplicate({
        id: mediaDoc.id,
        collection: 'media',
        overrideAccess: true,
      })

      const expectedPath = path.join(dirname, './media')

      expect(await fileExists(path.join(expectedPath, duplicatedDoc.filename))).toBe(true)

      await payload.delete({ id: mediaDoc.id, collection: 'media', overrideAccess: true })
      await payload.delete({ id: duplicatedDoc.id, collection: 'media', overrideAccess: true })
    })

    test('should not leak req.file between sequential duplicate() calls on a shared req', async ({
      payload,
    }) => {
      const filePath1 = path.resolve(dirname, './image.png')
      const file1 = await getFileByPath(filePath1)
      file1.name = 'alpha-leak-test.png'

      const filePath2 = path.resolve(dirname, './small.png')
      const file2 = await getFileByPath(filePath2)
      file2.name = 'bravo-leak-test.png'

      const doc1 = await payload.create({
        collection: mediaSlug,
        data: {},
        file: file1,
        overrideAccess: true,
      })

      const doc2 = await payload.create({
        collection: mediaSlug,
        data: {},
        file: file2,
        overrideAccess: true,
      })

      // Use a shared req object to simulate batch operations within a transaction
      const req = {} as PayloadRequest

      const dup1 = await payload.duplicate({
        id: doc1.id,
        collection: mediaSlug,
        overrideAccess: true,
        req,
      })

      const dup2 = await payload.duplicate({
        id: doc2.id,
        collection: mediaSlug,
        overrideAccess: true,
        req,
      })

      // dup1 should derive from alpha-leak-test.png
      expect(dup1.filename).toContain('alpha-leak-test')
      // dup2 should derive from bravo-leak-test.png, NOT alpha-leak-test.png
      expect(dup2.filename).toContain('bravo-leak-test')

      // Clean up created docs
      await payload.delete({ id: doc1.id, collection: mediaSlug, overrideAccess: true })
      await payload.delete({ id: doc2.id, collection: mediaSlug, overrideAccess: true })
      await payload.delete({ id: dup1.id, collection: mediaSlug, overrideAccess: true })
      await payload.delete({ id: dup2.id, collection: mediaSlug, overrideAccess: true })
    })
  })

  test.describe('serverURL handling', () => {
    test('should store relative URLs in database even when serverURL is set', async ({
      payload,
    }) => {
      // Temporarily set serverURL for this test
      const originalServerURL = payload.config.serverURL
      payload.config.serverURL = 'http://local-images:3000'

      try {
        const filePath = path.resolve(dirname, './image.png')
        const file = await getFileByPath(filePath)
        expect(file).toBeDefined()
        file!.name = 'serverurl-test.png'

        // Create an upload
        const mediaDoc = await payload.create({
          collection: mediaSlug,
          data: {},
          file,
          overrideAccess: true,
        })

        expect(mediaDoc).toBeDefined()
        expect(mediaDoc.url).toBeDefined()

        // payload.find should return full URLs with serverURL prefix (through afterRead hooks)
        expect(mediaDoc.url).toContain('http://local-images:3000')
        expect(mediaDoc.variants?.tablet?.url).toContain('http://local-images:3000')
        expect(mediaDoc.variants?.icon?.url).toContain('http://local-images:3000')

        // Direct database query should return relative URLs (no hooks applied)
        const dbDoc = (await payload.db.findOne({
          collection: mediaSlug,
          where: {
            id: {
              equals: mediaDoc.id,
            },
          },
        })) as unknown as Media

        expect(dbDoc).toBeDefined()
        expect(dbDoc.url).toBeDefined()
        expect(dbDoc.url).not.toContain('http://local-images:3000')
        expect(dbDoc.url).toMatch(/^\/api\/media\/file\//)

        // Check that size URLs are also relative in the database
        expect(dbDoc.variants?.tablet?.url).toBeDefined()
        expect(dbDoc.variants?.tablet?.url).not.toContain('http://local-images:3000')
        expect(dbDoc.variants?.tablet?.url).toMatch(/^\/api\/media\/file\//)

        expect(dbDoc.variants?.icon?.url).toBeDefined()
        expect(dbDoc.variants?.icon?.url).not.toContain('http://local-images:3000')
        expect(dbDoc.variants?.icon?.url).toMatch(/^\/api\/media\/file\//)

        await payload.delete({ id: mediaDoc.id, collection: mediaSlug, overrideAccess: true })
      } finally {
        // Restore original serverURL
        payload.config.serverURL = originalServerURL
      }
    })

    test('should strip serverURL when duplicating an upload with serverURL set', async ({
      payload,
    }) => {
      // Temporarily set serverURL for this test
      const originalServerURL = payload.config.serverURL
      payload.config.serverURL = 'http://local-images:3000'

      try {
        const filePath = path.resolve(dirname, './image.png')
        const file = await getFileByPath(filePath)
        expect(file).toBeDefined()
        file!.name = 'duplicate-serverurl-test.png'

        // Create an upload
        const mediaDoc = await payload.create({
          collection: mediaSlug,
          data: {},
          file,
          overrideAccess: true,
        })

        expect(mediaDoc).toBeDefined()

        // Duplicate the upload (this will pass full URLs from afterRead hooks)
        const duplicatedDoc = await payload.duplicate({
          id: mediaDoc.id,
          collection: mediaSlug,
          overrideAccess: true,
        })

        expect(duplicatedDoc).toBeDefined()
        expect(duplicatedDoc.id).not.toEqual(mediaDoc.id)

        // Check that the duplicated file exists
        const expectedPath = path.join(dirname, './media')
        expect(duplicatedDoc.filename).toBeDefined()
        expect(await fileExists(path.join(expectedPath, duplicatedDoc.filename!))).toBe(true)

        // Direct database query on duplicated doc should return relative URLs
        const dbDoc = (await payload.db.findOne({
          collection: mediaSlug,
          where: {
            id: {
              equals: duplicatedDoc.id,
            },
          },
        })) as unknown as Media

        expect(dbDoc).toBeDefined()
        expect(dbDoc.url).toBeDefined()
        expect(dbDoc.url).not.toContain('http://local-images:3000')
        expect(dbDoc.url).toMatch(/^\/api\/media\/file\//)

        // Check that size URLs are also relative in the database
        expect(dbDoc.variants?.tablet?.url).toBeDefined()
        expect(dbDoc.variants?.tablet?.url).not.toContain('http://local-images:3000')
        expect(dbDoc.variants?.tablet?.url).toMatch(/^\/api\/media\/file\//)

        await payload.delete({ id: mediaDoc.id, collection: mediaSlug, overrideAccess: true })
        await payload.delete({ id: duplicatedDoc.id, collection: mediaSlug, overrideAccess: true })
      } finally {
        // Restore original serverURL
        payload.config.serverURL = originalServerURL
      }
    })

    test('should strip serverURL when updating an upload with serverURL set', async ({
      payload,
    }) => {
      // Temporarily set serverURL for this test
      const originalServerURL = payload.config.serverURL
      payload.config.serverURL = 'http://local-images:3000'

      try {
        const filePath = path.resolve(dirname, './image.png')
        const file = await getFileByPath(filePath)
        expect(file).toBeDefined()
        file!.name = 'update-serverurl-test.png'

        // Create an upload
        const mediaDoc = await payload.create({
          collection: mediaSlug,
          data: {},
          file,
          overrideAccess: true,
        })

        expect(mediaDoc).toBeDefined()

        // Update the upload (changing focal point triggers a re-upload)
        const updatedDoc = await payload.update({
          id: mediaDoc.id,
          collection: mediaSlug,
          data: {
            focalX: 75,
            focalY: 25,
          },
          overrideAccess: true,
        })

        expect(updatedDoc).toBeDefined()
        expect(updatedDoc.focalX).toEqual(75)
        expect(updatedDoc.focalY).toEqual(25)

        // Direct database query on updated doc should return relative URLs
        const dbDoc = (await payload.db.findOne({
          collection: mediaSlug,
          where: {
            id: {
              equals: updatedDoc.id,
            },
          },
        })) as unknown as Media

        expect(dbDoc).toBeDefined()
        expect(dbDoc.url).toBeDefined()
        expect(dbDoc.url).not.toContain('http://local-images:3000')
        expect(dbDoc.url).toMatch(/^\/api\/media\/file\//)

        // Check that size URLs are also relative in the database
        expect(dbDoc.variants?.tablet?.url).toBeDefined()
        expect(dbDoc.variants?.tablet?.url).not.toContain('http://local-images:3000')
        expect(dbDoc.variants?.tablet?.url).toMatch(/^\/api\/media\/file\//)

        await payload.delete({ id: mediaDoc.id, collection: mediaSlug, overrideAccess: true })
      } finally {
        // Restore original serverURL
        payload.config.serverURL = originalServerURL
      }
    })
  })

  test.describe('HTTP Range Requests', () => {
    let uploadedDoc: Media
    let uploadedFilename: string
    let fileSize: number

    test.beforeAll(async ({ payloadInstance: payload }) => {
      // Upload a test file for range request testing
      const filePath = path.join(dirname, './audio.mp3')
      const file = await getFileByPath(filePath)

      uploadedDoc = await payload.create({
        collection: mediaSlug,
        data: {},
        file,
        overrideAccess: true,
      })

      uploadedFilename = uploadedDoc.filename
      const stats = await stat(filePath)
      fileSize = stats.size
    })

    test('should return Accept-Ranges header on full file request', async ({ restClient }) => {
      const response = await restClient.GET(`/${mediaSlug}/file/${uploadedFilename}`)

      expect(response.status).toBe(200)
      expect(response.headers.get('Accept-Ranges')).toBe('bytes')
      expect(response.headers.get('Content-Length')).toBe(String(fileSize))
    })

    test('should handle range request with single byte range', async ({ restClient }) => {
      const response = await restClient.GET(`/${mediaSlug}/file/${uploadedFilename}`, {
        headers: { Range: 'bytes=0-1023' },
      })

      expect(response.status).toBe(206)
      expect(response.headers.get('Content-Range')).toBe(`bytes 0-1023/${fileSize}`)
      expect(response.headers.get('Content-Length')).toBe('1024')
      expect(response.headers.get('Accept-Ranges')).toBe('bytes')

      const arrayBuffer = await response.arrayBuffer()
      expect(arrayBuffer.byteLength).toBe(1024)
    })

    test('should handle range request with open-ended range', async ({ restClient }) => {
      const response = await restClient.GET(`/${mediaSlug}/file/${uploadedFilename}`, {
        headers: { Range: 'bytes=1024-' },
      })

      expect(response.status).toBe(206)
      expect(response.headers.get('Content-Range')).toBe(`bytes 1024-${fileSize - 1}/${fileSize}`)
      expect(response.headers.get('Content-Length')).toBe(String(fileSize - 1024))

      const arrayBuffer = await response.arrayBuffer()
      expect(arrayBuffer.byteLength).toBe(fileSize - 1024)
    })

    test('should handle range request for suffix bytes', async ({ restClient }) => {
      const response = await restClient.GET(`/${mediaSlug}/file/${uploadedFilename}`, {
        headers: { Range: 'bytes=-512' },
      })

      expect(response.status).toBe(206)
      expect(response.headers.get('Content-Range')).toBe(
        `bytes ${fileSize - 512}-${fileSize - 1}/${fileSize}`,
      )
      expect(response.headers.get('Content-Length')).toBe('512')

      const arrayBuffer = await response.arrayBuffer()
      expect(arrayBuffer.byteLength).toBe(512)
    })

    test('should return 416 for invalid range (start > file size)', async ({ restClient }) => {
      const response = await restClient.GET(`/${mediaSlug}/file/${uploadedFilename}`, {
        headers: { Range: `bytes=${fileSize + 1000}-` },
      })

      expect(response.status).toBe(416)
      expect(response.headers.get('Content-Range')).toBe(`bytes */${fileSize}`)
    })

    test('should handle multi-range requests by returning first range', async ({ restClient }) => {
      const response = await restClient.GET(`/${mediaSlug}/file/${uploadedFilename}`, {
        headers: { Range: 'bytes=0-1023,2048-3071' },
      })

      expect(response.status).toBe(206)
      expect(response.headers.get('Content-Range')).toBe(`bytes 0-1023/${fileSize}`)
      expect(response.headers.get('Content-Length')).toBe('1024')

      const arrayBuffer = await response.arrayBuffer()
      expect(arrayBuffer.byteLength).toBe(1024)
    })

    test('should handle range at end of file', async ({ restClient }) => {
      const lastByte = fileSize - 1
      const response = await restClient.GET(`/${mediaSlug}/file/${uploadedFilename}`, {
        headers: { Range: `bytes=${lastByte}-${lastByte}` },
      })

      expect(response.status).toBe(206)
      expect(response.headers.get('Content-Range')).toBe(
        `bytes ${lastByte}-${lastByte}/${fileSize}`,
      )
      expect(response.headers.get('Content-Length')).toBe('1')

      const arrayBuffer = await response.arrayBuffer()
      expect(arrayBuffer.byteLength).toBe(1)
    })
  })

  test.describe('Upload content responses', () => {
    let svgDoc: Media
    const docIDs: (number | string)[] = []

    test.afterAll(async ({ payloadInstance }) => {
      for (const id of docIDs) {
        try {
          await payloadInstance.delete({
            id,
            collection: noRestrictFileTypesSlug,
            overrideAccess: true,
          })
        } catch {
          // ignore
        }
      }
    })

    test('should serve SVG files with a restrictive content policy', async ({
      payload,
      restClient,
    }) => {
      const filePath = path.resolve(dirname, './image.svg')
      const file = await getFileByPath(filePath)

      svgDoc = (await payload.create({
        collection: noRestrictFileTypesSlug as CollectionSlug,
        data: {},
        file,
        overrideAccess: true,
      })) as unknown as Media

      docIDs.push(svgDoc.id)

      const response = await restClient.GET(`/${noRestrictFileTypesSlug}/file/${svgDoc.filename}`)

      expect(response.status).toBe(200)

      const cspHeader = response.headers.get('Content-Security-Policy')
      expect(cspHeader).toBe("script-src 'none'; frame-src 'none'; object-src 'none'")
    })

    test('should serve all SVG files with CSP headers regardless of content', async ({
      payload,
      restClient,
    }) => {
      const filePath = path.resolve(dirname, './image.svg')
      const file = await getFileByPath(filePath)

      const safeDoc = (await payload.create({
        collection: svgOnlySlug as CollectionSlug,
        data: {},
        file,
        overrideAccess: true,
      })) as unknown as Media

      docIDs.push(safeDoc.id)

      const response = await restClient.GET(`/${svgOnlySlug}/file/${safeDoc.filename}`)

      expect(response.status).toBe(200)

      const cspHeader = response.headers.get('Content-Security-Policy')
      expect(cspHeader).toBe("script-src 'none'; frame-src 'none'; object-src 'none'")
    })

    test('should serve XML files with a restrictive content policy', async ({
      payload,
      restClient,
    }) => {
      const data = Buffer.from(
        '<?xml version="1.0"?><?xml-stylesheet type="text/xsl" href="/api/media/file/theme.xsl"?><document><title>Reference</title></document>',
      )
      const xmlDoc = (await payload.create({
        collection: noRestrictFileTypesSlug as CollectionSlug,
        data: {},
        file: {
          name: 'reference.xml',
          data,
          mimetype: 'application/xml',
          size: data.length,
        },
        overrideAccess: true,
      })) as unknown as Media

      docIDs.push(xmlDoc.id)

      const response = await restClient.GET(`/${noRestrictFileTypesSlug}/file/${xmlDoc.filename}`)

      expect(response.status).toBe(200)
      expect(response.headers.get('Content-Type')).toContain('application/xml')
      expect(response.headers.get('Content-Security-Policy')).toBe(
        "script-src 'none'; frame-src 'none'; object-src 'none'",
      )
    })
  })

  test.describe('External File Upload - Redirect Blocking', () => {
    const validPNG = Buffer.from(
      '89504e470d0a1a0a0000000d494844520000000100000001' +
        '0806000000ifad8300000010494441541865000000018001' +
        'ffa500051f37dbba0000000049454e44ae426082',
      'hex',
    )

    const startServer = async (server: ReturnType<typeof createServer>): Promise<number> => {
      return new Promise<number>((resolve) => {
        server.listen(0, '0.0.0.0', () => {
          resolve((server.address() as AddressInfo).port)
        })
      })
    }

    test('should block malicious redirect', async ({ payload }) => {
      const internalServer = createServer((req, res) => {
        res.writeHead(200, { 'Content-Type': 'text/plain' })
        res.end('SECRET_CREDENTIALS')
      })

      const internalServerPort = await startServer(internalServer)

      const attackerServer = createServer((req, res) => {
        res.writeHead(302, {
          Location: `http://127.0.0.1:${internalServerPort}/secret`,
        })
        res.end()
      })

      const attackerServerPort = await startServer(attackerServer)

      try {
        await expect(
          payload.create({
            collection: mediaSlug,
            data: {
              filename: 'malicious.jpg',
              url: `http://127.0.0.1:${attackerServerPort}/image.jpg`,
            },
            overrideAccess: true,
          }),
        ).rejects.toThrow()
      } finally {
        attackerServer.close()
        internalServer.close()
      }
    })

    test('should allow legitimate redirects within allowlist', async ({ payload }) => {
      const edgeServer = createServer((req, res) => {
        res.writeHead(200, {
          'Content-Length': validPNG.length.toString(),
          'Content-Type': 'image/png',
        })
        res.end(validPNG)
      })

      const edgeServerPort = await startServer(edgeServer)

      const cdnServer = createServer((req, res) => {
        res.writeHead(302, { Location: `http://127.0.0.1:${edgeServerPort}/image.png` })
        res.end()
      })

      const cdnServerPort = await startServer(cdnServer)

      try {
        const doc = await payload.create({
          collection: allowListMediaSlug,
          data: {
            filename: 'cdn-image.png',
            url: `http://127.0.0.1:${cdnServerPort}/image.png`,
          },
          overrideAccess: true,
        })

        expect(doc.filename).toBe('cdn-image.png')
        expect(doc.mimeType).toBe('image/png')
      } finally {
        cdnServer.close()
        edgeServer.close()
      }
    })

    test('should enforce allowList on redirect targets', async ({ payload }) => {
      const redirectServer = createServer((req, res) => {
        // Redirect to a host that is NOT on the allowList
        res.writeHead(302, { Location: 'http://192.168.99.99/file.png' })
        res.end()
      })

      const redirectServerPort = await startServer(redirectServer)

      try {
        await expect(
          payload.create({
            collection: allowListMediaSlug,
            data: {
              filename: 'redirect-test.png',
              url: `http://127.0.0.1:${redirectServerPort}/image.png`,
            },
            overrideAccess: true,
          }),
        ).rejects.toThrow()
      } finally {
        redirectServer.close()
      }
    })

    test('should not allow infinite redirect loops', async ({ payload }) => {
      // eslint-disable-next-line prefer-const
      let redirectServerPort: number

      const redirectServer = createServer((req, res) => {
        res.writeHead(302, { Location: `http://127.0.0.1:${redirectServerPort}/loop` })
        res.end()
      })

      redirectServerPort = await startServer(redirectServer)

      try {
        await expect(
          payload.create({
            collection: allowListMediaSlug,
            data: {
              filename: 'loop.png',
              url: `http://127.0.0.1:${redirectServerPort}/loop`,
            },
            overrideAccess: true,
          }),
        ).rejects.toThrow(/Too many redirects/)
      } finally {
        redirectServer.close()
      }
    })
  })

  test.describe('paste-url endpoint', () => {
    test('should accept cookie auth from a same-origin request', async ({ restClient }) => {
      const sourceServer = createServer((_req, res) => res.end('file contents'))

      await new Promise<void>((resolve) => sourceServer.listen(0, '127.0.0.1', resolve))

      try {
        const response = await restClient.GET(`/${allowListMediaSlug}/paste-url`, {
          auth: false,
          headers: {
            Cookie: `payload-token=${token}`,
            'Sec-Fetch-Site': 'same-origin',
          },
          query: {
            src: `http://127.0.0.1:${(sourceServer.address() as AddressInfo).port}/file.txt`,
          },
        })

        expect(response.status).toBe(200)
        expect(await response.text()).toBe('file contents')
      } finally {
        await new Promise<void>((resolve, reject) => {
          sourceServer.close((error) => (error ? reject(error) : resolve()))
        })
      }
    })

    for (const destination of ['document', 'iframe']) {
      test(`should reject cookie auth from a cross-site ${destination} navigation`, async ({
        restClient,
      }) => {
        const response = await restClient.GET(`/${allowListMediaSlug}/paste-url`, {
          auth: false,
          headers: {
            Cookie: `payload-token=${token}`,
            'Sec-Fetch-Dest': destination,
            'Sec-Fetch-Mode': 'navigate',
            'Sec-Fetch-Site': 'cross-site',
          },
          query: { src: 'http://other.example.com/file.png' },
        })

        expect(response.status).toBe(403)
      })
    }

    test('should return 400 when pasteURL is not configured', async ({ restClient }) => {
      const response = await restClient.GET(`/${mediaSlug}/paste-url`, {
        query: { src: 'http://example.com/file.png' },
      })
      expect(response.status).toBe(400)
    })

    test('should return 400 when pasteURL is disabled', async ({ restClient }) => {
      const response = await restClient.GET(`/${focalNoSizesSlug}/paste-url`, {
        query: { src: 'http://example.com/file.png' },
      })
      expect(response.status).toBe(400)
    })

    test('should reject requests to non-public addresses', async ({ restClient }) => {
      const response = await restClient.GET(`/${allowListMediaSlug}/paste-url`, {
        query: { src: 'http://127.0.0.1/file.png' },
      })
      expect(response.status).toBe(500)
    })

    test('should validate resolved addresses', async ({ restClient }) => {
      const globalCachedFn = _internal_safeFetchGlobal.lookup

      // @ts-expect-error mock lookup
      _internal_safeFetchGlobal.lookup = (_hostname, _options, callback) => {
        callback(null, '127.0.0.1' as any, 4)
      }

      try {
        const response = await restClient.GET(`/${allowListMediaSlug}/paste-url`, {
          query: { src: 'http://localhost/file.png' },
        })
        expect(response.status).toBe(500)
      } finally {
        _internal_safeFetchGlobal.lookup = globalCachedFn
      }
    })

    test('should reject URLs not matching the allowList', async ({ restClient }) => {
      const response = await restClient.GET(`/${allowListMediaSlug}/paste-url`, {
        query: { src: 'http://other.example.com/file.png' },
      })
      expect(response.status).toBe(400)
    })

    test('should require authentication', async ({ restClient }) => {
      const response = await restClient.GET(`/${allowListMediaSlug}/paste-url`, {
        auth: false,
        query: { src: 'http://127.0.0.1/file.png' },
      })
      expect(response.status).toBe(403)
    })

    test('should require a src query parameter', async ({ restClient }) => {
      const response = await restClient.GET(`/${allowListMediaSlug}/paste-url`)
      expect(response.status).toBeGreaterThanOrEqual(400)
    })
  })

  test.describe('tempFileDir', () => {
    test.each([
      { description: 'absolute path like /tmp', dir: '/tmp', expectedPrefix: '/tmp' },
      { description: 'relative path', dir: 'tmp', expectedPrefix: path.join(process.cwd(), 'tmp') },
    ])(
      'creates temp files in correct location for $description',
      async ({ dir, expectedPrefix }) => {
        const handler = tempFileHandler({ tempFileDir: dir }, 'field', 'file.png')
        const filePath = handler.getFilePath()

        expect(filePath.startsWith(expectedPrefix)).toBe(true)
        await handler.cleanup()
      },
    )
  })

  test.describe('prefix query parameter', () => {
    const docIDs: (number | string)[] = []

    test.afterEach(async ({ payload }) => {
      for (const id of docIDs) {
        try {
          await payload.delete({ id, collection: prefixMediaSlug, overrideAccess: true })
        } catch {
          // noop — file may already have been deleted
        }
      }
      docIDs.length = 0
    })

    test('should return 200 when the prefix query param matches the stored document prefix', async ({
      payload,
      restClient,
    }) => {
      const filePath = path.resolve(dirname, './image.png')
      const file = await getFileByPath(filePath)

      const doc = await payload.create({
        collection: prefixMediaSlug,
        data: { prefix: 'abc123' },
        file,
        overrideAccess: true,
      })

      docIDs.push(doc.id)

      const response = await restClient.GET(
        `/${prefixMediaSlug}/file/${doc.filename}?prefix=abc123`,
      )

      expect(response.status).toBe(200)
    })

    test('should return 403 when the prefix query param does not match the stored document prefix', async ({
      payload,
      restClient,
    }) => {
      const filePath = path.resolve(dirname, './image.png')
      const file = await getFileByPath(filePath)

      const doc = await payload.create({
        collection: prefixMediaSlug,
        data: { prefix: 'abc123' },
        file,
        overrideAccess: true,
      })

      docIDs.push(doc.id)

      const response = await restClient.GET(
        `/${prefixMediaSlug}/file/${doc.filename}?prefix=wrongprefix`,
      )

      expect(response.status).toBe(403)
    })

    test('should return 200 without prefix param for documents that have no prefix (backward compatibility)', async ({
      payload,
      restClient,
    }) => {
      const filePath = path.resolve(dirname, './image.png')
      const file = await getFileByPath(filePath)

      const doc = await payload.create({
        collection: prefixMediaSlug,
        data: {},
        file,
        overrideAccess: true,
      })

      docIDs.push(doc.id)

      const response = await restClient.GET(`/${prefixMediaSlug}/file/${doc.filename}`)

      expect(response.status).toBe(200)
    })

    test('should return 403 when prefix param is provided but no document has a matching prefix', async ({
      payload,
      restClient,
    }) => {
      const filePath = path.resolve(dirname, './image.png')
      const file = await getFileByPath(filePath)

      const doc = await payload.create({
        collection: prefixMediaSlug,
        data: {},
        file,
        overrideAccess: true,
      })

      docIDs.push(doc.id)

      const response = await restClient.GET(
        `/${prefixMediaSlug}/file/${doc.filename}?prefix=nonexistent`,
      )

      expect(response.status).toBe(403)
    })
  })

  /**
   * `client-upload-temp-file` forces the `'full'` content requirement (see
   * getFileContentRequirement.ts), so every request against it fetches the file through
   * `getFileFromUploadInstructions` into its own temp file, regardless of the global
   * `useTempFiles` setting (see unlinkTempFiles.ts). These temp files live under `os.tmpdir()`
   * with a `payload-client-upload-` prefix - this is a regression test for those files leaking
   * on disk when something after the fetch (e.g. a `beforeChange` hook) makes the operation fail.
   */
  test.describe('client upload temp file cleanup', () => {
    const clientUploadImageSize = fs.statSync(path.resolve(dirname, './image.png')).size
    const createdIds: (number | string)[] = []

    test.afterEach(async ({ payload }) => {
      for (const id of createdIds) {
        await payload.delete({ id, collection: clientUploadTempFileSlug, overrideAccess: true })
      }
      createdIds.length = 0
    })

    const listClientUploadTempFiles = async (): Promise<Set<string>> => {
      const entries = await fs.promises.readdir(os.tmpdir()).catch(() => [] as string[])
      return new Set(entries.filter((name) => name.startsWith('payload-client-upload-')))
    }

    const clientUploadFormData = (overrides: Record<string, unknown> = {}) => {
      const formData = new FormData()
      if (Object.keys(overrides).length > 0) {
        formData.append('_payload', JSON.stringify(overrides))
      }
      formData.append(
        'file',
        JSON.stringify({
          filename: 'client-upload-temp-file.png',
          mimeType: 'image/png',
          size: clientUploadImageSize,
          uploadReference: { key: 'unused' },
        }),
      )
      return formData
    }

    test.for([false, true])(
      'streams client-uploaded files through Sharp and removes the temp file when useTempFiles is %s',
      async (useTempFiles, { payload, restClient }) => {
        const before = await listClientUploadTempFiles()
        const originalUseTempFiles = payload.config.upload.useTempFiles
        payload.config.upload.useTempFiles = useTempFiles
        const readFileSpy = vitest.spyOn(fs.promises, 'readFile')

        try {
          const response = await restClient.POST(`/${clientUploadTempFileSlug}`, {
            body: clientUploadFormData(),
          })
          expect(response.status).toBe(201)
          const { doc } = await response.json()
          createdIds.push(doc.id)

          expect(doc.variants.thumbnail).toMatchObject({ height: 50, width: 50 })
          expect(
            readFileSpy.mock.calls.some(([filePath]) =>
              typeof filePath === 'string'
                ? path.basename(filePath).startsWith('payload-client-upload-')
                : false,
            ),
          ).toBe(false)
          expect(await listClientUploadTempFiles()).toEqual(before)
        } finally {
          readFileSpy.mockRestore()
          payload.config.upload.useTempFiles = originalUseTempFiles
        }
      },
    )

    test('removes the temp file even when a beforeChange hook throws after the file was fetched', async ({
      restClient,
    }) => {
      const before = await listClientUploadTempFiles()

      const response = await restClient.POST(`/${clientUploadTempFileSlug}`, {
        body: clientUploadFormData({ shouldFail: true }),
      })
      expect(response.status).toBe(422)

      expect(await listClientUploadTempFiles()).toEqual(before)
    })
  })

  /**
   * When local storage is enabled and no image processing changes the bytes, generateFileData
   * copies straight from `file.tempFilePath` to its destination instead of reading the whole
   * file into memory (see generateFileData.ts). `mediaSlug` has no restrictions on non-image
   * mime types, so an audio file uploaded there skips all sharp processing and exercises that
   * copy against real disk I/O.
   */
  test.describe('temp file copy to local storage', () => {
    const createdDocuments: {
      collection: typeof fileAccessMediaSlug | typeof mediaSlug
      id: number | string
    }[] = []
    const tempFilesToClean: string[] = []

    test.afterEach(async ({ payload }) => {
      for (const { id, collection } of createdDocuments) {
        await payload.delete({ id, collection, overrideAccess: true })
      }
      createdDocuments.length = 0

      for (const tempFilePath of tempFilesToClean) {
        await fs.promises.rm(tempFilePath, { force: true })
      }
      tempFilesToClean.length = 0
    })

    test('copies the temp file to its destination instead of reading it into memory', async ({
      payload,
    }) => {
      const fileContents = Buffer.from(`fake-audio-bytes-${randomUUID()}`)
      const tempFilePath = path.join(os.tmpdir(), `payload-test-temp-file-${randomUUID()}.mp3`)
      await fs.promises.writeFile(tempFilePath, fileContents)
      tempFilesToClean.push(tempFilePath)

      // fs.promises is the same object `fs/promises` exports, so this observes the real calls
      // generateFileData.ts/uploadFiles.ts make - it doesn't replace their behavior.
      const copyFileSpy = vitest.spyOn(fs.promises, 'copyFile')
      const readFileSpy = vitest.spyOn(fs.promises, 'readFile')

      const doc = await payload.create({
        collection: mediaSlug,
        data: {},
        file: {
          name: `temp-file-copy-${randomUUID()}.mp3`,
          data: Buffer.alloc(0),
          mimetype: 'audio/mpeg',
          size: fileContents.length,
          tempFilePath,
        },
        overrideAccess: true,
      })

      createdDocuments.push({ id: doc.id, collection: mediaSlug })

      const savedFilePath = path.join(dirname, './media', doc.filename)

      expect(copyFileSpy).toHaveBeenCalledWith(
        tempFilePath,
        savedFilePath,
        fs.constants.COPYFILE_EXCL,
      )
      expect(readFileSpy).not.toHaveBeenCalledWith(tempFilePath)

      copyFileSpy.mockRestore()
      readFileSpy.mockRestore()

      expect(doc.filesize).toBe(fileContents.length)
      expect(await fileExists(savedFilePath)).toBe(true)
      expect(await fs.promises.readFile(savedFilePath)).toEqual(fileContents)

      // Copied, not moved - the original temp file must be untouched.
      expect(await fileExists(tempFilePath)).toBe(true)
      expect(await fs.promises.readFile(tempFilePath)).toEqual(fileContents)
    })

    test('streams a temp-file upload through Sharp to create image variants', async ({
      payload,
    }) => {
      const sourcePath = path.resolve(dirname, './image.png')
      const fileContents = await fs.promises.readFile(sourcePath)
      const tempFilePath = path.join(os.tmpdir(), `payload-test-temp-image-${randomUUID()}.png`)
      await fs.promises.writeFile(tempFilePath, fileContents)
      tempFilesToClean.push(tempFilePath)

      const originalUseTempFiles = payload.config.upload.useTempFiles
      payload.config.upload.useTempFiles = true
      const readFileSpy = vitest.spyOn(fs.promises, 'readFile')

      try {
        const doc = await payload.create({
          collection: fileAccessMediaSlug,
          data: { visibility: 'public' },
          file: {
            name: `temp-file-sharp-${randomUUID()}.png`,
            data: Buffer.alloc(0),
            mimetype: 'image/png',
            size: fileContents.length,
            tempFilePath,
          },
          overrideAccess: true,
        })
        createdDocuments.push({ id: doc.id, collection: fileAccessMediaSlug })

        expect(doc.variants.thumbnail).toMatchObject({ height: 100, width: 100 })
        expect(readFileSpy).not.toHaveBeenCalledWith(tempFilePath)
      } finally {
        readFileSpy.mockRestore()
        payload.config.upload.useTempFiles = originalUseTempFiles
      }
    })
  })
})

async function fileExists(fileName: string): Promise<boolean> {
  try {
    await stat(fileName)
    return true
  } catch (_err) {
    return false
  }
}

/**
 * A photo stored as 1200 × 800 with an EXIF orientation. With orientation 6 it shows as
 * 800 × 1200, and the stored left half (red) shows as the top half.
 */
async function createTurnedPhoto({
  format,
  orientation,
}: {
  format: 'jpeg' | 'png' | 'tiff' | 'webp'
  orientation: number
}): Promise<Buffer> {
  const redHalf = await sharp({
    create: { background: '#ff0000', channels: 3, height: 800, width: 600 },
  })
    .png()
    .toBuffer()

  return sharp({ create: { background: '#0000ff', channels: 3, height: 800, width: 1200 } })
    .composite([{ input: redHalf, left: 0, top: 0 }])
    .toFormat(format)
    .withMetadata({ orientation })
    .toBuffer()
}
