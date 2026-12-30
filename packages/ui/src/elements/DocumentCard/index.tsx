'use client'

import React from 'react'

import { useRouter } from '../../providers/RouterAdapter/index.js'
import { useTranslation } from '../../providers/Translation/index.js'
import { Link } from '../Link/index.js'
import './index.css'

const baseClass = 'document-card'

export type DocumentCardThumbnail = {
  alt?: string
  /** Use `lazy` for cards that may be hidden on load, so their image is only downloaded once shown. */
  loading?: 'eager' | 'lazy'
  src: string
}
export type DocumentCardProps = {
  readonly children?: React.ReactNode
  readonly href?: null | string
  readonly isSelected?: boolean
  readonly onSelect?: () => void
  readonly placeholder?: React.ReactNode
  readonly thumbnail?: DocumentCardThumbnail
  readonly title: string
}

/** Shared document-card presentation. Navigation and selection state remain controlled by callers. */
export const DocumentCard: React.FC<DocumentCardProps> = ({
  children,
  href,
  isSelected = false,
  onSelect,
  placeholder,
  thumbnail,
  title,
}) => {
  const router = useRouter()
  const { t } = useTranslation()
  const selectionStatusID = React.useId()
  const [failedThumbnailSrc, setFailedThumbnailSrc] = React.useState<null | string>(null)
  const thumbnailSrc = thumbnail?.src
  const [previousThumbnailSrc, setPreviousThumbnailSrc] = React.useState(thumbnailSrc)

  // Reset during render so a failure detected by the image ref during hydration is not cleared by an effect.
  if (previousThumbnailSrc !== thumbnailSrc) {
    setPreviousThumbnailSrc(thumbnailSrc)
    setFailedThumbnailSrc(null)
  }

  const handleClick = (event: React.MouseEvent<HTMLAnchorElement>) => {
    if (!onSelect || event.detail === 0) {
      return
    }

    event.preventDefault()
    onSelect()
  }

  const handleDoubleClick = (event: React.MouseEvent<HTMLAnchorElement>) => {
    if (!onSelect || !href) {
      return
    }

    event.preventDefault()
    void router.push(href)
  }

  const handleCardClick = (event: React.MouseEvent<HTMLElement>) => {
    if ((event.target as HTMLElement).closest('a')) {
      return
    }

    onSelect?.()
  }

  const handleCardDoubleClick = (event: React.MouseEvent<HTMLElement>) => {
    if (!onSelect || !href || (event.target as HTMLElement).closest('a')) {
      return
    }

    event.preventDefault()
    void router.push(href)
  }

  const handleCardKeyDown = (event: React.KeyboardEvent<HTMLElement>) => {
    if (
      !onSelect ||
      (event.target as HTMLElement).closest('a') ||
      (event.key !== 'Enter' && event.key !== ' ')
    ) {
      return
    }

    event.preventDefault()
    onSelect()
  }

  const cardInteractionProps: React.HTMLAttributes<HTMLDivElement> = onSelect
    ? {
        'aria-describedby': selectionStatusID,
        'aria-label': title,
        'aria-pressed': isSelected,
        onClick: handleCardClick,
        onDoubleClick: handleCardDoubleClick,
        onKeyDown: handleCardKeyDown,
        role: 'button',
        tabIndex: 0,
      }
    : {}

  return (
    <div
      {...cardInteractionProps}
      className={[
        baseClass,
        !onSelect && href && `${baseClass}--link`,
        isSelected && `${baseClass}--selected`,
      ]
        .filter(Boolean)
        .join(' ')}
    >
      {thumbnail && failedThumbnailSrc !== thumbnail.src ? (
        <img
          alt={thumbnail.alt || ''}
          className={`${baseClass}__thumbnail`}
          decoding="async"
          loading={thumbnail.loading}
          onError={() => setFailedThumbnailSrc(thumbnail.src)}
          ref={(node) => {
            if (node && node.complete && node.naturalWidth === 0) {
              setFailedThumbnailSrc(thumbnail.src)
            }
          }}
          src={thumbnail.src}
        />
      ) : (
        <div
          aria-hidden="true"
          className={`${baseClass}__thumbnail ${baseClass}__thumbnail--empty`}
        >
          {placeholder}
        </div>
      )}
      <div className={`${baseClass}__content`}>
        {href ? (
          <Link
            className={`${baseClass}__title`}
            href={href}
            onClick={onSelect ? handleClick : undefined}
            onDoubleClick={onSelect ? handleDoubleClick : undefined}
          >
            {title}
          </Link>
        ) : (
          <span className={`${baseClass}__title`}>{title}</span>
        )}
        {children ? <div className={`${baseClass}__metadata`}>{children}</div> : null}
      </div>
      {onSelect ? (
        <span className="document-card__selection-status sr-only" id={selectionStatusID}>
          {t(isSelected ? 'general:selectedDocument' : 'general:notSelectedDocument')}
        </span>
      ) : null}
    </div>
  )
}
