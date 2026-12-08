import { BadgeCheck, MapPin, MessageSquare, Navigation, Star } from 'lucide-react'
import { notificationCategories, type NotificationItem } from './notifications'

function EventIcon({ item }: { item: NotificationItem }) {
  if (item.kind.startsWith('review_')) return <Star size={18} aria-hidden />
  if (item.kind === 'professional_approve') return <BadgeCheck size={18} aria-hidden />
  if (item.target === 'negotiation') return <MessageSquare size={18} aria-hidden />
  if (item.kind === 'journey_arrived') return <MapPin size={18} aria-hidden />
  if (item.kind === 'journey_started') return <Navigation size={18} aria-hidden />
  const { icon: Icon } = notificationCategories[item.category] ?? notificationCategories.reports
  return <Icon size={18} aria-hidden />
}

export function NotificationGlyph({ item }: { item: NotificationItem }) {
  return <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-primary-100 text-primary-800"><EventIcon item={item} /></span>
}
