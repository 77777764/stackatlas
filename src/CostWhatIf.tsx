import { useState } from 'react'
import { RotateCcw } from 'lucide-react'
import { annualCost, billsByCost, recurringCosts, renewalSpikes } from './costs'
import { renewalTiming } from './i18n'
import { daysUntil, renewalDate, type Renewal, type Resource } from './model'
import { usePreferences } from './preferences'

const topCount = 3

/** Simulates dropping bills. The choices live in this component only and are never saved. */
export function CostWhatIf({ resources, today }: { resources: Resource[]; today: string }) {
  const { t, money, date } = usePreferences()
  const [dropped, setDropped] = useState<ReadonlySet<string>>(new Set())
  const bills = billsByCost(resources)
  const kept = resources.filter((item) => !dropped.has(item.id))
  const total = recurringCosts(resources).annual
  const projected = recurringCosts(kept).annual
  const simulating = bills.some((item) => dropped.has(item.id))
  // Subtracting totals can leave a rounding residue, so add up the dropped bills instead.
  const saved = bills.reduce((sum, item) => dropped.has(item.id) ? sum + annualCost(item) : sum, 0)
  const spikes = renewalSpikes(kept, today)

  const toggle = (item: Renewal) => setDropped((current) => {
    const next = new Set(current)
    if (!next.delete(item.id)) next.add(item.id)
    return next
  })

  return (
    <section className="panel cost-what-if" id="cost-what-if" aria-labelledby="cost-what-if-heading">
      <header className="panel-header">
        <div className="panel-heading"><h2 id="cost-what-if-heading">{t('Cost breakdown & what-if')}</h2></div>
        <button type="button" className="button" disabled={!simulating} onClick={() => setDropped(new Set())}><RotateCcw size={14} aria-hidden />{t('Restore all')}</button>
      </header>
      <p>{t('Clear a resource to preview the savings. Nothing is changed in your workspace.')}</p>
      <dl className="what-if-totals" aria-live="polite">
        <div><dt>{t('Projected monthly')}</dt><dd className="mono">{money(projected / 12)}</dd></div>
        <div><dt>{t('Projected annual')}</dt><dd className="mono">{money(projected)}</dd></div>
        <div data-saving={simulating || undefined}><dt>{t('Savings')}</dt><dd className="mono">{t('{month} / mo · {year} / yr', { month: money(saved / 12), year: money(saved) })}</dd></div>
      </dl>
      <div className="table-scroll">
        <table aria-label={t('Resources by annual cost')}>
          <thead><tr>
            <th scope="col">{t('Resource')}</th>
            <th scope="col">{t('Share')}</th>
            <th scope="col">{t('Monthly')}</th>
            <th scope="col">{t('Annual')}</th>
          </tr></thead>
          <tbody>{bills.map((item, index) => (
            <tr key={item.id} data-dropped={dropped.has(item.id) || undefined}>
              <th scope="row">
                <label><input type="checkbox" checked={!dropped.has(item.id)} onChange={() => toggle(item)} /><span className="mono">{item.name}</span></label>
                {index < topCount && <span className="what-if-top">{t('Top {rank}', { rank: index + 1 })}</span>}
              </th>
              <td className="mono">{Math.round(annualCost(item) / total * 100)}%</td>
              <td className="mono">{money(annualCost(item) / 12)}</td>
              <td className="mono">{money(annualCost(item))}</td>
            </tr>
          ))}</tbody>
        </table>
      </div>
      <div className="what-if-spikes">
        <h3>{t('Annual bills due in the next 30 days')}</h3>
        {spikes.length === 0 ? <p>{t('No annual bills due in the next 30 days.')}</p> : <>
          <ul>{spikes.map((item) => (
            <li key={item.id}>
              <span className="mono">{item.name}</span>
              <span>{date(renewalDate(item))} · {renewalTiming(daysUntil(renewalDate(item), today), t)}</span>
              <strong className="mono">{money(annualCost(item))}</strong>
            </li>
          ))}</ul>
          <p>{t('{amount} in annual charges on top of your monthly bills.', { amount: money(spikes.reduce((sum, item) => sum + annualCost(item), 0)) })}</p>
        </>}
      </div>
    </section>
  )
}
