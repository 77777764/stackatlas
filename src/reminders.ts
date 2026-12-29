import { makeTranslator, renewalTiming, type Language } from './i18n'
import { daysUntil, isRenewal, reminderDays, renewalEvents, type Resource } from './model'
import { claimReminder, db } from './storage'

export function dueReminders(resources: Resource[], today: string, language: Language) {
  const t = makeTranslator(language)
  return resources.filter(isRenewal).flatMap(renewalEvents).flatMap(({ resource, date, type }) => {
    const days = daysUntil(date, today)
    if (days < 0 || days > reminderDays[type]) return []
    // Preserve existing renewal receipts, even when both dates coincide.
    const key = `${today}:${resource.id}:${type === 'ssl' ? 'ssl:' : ''}${date}`
    const timing = renewalTiming(days, t)
    const body = type === 'ssl' ? `${t('SSL expiry')} · ${timing}` : timing
    return [{ key, title: `StackAtlas · ${resource.name}`, body }]
  })
}

export async function checkReminders(resources: Resource[], today: string, language: Language, isEnabled: () => boolean) {
  const canNotify = () => isEnabled() && typeof Notification !== 'undefined' && Notification.permission === 'granted'
  if (!canNotify()) return

  const upcoming = dueReminders(resources, today, language)
  if (!upcoming.length) return

  const registration = await navigator.serviceWorker?.getRegistration().catch(() => undefined)
  for (const { key, title, body } of upcoming) {
    if (!canNotify()) return
    if (!await claimReminder(key, today)) continue
    if (!canNotify()) {
      // Pausing while IndexedDB was busy should not consume this reminder.
      await db.reminders.delete(key)
      return
    }

    const options = { body, tag: key, icon: `${import.meta.env.BASE_URL}mark.svg` }
    try {
      if (registration?.active) await registration.showNotification(title, options)
      else new Notification(title, options)
    } catch (error) {
      await db.reminders.delete(key)
      throw error
    }
  }
}
