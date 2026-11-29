import { useCallback, useState, type FocusEvent, type FormEvent } from 'react'

/**
 * Manages accessible field validation state after user interaction:
 * - Never shows premature errors on mount or while typing before blur/submit.
 * - Clears errors immediately on input once valid.
 * - Focuses the first invalid field when form submission fails.
 */
export function useAccessibleForm() {
  const [touchedFields, setTouchedFields] = useState<Record<string, boolean>>({})
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({})
  const [submitted, setSubmitted] = useState(false)

  const validateElement = useCallback(
    (el: HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement): string => {
      el.setCustomValidity('')
      if (!el.validity.valid) {
        if (el.validity.valueMissing) {
          return el.dataset.missingMsg || 'This field is required.'
        }
        if (el.validity.tooShort) {
          const min = 'minLength' in el && el.minLength > 0 ? el.minLength : 1
          return el.dataset.shortMsg || `Enter at least ${min} characters.`
        }
        if (el.validity.patternMismatch || el.validity.typeMismatch) {
          return el.dataset.formatMsg || el.validationMessage || 'Enter a valid value.'
        }
        return el.validationMessage || 'Please check this field.'
      }
      return ''
    },
    [],
  )

  const handleBlur = useCallback(
    (event: FocusEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => {
      const el = event.currentTarget
      const name = el.name
      if (!name) return
      // Only flag on blur if the user edited the field or already attempted submit
      if (!el.value && !submitted && !touchedFields[name]) return
      setTouchedFields((prev) => ({ ...prev, [name]: true }))
      const msg = validateElement(el)
      setFieldErrors((prev) => ({ ...prev, [name]: msg }))
    },
    [submitted, touchedFields, validateElement],
  )

  const handleInput = useCallback(
    (event: FormEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => {
      const el = event.currentTarget
      const name = el.name
      if (!name) return
      if (touchedFields[name] || submitted || fieldErrors[name]) {
        const msg = validateElement(el)
        setFieldErrors((prev) => ({ ...prev, [name]: msg }))
      }
    },
    [fieldErrors, submitted, touchedFields, validateElement],
  )

  const validateFormOnSubmit = useCallback(
    (form: HTMLFormElement): boolean => {
      setSubmitted(true)
      const controls = Array.from(form.elements).filter(
        (node): node is HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement =>
          node instanceof HTMLInputElement ||
          node instanceof HTMLSelectElement ||
          node instanceof HTMLTextAreaElement,
      )

      const nextErrors: Record<string, string> = {}
      const nextTouched: Record<string, boolean> = {}
      let firstInvalid: HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement | null = null

      for (const control of controls) {
        if (!control.name) continue
        nextTouched[control.name] = true
        const msg = validateElement(control)
        nextErrors[control.name] = msg
        if (msg && !firstInvalid) {
          firstInvalid = control
        }
      }

      setTouchedFields((prev) => ({ ...prev, ...nextTouched }))
      setFieldErrors((prev) => ({ ...prev, ...nextErrors }))

      if (firstInvalid) {
        firstInvalid.focus()
        return false
      }
      return true
    },
    [validateElement],
  )

  const getFieldProps = useCallback(
    (name: string, hintId?: string, errorId?: string) => {
      const error = fieldErrors[name] || ''
      const isInvalid = Boolean(error)
      const describedBy = [hintId, isInvalid ? errorId : undefined]
        .filter(Boolean)
        .join(' ')

      return {
        'aria-invalid': isInvalid ? ('true' as const) : ('false' as const),
        'aria-describedby': describedBy || undefined,
        onBlur: handleBlur,
        onInput: handleInput,
        className: isInvalid ? 'field-input is-invalid-field' : 'field-input',
        error,
      }
    },
    [fieldErrors, handleBlur, handleInput],
  )

  const resetValidation = useCallback(() => {
    setTouchedFields({})
    setFieldErrors({})
    setSubmitted(false)
  }, [])

  return {
    fieldErrors,
    validateFormOnSubmit,
    getFieldProps,
    resetValidation,
  }
}
