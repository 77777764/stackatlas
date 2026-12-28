import { useId } from 'react'
import { parseNameservers, reminderDays, resourceNameLimit, type Domain } from './model'
import { usePreferences } from './preferences'
import { Field } from './ui'

export type DomainDetails = Pick<Domain, 'registrar' | 'nameservers' | 'expiresOn' | 'sslExpiresOn'>

export function DomainFields({ domain, onChange }: {
  domain: DomainDetails
  onChange: (fields: Partial<DomainDetails>) => void
}) {
  const { t } = usePreferences()
  const sslHint = useId()
  return <>
    <Field label={t('Registrar')}>
      <input maxLength={resourceNameLimit} value={domain.registrar ?? ''} placeholder={t('Optional')}
        onChange={(event) => onChange({ registrar: event.target.value })} />
    </Field>
    <Field label={t('Nameservers')}>
      <textarea rows={2} spellCheck={false} defaultValue={domain.nameservers?.join('\n')} placeholder={'ns1.example.com\nns2.example.com'}
        onChange={(event) => onChange({ nameservers: parseNameservers(event.target.value) })} />
    </Field>
    <div className="field-grid">
      <Field label={t('Domain expiry date')}>
        <input required type="date" value={domain.expiresOn} onChange={(event) => onChange({ expiresOn: event.target.value })} />
      </Field>
      <Field label={t('SSL expiry date')}>
        <input type="date" aria-describedby={sslHint} value={domain.sslExpiresOn ?? ''} onChange={(event) => onChange({ sslExpiresOn: event.target.value || undefined })} />
      </Field>
      <small id={sslHint} className="ssl-hint">{t('Add an SSL date to see alerts {days} days before expiry.', { days: reminderDays.ssl })}</small>
    </div>
  </>
}
