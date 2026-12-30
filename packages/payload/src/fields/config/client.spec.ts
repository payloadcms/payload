import type { I18nClient } from '@payloadcms/translations'

import type { SanitizedCollectionConfig } from '../../collections/config/types.js'

import { describe, expect, it } from 'vitest'

import { createClientCollectionConfig } from '../../collections/config/client.js'

// The client config is built and cached per language, so labels given as one text per language
// only need the text of the language being built.
const i18n = {
  fallbackLanguage: 'en',
  language: 'de',
  t: (key: string) => key,
} as unknown as I18nClient

const text = (en: string, de: string) => ({ de, en })

describe('client config labels', () => {
  it('keeps only the language of the client config for static labels', () => {
    const collection = {
      admin: {},
      fields: [
        {
          name: 'title',
          type: 'text',
          admin: {
            description: text('Shown in the menu', 'Im Menü sichtbar'),
            placeholder: text('Title', 'Titel'),
          },
          label: text('Title', 'Titel'),
        },
        {
          name: 'layout',
          type: 'blocks',
          blocks: [
            {
              slug: 'hero',
              fields: [{ name: 'heading', type: 'text', label: text('Heading', 'Überschrift') }],
              labels: { plural: text('Heroes', 'Helden'), singular: text('Hero', 'Held') },
            },
          ],
          labels: {
            plural: text('Sections', 'Abschnitte'),
            singular: text('Section', 'Abschnitt'),
          },
        },
        {
          name: 'align',
          type: 'select',
          options: [{ label: text('Left', 'Links'), value: 'left' }, 'right'],
        },
        {
          type: 'tabs',
          tabs: [
            {
              admin: { description: text('Main content', 'Hauptinhalt') },
              description: text('Content tab', 'Inhaltsreiter'),
              fields: [{ name: 'body', type: 'textarea' }],
              label: text('Content', 'Inhalt'),
            },
          ],
        },
        { name: 'note', type: 'text', label: ({ t }: { t: (key: string) => string }) => t('note') },
        { name: 'plain', type: 'text', label: 'Plain' },
      ],
      labels: { plural: text('Pages', 'Seiten'), singular: text('Page', 'Seite') },
      slug: 'pages',
    } as unknown as SanitizedCollectionConfig

    const client = createClientCollectionConfig({
      collection,
      defaultIDType: 'text',
      i18n,
      importMap: {},
    })
    const [title, layout, align, tabs, note, plain] = client.fields as any[]

    expect(client.labels).toEqual({ plural: 'Seiten', singular: 'Seite' })
    expect(title.label).toBe('Titel')
    expect(title.admin.description).toBe('Im Menü sichtbar')
    expect(title.admin.placeholder).toBe('Titel')
    expect(layout.labels).toEqual({ plural: 'Abschnitte', singular: 'Abschnitt' })
    expect(layout.blocks[0].labels).toEqual({ plural: 'Helden', singular: 'Held' })
    expect(layout.blocks[0].fields[0].label).toBe('Überschrift')
    expect(align.options).toEqual([{ label: 'Links', value: 'left' }, 'right'])
    expect(tabs.tabs[0].label).toBe('Inhalt')
    expect(tabs.tabs[0].description).toBe('Inhaltsreiter')
    expect(tabs.tabs[0].admin.description).toBe('Hauptinhalt')
    expect(note.label).toBe('note')
    expect(plain.label).toBe('Plain')
  })

  it('falls back to the fallback language when the label has no text in the language', () => {
    const collection = {
      admin: {},
      fields: [{ name: 'title', type: 'text', label: { en: 'Title', fr: 'Titre' } }],
      labels: { plural: 'Pages', singular: 'Page' },
      slug: 'pages',
    } as unknown as SanitizedCollectionConfig

    const client = createClientCollectionConfig({
      collection,
      defaultIDType: 'text',
      i18n,
      importMap: {},
    })

    expect((client.fields[0] as any).label).toBe('Title')
  })
})
