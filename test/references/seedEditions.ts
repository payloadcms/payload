import type { Payload } from 'payload'

import { randomBytes } from 'node:crypto'
import path from 'node:path'

import type { Asset, Edition, Media, SerializedTextNode, Tenant } from './payload-types.js'

type Body = NonNullable<Edition['body']>
type Node = Body['root']['children'][number]
const element = { direction: null, format: '' as const, indent: 0, version: 1 }
const nodeID = () => randomBytes(12).toString('hex')

function text({ value }: { value: string }): SerializedTextNode {
  return { type: 'text', text: value, detail: 0, format: 0, mode: 'normal', style: '', version: 1 }
}

function paragraph({ children }: { children: Node[] }): Node {
  return { ...element, type: 'paragraph', textFormat: 0, textStyle: '', children }
}

function upload({ credit, value }: { credit?: Asset['id']; value: Asset['id'] }): Node {
  return {
    type: 'upload',
    format: '',
    id: nodeID(),
    relationTo: 'assets',
    value,
    fields: credit ? { credit } : {},
    version: 3,
  }
}

function richText({ children }: { children: Node[] }): Body {
  return { root: { ...element, type: 'root', children } }
}

export async function seedEditions({
  cover,
  north,
  payload,
  south,
  uploadsSuite,
}: {
  cover: Media
  north: Tenant
  payload: Payload
  south: Tenant
  uploadsSuite: string
}) {
  const sharedTenants = [north.id, south.id]
  const photo = await payload.create({
    overrideAccess: true,
    collection: 'assets',
    data: { title: 'Field atlas photograph', tenant: sharedTenants },
    filePath: path.join(uploadsSuite, 'image.png'),
  })
  const pdf = await payload.create({
    overrideAccess: true,
    collection: 'assets',
    data: { title: 'Field guide PDF', tenant: sharedTenants },
    filePath: path.join(uploadsSuite, 'test-pdf.pdf'),
  })
  const recording = await payload.create({
    overrideAccess: true,
    collection: 'assets',
    data: { title: 'Mountain field recording', tenant: [north.id] },
    filePath: path.join(uploadsSuite, 'audio.mp3'),
  })
  const topic = await payload.create({
    overrideAccess: true,
    collection: 'topics',
    data: { title: 'Field ecology' },
  })
  const photoRef = { relationTo: 'assets' as const, value: photo.id }
  const pdfRef = { relationTo: 'assets' as const, value: pdf.id }
  const topicRef = { relationTo: 'topics' as const, value: topic.id }
  const coverRef = { relationTo: 'media' as const, value: cover.id }
  const englishFields = {
    translatedAsset: photo.id,
    translatedAssets: [photo.id, pdf.id],
    translatedRelated: photo.id,
    translatedRelatedMany: [pdf.id, photo.id],
    translatedMixed: photoRef,
    translatedMixedMany: [topicRef, photoRef],
    translatedMixedUpload: photoRef,
    translatedMixedUploads: [coverRef, photoRef],
    translatedBody: richText({
      children: [
        paragraph({ children: [text({ value: 'English fieldwork notes.' })] }),
        upload({ value: photo.id }),
      ],
    }),
  }
  const mountain = await payload.create({
    overrideAccess: true,
    collection: 'editions',
    locale: 'en',
    data: {
      ...englishFields,
      tenant: [north.id],
      title: 'Mountain field guide',
      introduction: 'Mountain notebook',
      libraryImage: cover.id,
      portrait: photo.id,
      downloads: [photo.id, pdf.id, recording.id],
      related: photo.id,
      relatedMany: [photo.id, recording.id],
      mixed: photoRef,
      mixedMany: [photoRef, topicRef, pdfRef],
      mixedUpload: photoRef,
      mixedUploads: [photoRef, coverRef],
      credits: { artwork: photo.id },
      details: { lead: photo.id },
      layout: [{ blockType: 'gallery', slides: [{ image: pdf.id }, { image: photo.id }] }],
      body: richText({
        children: [
          paragraph({
            children: [
              text({ value: 'See the ' }),
              {
                ...element,
                type: 'link',
                fields: { linkType: 'internal', newTab: false, doc: photoRef },
                children: [text({ value: 'survey photograph' })],
              },
              text({ value: ' and the field citation ' }),
              {
                type: 'inlineBlock',
                fields: { blockType: 'citation', id: nodeID(), image: photo.id },
                version: 1,
              },
            ],
          }),
          upload({ value: photo.id }),
          upload({ value: pdf.id, credit: photo.id }),
          upload({ value: recording.id }),
          { type: 'relationship', ...topicRef, format: '', version: 2 },
          {
            ...element,
            type: 'quote',
            children: [
              paragraph({
                children: [
                  text({ value: 'From the printed guide: ' }),
                  {
                    ...element,
                    type: 'link',
                    fields: { linkType: 'internal', newTab: false, doc: pdfRef },
                    children: [text({ value: 'download the PDF' })],
                  },
                ],
              }),
            ],
          },
          {
            type: 'block',
            format: '',
            version: 2,
            fields: {
              id: nodeID(),
              blockName: 'Survey plates',
              blockType: 'photoEssay',
              image: photo.id,
              slides: [{ image: photo.id }, { image: pdf.id }],
            },
          },
        ],
      }),
    },
  })
  await payload.update({
    overrideAccess: true,
    collection: 'editions',
    id: mountain.id,
    locale: 'fr',
    data: {
      introduction: 'Carnet de montagne',
      translatedAsset: photo.id,
      translatedAssets: [pdf.id],
      translatedRelated: pdf.id,
      translatedRelatedMany: [photo.id],
      translatedMixed: topicRef,
      translatedMixedMany: [photoRef, pdfRef],
      translatedMixedUpload: pdfRef,
      translatedMixedUploads: [photoRef],
      translatedBody: richText({
        children: [
          paragraph({ children: [text({ value: 'Carte des observations.' })] }),
          upload({ value: pdf.id, credit: photo.id }),
        ],
      }),
    },
  })
  const coast = await payload.create({
    overrideAccess: true,
    collection: 'editions',
    locale: 'en',
    data: {
      title: 'Coastal field guide',
      tenant: [south.id],
      libraryImage: cover.id,
      introduction: 'Tidal survey',
      portrait: photo.id,
      mixed: topicRef,
      downloads: [pdf.id],
      translatedAsset: pdf.id,
      body: richText({
        children: [
          paragraph({ children: [text({ value: 'Coastal observations.' })] }),
          upload({ value: photo.id }),
          { type: 'relationship', ...topicRef, format: '', version: 2 },
        ],
      }),
    },
  })
  await payload.update({
    overrideAccess: true,
    collection: 'editions',
    id: coast.id,
    locale: 'fr',
    data: {
      introduction: 'Étude des marées',
      translatedAsset: photo.id,
      translatedBody: richText({ children: [upload({ value: photo.id })] }),
    },
  })
  await payload.create({
    overrideAccess: true,
    collection: 'editions',
    data: {
      title: 'Shared survey index',
      tenant: sharedTenants,
      portrait: photo.id,
      related: pdf.id,
    },
  })
}
