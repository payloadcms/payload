import React from 'react'

import { HtmlDiff } from './diff/index.js'
import { escapeDiffHTML, unescapeDiffHTML } from './escapeHtml.js'
import './colors.css'
import './index.css'

export { escapeDiffHTML, unescapeDiffHTML } from './escapeHtml.js'

const baseClass = 'html-diff'

export const getHTMLDiffComponents = ({
  deletedLabel,
  deletionLabels,
  fromHTML,
  fromLabel,
  postProcess,
  toHTML,
  tokenizeByCharacter,
  toLabel,
}: {
  deletedLabel?: string
  /** Spoken boundaries around each deleted word or phrase. */
  deletionLabels?: { end: string; start: string }
  fromHTML: string
  fromLabel?: string
  /**
   * Optional function to transform the HTML output after diffing.
   * Useful for converting escape sequences to HTML entities.
   */
  postProcess?: (html: string) => string
  toHTML: string
  tokenizeByCharacter?: boolean
  toLabel?: string
}): {
  From: React.ReactNode
  To: React.ReactNode
} => {
  const diffHTML = new HtmlDiff(fromHTML, toHTML, {
    deletedLabel: deletedLabel ? unescapeDiffHTML(escapeDiffHTML(deletedLabel)) : undefined,
    deletionBoundaryHTML: deletionLabels
      ? {
          end: `<span class="sr-only">. ${unescapeDiffHTML(escapeDiffHTML(deletionLabels.end))}. </span>`,
          start: `<span class="sr-only"> ${unescapeDiffHTML(escapeDiffHTML(deletionLabels.start))}: </span>`,
        }
      : undefined,
    tokenizeByCharacter,
  })

  let [oldHTML, newHTML] = diffHTML.getSideBySideContents()

  if (postProcess) {
    oldHTML = postProcess(oldHTML)
    newHTML = postProcess(newHTML)
  }

  const From = oldHTML ? (
    <div
      aria-label={fromLabel}
      className={`${baseClass}__diff-old html-diff`}
      role={fromLabel ? 'group' : undefined}
    >
      <div className={`${baseClass}__content`} dangerouslySetInnerHTML={{ __html: oldHTML }} />
    </div>
  ) : null

  const To = newHTML ? (
    <div
      aria-label={toLabel}
      className={`${baseClass}__diff-new html-diff`}
      dangerouslySetInnerHTML={{ __html: newHTML }}
      role={toLabel ? 'group' : undefined}
    />
  ) : null

  return { From, To }
}
