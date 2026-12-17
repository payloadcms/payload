'use client'

import '../colors.css'

import type { UIField } from 'payload'

import { useAllFormFields, useConfig, useTranslation } from '@payloadcms/ui'
import React, { useEffect, useState } from 'react'

import type { PluginSEOTranslationKeys, PluginSEOTranslations } from '../../translations/index.js'

type PreviewProps = {
  readonly descriptionPath?: string
  readonly titlePath?: string
} & UIField

export const PreviewComponent: React.FC<PreviewProps> = (props) => {
  const { descriptionPath: descriptionPathFromContext, titlePath: titlePathFromContext } = props

  const { t } = useTranslation<PluginSEOTranslations, PluginSEOTranslationKeys>()

  const {
    config: { serverURL },
  } = useConfig()

  const [fields] = useAllFormFields()

  const descriptionPath = descriptionPathFromContext || 'meta.description'
  const titlePath = titlePathFromContext || 'meta.title'

  const metaDescription = fields[descriptionPath]?.value
  const metaTitle = fields[titlePath]?.value
  const frontendURLValue = fields.frontendURL?.value
  const frontendURL = typeof frontendURLValue === 'string' ? frontendURLValue : undefined

  // `window` is only available after hydration, so paths stay relative on the server render.
  const [origin, setOrigin] = useState(serverURL)

  useEffect(() => {
    if (!serverURL) {
      setOrigin(window.location.origin)
    }
  }, [serverURL])

  const href = frontendURL && origin ? new URL(frontendURL, origin).href : frontendURL

  return (
    <div
      style={{
        marginBottom: '20px',
      }}
    >
      <div>{t('plugin-seo:preview')}</div>
      <div
        style={{
          color: 'var(--seo-description-color)',
          marginBottom: '5px',
        }}
      >
        {t('plugin-seo:previewDescription')}
      </div>
      <div
        style={{
          background: 'var(--color-bg-secondary)',
          borderRadius: '5px',
          boxShadow: '0px 0px 10px rgba(0, 0, 0, 0.1)',
          maxWidth: '600px',
          padding: '20px',
          width: '100%',
        }}
      >
        <div>{href || 'https://...'}</div>
        <div
          style={{
            margin: 0,
          }}
        >
          {metaTitle as string}
        </div>
        <p
          style={{
            margin: 0,
          }}
        >
          {metaDescription as string}
        </p>
      </div>
    </div>
  )
}
