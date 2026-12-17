import { renderToStaticMarkup } from 'react-dom/server'
import { expect, test } from 'vitest'

import { DocumentIcon } from './Document/index.js'
import { ErrorIcon } from './Error/index.js'
import { FolderIcon } from './Folder/index.js'
import { SuccessIcon } from './Success/index.js'
import { WarningIcon } from './Warning/index.js'

import '../css/tokens.css'

test.each(['light', 'dark'])('should only mute icons on request in the %s theme', (theme) => {
  const container = document.createElement('div')
  container.innerHTML = renderToStaticMarkup(
    <div data-theme={theme} style={{ color: 'var(--color-text)' }}>
      <FolderIcon />
      <WarningIcon />
      <div data-testid="muted">
        <FolderIcon color="secondary" />
        <DocumentIcon color="secondary" />
        <WarningIcon color="secondary" />
        <ErrorIcon color="secondary" />
        <SuccessIcon color="secondary" />
      </div>
      <span style={{ color: 'var(--color-icon-secondary)' }} />
      <span style={{ color: 'var(--color-bg-warning)' }} />
    </div>,
  )

  document.body.append(container)
  try {
    const [folder, alert] = container.querySelectorAll('svg')
    const [secondary, warning] = container.querySelectorAll('span')
    const muted = container.querySelector('[data-testid="muted"]')!
    expect(getComputedStyle(folder).color).toBe(getComputedStyle(muted).color)
    expect(getComputedStyle(alert).color).toBe(getComputedStyle(warning).color)
    const paths = muted.querySelectorAll('svg > path:first-child')
    expect(paths).toHaveLength(5)
    for (const path of paths) {
      expect(getComputedStyle(path).fill).toBe(getComputedStyle(secondary).color)
    }
  } finally {
    container.remove()
  }
})
