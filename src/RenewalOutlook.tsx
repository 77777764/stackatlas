import { useState } from 'react'
import { CalendarDays } from 'lucide-react'
import { monthlyBudget, renewalsWithin } from './costs'
import { renewalDate, type Renewal } from './model'
import { usePreferences } from './preferences'

type OutlookProps = {
  entries: Renewal[]
  today: string
  inspect: (item: Renewal) => void
  annual: number
  cap?: number
  save: (cap?: number) => void
  disabled: boolean
}

export function RenewalOutlook({ entries, today, inspect, annual, cap, save, disabled }: OutlookProps) {
  const { t, money, currency, date } = usePreferences()
  const [days, setDays] = useState(30)
  const due = renewalsWithin(entries, today, days)
  const budget = monthlyBudget(annual, cap)

  return (
    <section className="panel renewal-outlook" aria-label={t('Upcoming renewals')}>
      <div className="outlook-window">
        <label className="field">
          <span>{t('Renewal window')}</span>
          <select value={days} onChange={event => setDays(Number(event.target.value))}>
            {[30, 60, 90].map(value => <option key={value} value={value}>{t('Next {days} days', { days: value })}</option>)}
          </select>
        </label>
        {due.length ? <details key={days}>
          <summary><CalendarDays size={15} aria-hidden />{t('Renewals due: {count}', { count: due.length })}</summary>
          <ul>
            {due.map(item => <li key={item.id}>
              <button type="button" onClick={() => inspect(item)}>
                <span>{item.name}</span>
                <time dateTime={renewalDate(item)}>{date(renewalDate(item))}</time>
                <strong>{money(item.kind === 'domain' ? item.annualCost : item.amount)}</strong>
              </button>
            </li>)}
          </ul>
        </details> : <p>{t('No renewals in this window.')}</p>}
      </div>
      <div className="outlook-budget">
        <form onSubmit={event => {
          event.preventDefault()
          const input = event.currentTarget.elements.namedItem('cap') as HTMLInputElement
          save(input.valueAsNumber)
        }}>
          <label className="field">
            <span>{t('Monthly budget ({currency})', { currency })}</span>
            <input key={cap ?? 'unset'} name="cap" type="number" inputMode="decimal" required
              min="0.01" max="999999999" step="0.01" defaultValue={cap} disabled={disabled} placeholder={t('Optional')} />
          </label>
          <button type="submit" className="button" disabled={disabled}>{t('Save')}</button>
          {cap !== undefined && <button type="button" className="button" disabled={disabled} onClick={() => save(undefined)}>{t('Remove budget')}</button>}
        </form>
        {budget && cap !== undefined && <div role="status" className="budget-meter" data-over={budget.remaining < 0}>
          <p>{t('{spent} of {cap} per month', { spent: money(budget.spent), cap: money(cap) })}</p>
          <progress value={budget.percent} max={100} aria-label={t('Monthly budget used')} />
          <strong>{t(budget.remaining < 0 ? '{amount} over budget' : '{amount} remaining', { amount: money(Math.abs(budget.remaining)) })}</strong>
        </div>}
      </div>
    </section>
  )
}
