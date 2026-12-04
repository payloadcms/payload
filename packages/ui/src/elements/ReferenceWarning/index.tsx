'use client'

import { useModal } from '@faceless-ui/modal'
import { formatAdminURL } from 'payload/shared'
import * as qs from 'qs-esm'
import React, { useEffect, useState } from 'react'

import { WarningTriangleIcon } from '../../icons/WarningTriangle/index.js'
import { useConfig } from '../../providers/Config/index.js'
import { useLocale } from '../../providers/Locale/index.js'
import { useTranslation } from '../../providers/Translation/index.js'
import { requests } from '../../utilities/api.js'
import { Banner } from '../Banner/index.js'
import { Link } from '../Link/index.js'
import { Spinner } from '../Spinner/index.js'
import './index.css'

type Status = 'clear' | 'error' | 'loading' | 'warning'

export function useReferenceWarning({
  id,
  collectionSlug,
  enabled,
  isTrashed = false,
  modalSlug,
  permanentlyDelete,
}: {
  collectionSlug: string
  enabled?: boolean
  id?: number | string
  isTrashed?: boolean
  modalSlug: string
  permanentlyDelete: boolean
}) {
  const { modalState } = useModal()
  const {
    config: {
      routes: { api },
    },
  } = useConfig()
  const { i18n } = useTranslation()
  const locale = useLocale()?.code
  const opened = modalState[modalSlug]
  const url =
    enabled && opened?.isOpen && id !== undefined
      ? formatAdminURL({
          apiRoute: api,
          path: `/${collectionSlug}/${encodeURIComponent(id)}/reference-confirmation${qs.stringify(
            {
              action: permanentlyDelete ? 'delete' : 'trash',
              locale,
              trash: isTrashed || undefined,
            },
            { addQueryPrefix: true },
          )}`,
        })
      : ''
  const check = url && `${opened?.openedOn}-${url}`
  const [result, setResult] = useState<{ check: string; status: Status }>()
  useEffect(() => {
    if (!url) {
      return
    }
    const controller = new AbortController()
    async function load() {
      try {
        const response = await requests.get(url, {
          headers: { 'Accept-Language': i18n.language },
          signal: controller.signal,
        })
        if (!response.ok) {
          throw new Error()
        }
        const data = await response.json()
        if (!controller.signal.aborted) {
          setResult({ check, status: data.confirmationRequired ? 'warning' : 'clear' })
        }
      } catch {
        if (!controller.signal.aborted) {
          setResult({ check, status: 'error' })
        }
      }
    }
    void load()
    return () => controller.abort()
  }, [check, url, i18n.language])

  const status: Status = !check ? 'clear' : result?.check === check ? result.status : 'loading'
  return { showWarning: () => setResult({ check, status: 'warning' }), status }
}

export function ReferenceWarningBanner({ children }: { children?: React.ReactNode }) {
  const { t } = useTranslation()
  return (
    <Banner
      icon={
        <span aria-hidden="true" className="banner__icon">
          <WarningTriangleIcon />
        </span>
      }
      type="warning"
    >
      <span role="status">{t('general:referenceWarning')}</span>
      {children && <> {children}</>}
    </Banner>
  )
}

export function ReferenceWarning({
  id,
  collectionSlug,
  isTrashed,
  modalSlug,
  status,
}: {
  collectionSlug: string
  id: number | string
  isTrashed?: boolean
  modalSlug: string
  status: Status
}) {
  const {
    config: {
      routes: { admin },
    },
  } = useConfig()
  const { closeModal } = useModal()
  const { t } = useTranslation()
  if (status === 'loading') {
    return (
      <div role="status">
        <Spinner size="sm" />
      </div>
    )
  }
  if (status === 'error') {
    return (
      <div role="alert">
        <Banner type="danger">{t('error:unknown')}</Banner>
      </div>
    )
  }
  if (status !== 'warning') {
    return null
  }
  return (
    <ReferenceWarningBanner>
      <Link
        className="reference-warning__link"
        href={formatAdminURL({
          adminRoute: admin,
          path: `/collections/${collectionSlug}/${isTrashed ? 'trash/' : ''}${encodeURIComponent(id)}/references`,
        })}
        onClick={() => closeModal(modalSlug)}
      >
        {t('general:viewUses')}
      </Link>
    </ReferenceWarningBanner>
  )
}
