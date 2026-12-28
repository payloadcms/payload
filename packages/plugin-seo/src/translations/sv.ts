import type { GenericTranslationsObject } from '@payloadcms/translations'

export const sv: GenericTranslationsObject = {
  $schema: './translation-schema.json',
  'plugin-seo': {
    almostThere: 'Nästan klar',
    autoGenerate: 'Generera automatiskt',
    bestPractices: 'bästa praxis',
    characterCount: '{{current}}/{{minLength}}-{{maxLength}} tecken, ',
    charactersLeftOver: '{{characters}} kvar',
    charactersToGo: '{{characters}} kvar att skriva',
    charactersTooMany: '{{characters}} för mycket',
    checksPassing: '{{current}}/{{max}} kontroller godkända',
    good: 'Bra',
    imageAutoGenerationTip: 'Automatisk generering hämtar den valda hero-bilden.',
    lengthTipDescription:
      'Bör vara mellan {{minLength}} och {{maxLength}} tecken. För hjälp med att skriva bra metabeskrivningar, se ',
    lengthTipTitle:
      'Bör vara mellan {{minLength}} och {{maxLength}} tecken. För hjälp med att skriva bra metatitlar, se ',
    missing: 'Saknas',
    noImage: 'Ingen bild',
    preview: 'Förhandsgranskning',
    previewDescription: 'Exakta sökresultat kan variera beroende på innehåll och sökrelevans.',
    tooLong: 'För lång',
    tooShort: 'För kort',
  },
}
