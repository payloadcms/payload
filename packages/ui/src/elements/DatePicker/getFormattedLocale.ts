'use client'
export const getFormattedLocale = (language = 'enUS') => {
  const formattedLocales = {
    am: 'enUS', // Amharic is not currently supported
    en: 'enUS',
    my: 'enUS', // Burmese is not currently supported
    ua: 'uk',
    zh: 'zhCN',
  }

  const formattedLocale = formattedLocales[language] || language

  return formattedLocale
}
