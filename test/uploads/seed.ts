import type { CollectionSlug, Payload, RequiredDataFromCollectionSlug } from 'payload'

import path from 'path'
import { getFileByPath } from 'payload'
import { fileURLToPath } from 'url'

import { getTestSuiteDir } from '../__helpers/shared/getTestSuiteDir.js'
import { devUser } from '../credentials.js'
import { AdminThumbnailSize } from './collections/AdminThumbnailSize/index.js'
import {
  adminUploadFilePreviewMapSlug,
  adminUploadFilePreviewSingleSlug,
  animatedTypeMedia,
  audioSlug,
  filePreviewSlug,
  mediaSlug,
  mediaWithFieldsSlug,
  mediaWithoutDeleteAccessSlug,
  relationPreviewSlug,
  relationSlug,
  versionSlug,
  wideFilePreviewSlug,
} from './shared.js'

const filename = fileURLToPath(import.meta.url)
const dirname = path.dirname(filename)
const seedDir = getTestSuiteDir({ fallbackDir: dirname, suitePath: 'uploads' })

export const seed = async (payload: Payload) => {
  const user = await payload.create({
    collection: 'users',
    data: {
      email: devUser.email,
      password: devUser.password,
    },
    overrideAccess: true,
  })

  // Upload collections open in grid view by default. These tests read table cells, so save the table layout.
  for (const { slug } of payload.config.collections.filter(({ upload }) => upload)) {
    await payload.create({
      collection: 'payload-preferences',
      data: {
        key: `collection-${slug}`,
        value: { documentLayout: 'table' },
      },
      overrideAccess: true,
      // The preferences `user` field is always set from `req.user`.
      user: { ...user, collection: 'users' },
    })
  }

  // Create image
  const imageFilePath = path.resolve(seedDir, './image.png')
  const imageFile = await getFileByPath(imageFilePath)

  const { id: uploadedImage } = await payload.create({
    collection: mediaSlug,
    data: {},
    file: imageFile,
    overrideAccess: true,
  })

  await payload.create({
    collection: mediaWithoutDeleteAccessSlug,
    data: {},
    file: imageFile,
    overrideAccess: true,
  })

  const { id: versionedImage } = await payload.create({
    collection: versionSlug,
    data: {
      _status: 'published',
      title: 'upload',
    },
    file: imageFile,
    overrideAccess: true,
  })

  await payload.create({
    collection: relationSlug,
    data: {
      image: uploadedImage,
      versionedImage,
    },
    overrideAccess: true,
  })

  // Create animated type images
  const animatedImageFilePath = path.resolve(seedDir, './animated.webp')
  const animatedImageFile = await getFileByPath(animatedImageFilePath)

  await payload.create({
    collection: animatedTypeMedia,
    data: {},
    file: animatedImageFile,
    overrideAccess: true,
  })

  await payload.create({
    collection: versionSlug,
    data: {
      _status: 'published',
      title: 'upload',
    },
    file: animatedImageFile,
    overrideAccess: true,
  })

  const nonAnimatedImageFilePath = path.resolve(seedDir, './non-animated.webp')
  const nonAnimatedImageFile = await getFileByPath(nonAnimatedImageFilePath)

  await payload.create({
    collection: animatedTypeMedia,
    data: {},
    file: nonAnimatedImageFile,
    overrideAccess: true,
  })

  await payload.create({
    collection: versionSlug,
    data: {
      _status: 'published',
      title: 'upload',
    },
    file: nonAnimatedImageFile,
    overrideAccess: true,
  })

  // Create audio
  const audioFilePath = path.resolve(seedDir, './audio.mp3')
  const audioFile = await getFileByPath(audioFilePath)

  const file = await payload.create({
    collection: mediaSlug,
    data: {},
    file: audioFile,
    overrideAccess: true,
  })

  await payload.create({
    collection: audioSlug,
    data: {
      audio: file.id,
    },
    overrideAccess: true,
  })

  // Create admin thumbnail media
  await payload.create({
    collection: AdminThumbnailSize.slug as CollectionSlug,
    data: {},
    file: {
      ...audioFile,
      name: 'audio-thumbnail.mp3', // Override to avoid conflicts
    } as File,
    overrideAccess: true,
  })

  await payload.create({
    collection: AdminThumbnailSize.slug as CollectionSlug,
    data: {},
    file: {
      ...imageFile,
      name: `thumb-${imageFile?.name}`,
    } as File,
    overrideAccess: true,
  })

  await payload.create({
    collection: 'admin-thumbnail-function',
    data: {},
    file: {
      ...imageFile,
      name: `function-image-${imageFile?.name}`,
    } as File,
    overrideAccess: true,
  })

  await payload.create({
    collection: 'admin-thumbnail-with-search-queries',
    data: {},
    file: {
      ...imageFile,
      name: `searchQueries-image-${imageFile?.name}`,
    } as File,
    overrideAccess: true,
  })

  // Create media with and without relation preview
  const { id: uploadedImageWithPreview } = await payload.create({
    collection: 'media-with-relation-preview',
    data: {},
    file: imageFile,
    overrideAccess: true,
  })

  await payload.create({
    collection: 'media-without-cache-tags',
    data: {},
    file: {
      ...imageFile,
      name: `withoutCacheTags-image-${imageFile?.name}`,
    } as File,
    overrideAccess: true,
  })

  const { id: uploadedImageWithoutPreview } = await payload.create({
    collection: 'media-without-relation-preview',
    data: {},
    file: imageFile,
    overrideAccess: true,
  })

  await payload.create({
    collection: relationPreviewSlug,
    data: {
      imageWithoutPreview1: uploadedImageWithPreview,
      imageWithoutPreview2: uploadedImageWithoutPreview,
      imageWithoutPreview3: uploadedImageWithoutPreview,
      imageWithPreview1: uploadedImageWithPreview,
      imageWithPreview2: uploadedImageWithPreview,
      imageWithPreview3: uploadedImageWithoutPreview,
    },
    overrideAccess: true,
  })

  await payload.create({
    collection: 'filename-compound-index',
    data: {
      alt: 'alt-1',
    },
    file: imageFile,
    overrideAccess: true,
  })

  for (let i = 0; i < 20; i++) {
    const data = {
      imageRelationship: uploadedImageWithPreview,
      imageUpload: uploadedImageWithPreview,
      title: `List View Preview ${i + 1}`,
    }
    if (i > 15) {
      data.imageUpload = ''
      data.imageRelationship = ''
    }
    await payload.create({
      collection: 'list-view-preview',
      data,
      overrideAccess: true,
    })
  }

  // Seed filePreview single collection — one image and one audio doc
  const pdfFilePath = path.resolve(seedDir, './test-pdf.pdf')
  const pdfFile = await getFileByPath(pdfFilePath)

  // PDF and video in the media collection (which has no custom filePreview) so the file manager's
  // built-in previews — a browser iframe for PDFs and a native player for video/audio — are
  // exercised alongside the audio doc seeded into media above.
  await payload.create({
    collection: mediaSlug,
    data: {},
    file: pdfFile,
    overrideAccess: true,
  })

  const videoFilePath = path.resolve(seedDir, './christmas-mariachi-in-guadalajara.mp4')
  const videoFile = await getFileByPath(videoFilePath)

  await payload.create({
    collection: mediaSlug,
    data: {},
    file: videoFile,
    overrideAccess: true,
  })

  // Seed media-with-fields with one of each supported file type, every field filled in and the
  // content derived from the filename. The local API used here bypasses the 2 MB HTTP upload limit.
  // Filenames are prefixed because this collection shares its staticDir with the media collection.
  const horizontalSquaresFile = await getFileByPath(
    path.resolve(seedDir, './horizontal-squares.jpg'),
  )

  const mediaWithFieldsDocs: Array<{
    data: RequiredDataFromCollectionSlug<typeof mediaWithFieldsSlug>
    file: Awaited<ReturnType<typeof getFileByPath>>
  }> = [
    {
      data: {
        altText: 'Mariachi band performing on a festive stage in Guadalajara',
        caption: 'Christmas mariachi playing in the streets of Guadalajara',
        category: 'People',
        colorProfile: 'sRGB',
        credit: 'Field Recordings Co.',
        description:
          'A festive mariachi performance filmed in Guadalajara during the Christmas season.',
        dimensions: { heightCm: 108, widthCm: 192 },
        exifData: {
          aperture: 'f/2.8',
          camera: 'Sony A7 IV',
          iso: 3200,
          lens: '24-70mm f/2.8',
          shutterSpeed: '1/50',
        },
        featured: true,
        license: 'CC BY',
        licenseUrl: 'https://creativecommons.org/licenses/by/4.0/',
        location: { city: 'Guadalajara', country: 'Mexico' },
        notes:
          'Seeded from christmas-mariachi-in-guadalajara.mp4 to exercise the built-in video preview.',
        photographer: 'Alejandro Hernández',
        priority: 'High',
        published: true,
        rating: 5,
        shootDate: '2024-12-24T20:00:00.000Z',
        source: 'https://example.com/christmas-mariachi-in-guadalajara',
        tags: ['christmas', 'mariachi', 'guadalajara', 'music', 'video'],
        title: 'Christmas Mariachi in Guadalajara',
      },
      file: videoFile,
    },
    {
      data: {
        altText: 'Test PDF document cover page',
        caption: 'Test PDF document',
        category: 'Technology',
        colorProfile: 'CMYK',
        credit: 'Payload',
        description:
          'A sample PDF document used to exercise the built-in PDF preview (browser iframe).',
        dimensions: { heightCm: 29.7, widthCm: 21 },
        exifData: { aperture: 'N/A', camera: 'N/A', iso: 0, lens: 'N/A', shutterSpeed: 'N/A' },
        featured: false,
        license: 'All Rights Reserved',
        licenseUrl: 'https://example.com/licenses/test-pdf',
        location: { city: 'San Francisco', country: 'United States' },
        notes: 'Seeded from test-pdf.pdf to exercise the built-in PDF preview.',
        photographer: 'Payload Docs Team',
        priority: 'Medium',
        published: true,
        rating: 3,
        shootDate: '2024-01-15T09:00:00.000Z',
        source: 'https://example.com/test-pdf',
        tags: ['pdf', 'document', 'test'],
        title: 'Test PDF',
      },
      file: pdfFile,
    },
    {
      data: {
        altText: 'Audio waveform',
        caption: 'Audio clip',
        category: 'Abstract',
        colorProfile: 'sRGB',
        credit: 'Sound Library',
        description:
          'A short audio clip used to exercise the built-in native audio player preview.',
        dimensions: { heightCm: 0, widthCm: 0 },
        exifData: { aperture: 'N/A', camera: 'Zoom H6', iso: 0, lens: 'N/A', shutterSpeed: 'N/A' },
        featured: false,
        license: 'CC BY-SA',
        licenseUrl: 'https://creativecommons.org/licenses/by-sa/4.0/',
        location: { city: 'Berlin', country: 'Germany' },
        notes: 'Seeded from audio.mp3 to exercise the built-in audio preview.',
        photographer: 'Sound Recordist',
        priority: 'Low',
        published: true,
        rating: 4,
        shootDate: '2023-06-01T12:00:00.000Z',
        source: 'https://example.com/audio',
        tags: ['audio', 'sound', 'mp3'],
        title: 'Audio',
      },
      file: audioFile,
    },
    {
      data: {
        altText: 'Rows of horizontal squares forming an abstract pattern',
        caption: 'Horizontal squares pattern',
        category: 'Abstract',
        colorProfile: 'Adobe RGB',
        credit: 'Studio Abstract',
        description: 'An abstract composition of horizontal squares.',
        dimensions: { heightCm: 30, widthCm: 40 },
        exifData: {
          aperture: 'f/8',
          camera: 'Canon EOS R5',
          iso: 100,
          lens: 'RF 50mm f/1.8 STM',
          shutterSpeed: '1/250',
        },
        featured: true,
        license: 'CC BY-NC',
        licenseUrl: 'https://creativecommons.org/licenses/by-nc/4.0/',
        location: { city: 'New York', country: 'United States' },
        notes: 'Seeded from horizontal-squares.jpg.',
        photographer: 'Jamie Doe',
        priority: 'Medium',
        published: true,
        rating: 4,
        shootDate: '2024-03-10T14:30:00.000Z',
        source: 'https://example.com/horizontal-squares',
        tags: ['abstract', 'squares', 'pattern', 'geometric'],
        title: 'Horizontal Squares',
      },
      file: horizontalSquaresFile,
    },
    {
      data: {
        altText: 'Sample PNG image',
        caption: 'Sample image',
        category: 'Technology',
        colorProfile: 'sRGB',
        credit: 'Payload',
        description: 'A sample PNG image.',
        dimensions: { heightCm: 30, widthCm: 30 },
        exifData: { aperture: 'N/A', camera: 'N/A', iso: 0, lens: 'N/A', shutterSpeed: 'N/A' },
        featured: false,
        license: 'Public Domain',
        licenseUrl: 'https://example.com/licenses/public-domain',
        location: { city: 'Denver', country: 'United States' },
        notes: 'Seeded from image.png.',
        photographer: 'Payload',
        priority: 'Medium',
        published: true,
        rating: 3,
        shootDate: '2024-02-20T10:00:00.000Z',
        source: 'https://example.com/image',
        tags: ['image', 'png', 'sample'],
        title: 'Image',
      },
      file: imageFile,
    },
  ]

  for (const { data, file } of mediaWithFieldsDocs) {
    await payload.create({
      collection: mediaWithFieldsSlug,
      data,
      file: { ...file, name: `with-fields-${file?.name}` } as File,
      overrideAccess: true,
    })
  }

  await payload.create({
    collection: adminUploadFilePreviewSingleSlug,
    data: {},
    file: {
      ...imageFile,
      name: `single-preview-image-${imageFile?.name}`,
    } as File,
    overrideAccess: true,
  })

  await payload.create({
    collection: adminUploadFilePreviewSingleSlug,
    data: {},
    file: {
      ...audioFile,
      name: `single-preview-audio-${audioFile?.name}`,
    } as File,
    overrideAccess: true,
  })

  // Seed filePreview map collection — one image (no match), one PDF (exact), one audio (category
  // wildcard) and one video (category wildcard)
  await payload.create({
    collection: adminUploadFilePreviewMapSlug,
    data: {},
    file: {
      ...imageFile,
      name: `map-preview-image-${imageFile?.name}`,
    } as File,
    overrideAccess: true,
  })

  await payload.create({
    collection: adminUploadFilePreviewMapSlug,
    data: {},
    file: {
      ...pdfFile,
      name: `map-preview-pdf-${pdfFile?.name}`,
    } as File,
    overrideAccess: true,
  })

  await payload.create({
    collection: adminUploadFilePreviewMapSlug,
    data: {},
    file: {
      ...audioFile,
      name: `map-preview-audio-${audioFile?.name}`,
    } as File,
    overrideAccess: true,
  })

  await payload.create({
    collection: adminUploadFilePreviewMapSlug,
    data: {},
    file: {
      ...videoFile,
      name: `map-preview-video-${videoFile?.name}`,
    } as File,
    overrideAccess: true,
  })

  // Seed file-preview collection — image and audio to exercise the switch-case component
  await payload.create({
    collection: filePreviewSlug,
    data: {},
    file: {
      ...imageFile,
      name: `file-preview-image-${imageFile?.name}`,
    } as File,
    overrideAccess: true,
  })

  await payload.create({
    collection: filePreviewSlug,
    data: {},
    file: {
      ...audioFile,
      name: `file-preview-audio-${audioFile?.name}`,
    } as File,
    overrideAccess: true,
  })

  await payload.create({
    collection: wideFilePreviewSlug,
    data: {},
    file: {
      ...imageFile,
      name: `wide-preview-image-${imageFile?.name}`,
    } as File,
    overrideAccess: true,
  })
}
