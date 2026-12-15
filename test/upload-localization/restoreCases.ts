export const restoreCases = [
  { action: 'file', locale: 'fr', addedLocale: 'en', missingLocale: 'de' },
  { action: 'file', locale: 'de', addedLocale: 'fr', missingLocale: 'en' },
  { action: 'file', locale: 'en', addedLocale: 'de', missingLocale: 'fr' },
  { action: 'document', locale: 'fr', addedLocale: 'en', missingLocale: 'de' },
] as const
