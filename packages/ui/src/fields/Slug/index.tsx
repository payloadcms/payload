'use client'

import type { SlugFieldClient } from 'payload'

import { getTranslation } from '@payloadcms/translations'
import React, { useCallback, useState } from 'react'
import { toast } from 'sonner'

import { Button } from '../../elements/Button/index.js'
import { FieldDescription } from '../../fields/FieldDescription/index.js'
import { FieldError } from '../../fields/FieldError/index.js'
import { FieldLabel } from '../../fields/FieldLabel/index.js'
import { useForm } from '../../forms/Form/index.js'
import { useField } from '../../forms/useField/index.js'
import { withCondition } from '../../forms/withCondition/index.js'
import { LockIcon } from '../../icons/Lock/index.js'
import { LockOpenIcon } from '../../icons/LockOpen/index.js'
import { RefreshIcon } from '../../icons/Refresh/index.js'
import { useDocumentInfo } from '../../providers/DocumentInfo/index.js'
import { useLocale } from '../../providers/Locale/index.js'
import { useServerFunctions } from '../../providers/ServerFunctions/index.js'
import { useTranslation } from '../../providers/Translation/index.js'
import './index.css'

const baseClass = 'slug-field-component'

type SlugFieldProps = {
  readonly field: SlugFieldClient
  readonly path?: string
  readonly schemaPath?: string
}

/**
 * @experimental This component is experimental and may change or be removed in the future. Use at your own risk.
 */
const SlugFieldComponent: React.FC<SlugFieldProps> = ({ field, path, schemaPath }) => {
  const { admin, label, required, useAsSlug } = field
  const { description, placeholder, readOnly: readOnlyFromProps } = admin || {}

  const { i18n, t } = useTranslation()

  const { id, collectionSlug, globalSlug } = useDocumentInfo()

  const { slugify } = useServerFunctions()

  const currentLocale = useLocale()
  const locale = currentLocale?.code

  const {
    path: fieldPath,
    setValue,
    showError,
    value,
  } = useField<string>({ path: path || field.name })

  const fieldID = `field-${fieldPath?.replace(/\./g, '__')}`
  const { getData, getDataByPath, getSiblingData } = useForm()

  const [isLocked, setIsLocked] = useState(true)

  /**
   * This method allows the user to generate their slug on demand, e.g. when they click the "generate" button.
   * It uses the `slugify` server function to gain access to their custom slugify function defined in their field config.
   */
  const handleGenerate = useCallback(
    async (e: React.MouseEvent<Element>) => {
      e.preventDefault()

      const siblingData = getSiblingData(fieldPath)

      // A sibling wins over a root field of the same name, even when it's empty (see generateSlug).
      const valueToSlugify =
        useAsSlug && (useAsSlug in siblingData ? siblingData[useAsSlug] : getDataByPath(useAsSlug))

      let formattedSlug: null | string | undefined

      try {
        formattedSlug = await slugify({
          id: id ?? undefined,
          collectionSlug,
          data: getData(),
          globalSlug,
          locale,
          path: fieldPath,
          schemaPath,
          siblingData,
          valueToSlugify,
        })
      } catch (_err) {
        toast.error(t('error:unspecific'))
        return
      }

      // The row may have been moved or removed while the request was pending.
      if (getSiblingData(fieldPath).id !== siblingData.id) {
        return
      }

      // Globals and nested slugs have no counter fallback. Keep the current value if empty.
      if (formattedSlug === null || formattedSlug === undefined || formattedSlug === '') {
        return
      }

      /**
       * The result may be the same as the current value, and if so, we don't want to trigger a re-render.
       */
      if (value !== formattedSlug) {
        setValue(formattedSlug)
      }
    },
    [
      setValue,
      value,
      useAsSlug,
      getData,
      slugify,
      getDataByPath,
      getSiblingData,
      id,
      collectionSlug,
      globalSlug,
      locale,
      fieldPath,
      schemaPath,
      t,
    ],
  )

  const toggleLock = useCallback((e: React.MouseEvent<Element>) => {
    e.preventDefault()
    setIsLocked((prev) => !prev)
  }, [])

  const handleChange = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      setValue(e.target.value)
    },
    [setValue],
  )

  const isReadOnly = Boolean(readOnlyFromProps || isLocked)

  return (
    <div
      className={[
        'field-type',
        baseClass,
        showError && `${baseClass}--error`,
        isLocked && `${baseClass}--locked`,
        readOnlyFromProps && `${baseClass}--read-only`,
      ]
        .filter(Boolean)
        .join(' ')}
    >
      <FieldLabel htmlFor={fieldID} label={label} required={required} />
      <div className={`${baseClass}__wrap`}>
        <FieldError path={fieldPath} showError={showError} />

        <div
          className={[
            'form-input-group',
            `${baseClass}__input-container`,
            showError && 'form-input-group-error',
          ]
            .filter(Boolean)
            .join(' ')}
        >
          <input
            aria-label={getTranslation(label, i18n) || path}
            className={`form-input ${baseClass}__input`}
            disabled={isReadOnly}
            id={fieldID}
            name={fieldPath}
            onChange={handleChange}
            placeholder={getTranslation(placeholder, i18n)}
            type="text"
            value={value || ''}
          />

          {!readOnlyFromProps && (
            <div className={`${baseClass}__actions`}>
              {!isLocked && (
                <Button
                  aria-label={t('authentication:generate')}
                  buttonStyle="ghost"
                  className={`${baseClass}__action-btn`}
                  icon={<RefreshIcon />}
                  id={`${fieldID}-generate`}
                  margin={false}
                  onClick={handleGenerate}
                />
              )}
              <Button
                aria-label={isLocked ? t('general:unlock') : t('general:lock')}
                buttonStyle="ghost"
                className={`${baseClass}__action-btn`}
                icon={isLocked ? <LockIcon size={16} /> : <LockOpenIcon size={16} />}
                id={`${fieldID}-lock`}
                margin={false}
                onClick={toggleLock}
              />
            </div>
          )}
        </div>

        <FieldDescription description={description} path={fieldPath} />
      </div>
    </div>
  )
}

export const SlugField = withCondition(SlugFieldComponent)
