import { useState, type FocusEvent } from 'react'
import { FormField } from '@/components/ui/FormField'
import { Input } from '@/components/ui/Input'
import { Textarea } from '@/components/ui/Textarea'
import { MAX_WORKER_CATEGORIES } from '@/services/profile.service'
import type { CatalogCategory } from '@/types/profile'
import { validateIdentity, type RegistrationDraft } from '../registrationDraft'
import {
  DESCRIPTION_MAX, EXPERIENCE_MAX, PROFESSION_MAX, requiresRate,
  validateCategorySelection, validatePersonalInfo, validateWorkerProfessional,
} from '../validation'
import { CategorySelector } from './CategorySelector'
import { PricingModeSelector } from './PricingModeSelector'

export function RegistrationPersonalFields({ values, email, onChange }: {
  values: RegistrationDraft['personal']
  email: string | null
  onChange: (value: RegistrationDraft['personal']) => void
}) {
  const [touched, setTouched] = useState<Partial<Record<keyof typeof values, boolean>>>({})
  const errors = validatePersonalInfo(values)
  const fields = [
    { name: 'firstName', label: 'Nombre', autoComplete: 'given-name', maxLength: 60 },
    { name: 'lastName', label: 'Apellido', autoComplete: 'family-name', maxLength: 60 },
    { name: 'phone', label: 'Celular', autoComplete: 'tel', maxLength: 25 },
  ] as const

  return (
    <div className="grid min-w-0 gap-4 sm:grid-cols-2">
      {fields.map(({ name, label, autoComplete, maxLength }) => (
        <FormField key={name} id={`registro-${name}`} label={label} required
          error={touched[name] ? errors[name] : undefined}
          hint={name === 'phone' ? 'Usa tu celular de 8 dígitos. Tu número se mantiene privado.' : undefined}>
          {(control) => (
            <Input {...control} aria-required="true" value={values[name]} autoComplete={autoComplete} maxLength={maxLength}
              type={name === 'phone' ? 'tel' : 'text'}
              onChange={(event) => onChange({ ...values, [name]: event.target.value })}
              onBlur={() => setTouched((previous) => ({ ...previous, [name]: true }))} />
          )}
        </FormField>
      ))}
      {email && <FormField id="registro-correo" label="Correo electrónico" hint="Este correo está vinculado a tu inicio de sesión.">
        {(control) => <Input {...control} className="bg-surface-muted" value={email} readOnly />}
      </FormField>}
    </div>
  )
}

export function RegistrationProfessionalFields({ values, selected, categories, onChange, onCategoriesChange }: {
  values: RegistrationDraft['professional']
  selected: string[]
  categories: CatalogCategory[]
  onChange: (value: RegistrationDraft['professional']) => void
  onCategoriesChange: (ids: string[]) => void
}) {
  const [touched, setTouched] = useState<Partial<Record<keyof typeof values | 'categories', boolean>>>({})
  const errors = validateWorkerProfessional(values, false)
  const activeSelection = selected.filter((id) => categories.some((category) => category.id === id))
  const blur = (name: keyof typeof touched) => () => setTouched((previous) => ({ ...previous, [name]: true }))

  return (
    <div className="flex min-w-0 flex-col gap-5">
      <div className="grid gap-4 sm:grid-cols-[2fr_1fr]">
        <FormField id="registro-oficio" label="¿A qué te dedicas?" required error={touched.profession ? errors.profession : undefined}>
          {(control) => <Input {...control} aria-required="true" value={values.profession} maxLength={PROFESSION_MAX}
            placeholder="Ej. Electricista domiciliario" onBlur={blur('profession')}
            onChange={(event) => onChange({ ...values, profession: event.target.value })} />}
        </FormField>
        <FormField id="registro-experiencia" label="Años de experiencia" required error={touched.experienceYears ? errors.experienceYears : undefined}>
          {(control) => <Input {...control} aria-required="true" value={values.experienceYears} type="number" inputMode="numeric"
            min={0} max={EXPERIENCE_MAX} step={1} onBlur={blur('experienceYears')}
            onChange={(event) => onChange({ ...values, experienceYears: event.target.value })} />}
        </FormField>
      </div>
      <FormField id="registro-servicios" label="Cuéntanos qué trabajos realizas" required
        error={touched.description ? errors.description : undefined}
        hint="Ej. Instalo tomas eléctricas y reparo fallas de iluminación. Escribe al menos 30 caracteres.">
        {(control) => <Textarea {...control} aria-required="true" value={values.description} rows={3} maxLength={DESCRIPTION_MAX}
          onBlur={blur('description')} onChange={(event) => onChange({ ...values, description: event.target.value })} />}
      </FormField>
      <CategorySelector id="registro-categorias" categories={categories} selected={activeSelection} max={MAX_WORKER_CATEGORIES}
        error={touched.categories ? validateCategorySelection(activeSelection) : undefined}
        onChange={(ids) => { blur('categories')(); onCategoriesChange(ids) }} />
      <PricingModeSelector name="registro-cobro" value={values.pricingMode} onChange={(pricingMode) => onChange({
        ...values, pricingMode, baseRateBob: requiresRate(pricingMode) ? values.baseRateBob : '',
      })} />
      {requiresRate(values.pricingMode) && (
        <FormField id="registro-tarifa" label="¿Cuánto cobras aproximadamente? (Bs)" required
          error={touched.baseRateBob ? errors.baseRateBob : undefined} hint="Indica un monto de referencia. Ej. 80">
          {(control) => <Input {...control} aria-required="true" value={values.baseRateBob} inputMode="decimal" maxLength={9}
            onBlur={blur('baseRateBob')} onChange={(event) => onChange({ ...values, baseRateBob: event.target.value })} />}
        </FormField>
      )}
    </div>
  )
}

export function RegistrationIdentityFields({ values, registered, onChange, onEditing }: {
  values: RegistrationDraft['identity']
  registered: boolean
  onChange: (value: RegistrationDraft['identity']) => void
  onEditing: (editing: boolean) => void
}) {
  const [touched, setTouched] = useState(false)
  const { numberError, complementError } = validateIdentity(values)
  const hasValues = Boolean(values.number.trim() || values.complement.trim())

  function leaveFields(event: FocusEvent<HTMLDivElement>) {
    if (event.currentTarget.contains(event.relatedTarget)) return
    setTouched(true)
    onEditing(false)
  }

  return (
    <div className="flex flex-col gap-3">
      {registered && <p className="text-body text-ink-muted">Tu número está guardado. Escribe el número y su complemento solo si necesitas corregirlos.</p>}
      <div className="grid gap-4 sm:grid-cols-2" onFocus={() => onEditing(true)} onBlur={leaveFields}>
        <FormField id="registro-carnet" label="Número de carnet" required={!registered}
          error={touched && (hasValues || !registered) ? numberError : undefined}>
          {(control) => <Input {...control} aria-required={!registered} value={values.number} autoComplete="off" inputMode="numeric"
            maxLength={29} onChange={(event) => onChange({ ...values, number: event.target.value })} />}
        </FormField>
        <FormField id="registro-complemento" label="Complemento (si corresponde)" error={touched && hasValues ? complementError : undefined}
          hint="Escríbelo tal como aparece en tu carnet.">
          {(control) => <Input {...control} value={values.complement} autoComplete="off" autoCapitalize="characters" spellCheck={false}
            maxLength={11} onChange={(event) => onChange({ ...values, complement: event.target.value })} />}
        </FormField>
      </div>
    </div>
  )
}
