import escapeHTML from 'escape-html'

import { keyValuePairToHtmlTable } from './keyValuePairToHtmlTable.js'

interface EmailVariable {
  field: string
  value: string
}

type EmailVariables = EmailVariable[]

type ReplaceDoubleCurlysOptions = {
  /**
   * Escape inserted values for use in HTML. Only disable this when the result is plain text, such as
   * an email address or subject, or when the caller escapes the whole result itself.
   *
   * @default true
   */
  escapeValues?: boolean
}

export const replaceDoubleCurlys = (
  str: string,
  variables?: EmailVariables,
  { escapeValues = true }: ReplaceDoubleCurlysOptions = {},
): string => {
  const formatValue = (value: string): string => (escapeValues ? escapeHTML(value) : value)
  const regex = /\{\{(.+?)\}\}/g
  if (str && variables) {
    return str.replace(regex, (_, variable: string) => {
      if (variable.includes('*')) {
        if (variable === '*') {
          return variables
            .map(({ field, value }) => `${formatValue(field)} : ${formatValue(value)}`)
            .join(' <br /> ')
        } else if (variable === '*:table') {
          return keyValuePairToHtmlTable(
            variables.reduce<Record<string, string>>((acc, { field, value }) => {
              acc[field] = value
              return acc
            }, {}),
          )
        }
      } else {
        const foundVariable = variables.find(({ field: fieldName }) => {
          return variable === fieldName
        })
        if (foundVariable) {
          return formatValue(foundVariable.value)
        }
      }

      return variable
    })
  }
  return str
}
