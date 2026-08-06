'use client'

// Shared summary row for the Orders screen's two tabs (design + gift) so both read the same.
// `orders` must already exclude unpaid drafts.

const ACTIVE_STATUSES = ['assigned', 'en_route', 'arrived', 'decorating']
const DONE_STATUSES   = ['delivered', 'completed']

export function orderStats(orders, amountOf) {
  const revenue = orders.reduce((s, o) => s + (amountOf(o) || 0), 0)
  return {
    total:     orders.length,
    pending:   orders.filter(o => o.delivery_status === 'pending').length,
    active:    orders.filter(o => ACTIVE_STATUSES.includes(o.delivery_status)).length,
    delivered: orders.filter(o => DONE_STATUSES.includes(o.delivery_status)).length,
    cancelled: orders.filter(o => o.delivery_status === 'cancelled').length,
    revenue,
  }
}

export default function OrderStats({ stats }) {
  const cards = [
    { label: 'Total Orders', value: stats.total,     tone: 'text-gray-900' },
    { label: 'Pending',      value: stats.pending,   tone: 'text-yellow-600' },
    { label: 'In Progress',  value: stats.active,    tone: 'text-blue-600' },
    { label: 'Delivered',    value: stats.delivered, tone: 'text-green-600' },
    { label: 'Revenue',      value: `₹${(stats.revenue || 0).toLocaleString('en-IN')}`, tone: 'text-pink-500' },
  ]
  return (
    <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
      {cards.map(c => (
        <div key={c.label} className="bg-white rounded-xl p-4 border border-gray-100 text-center">
          <p className={`text-2xl font-bold ${c.tone}`}>{c.value}</p>
          <p className="text-xs text-gray-500">{c.label}</p>
        </div>
      ))}
    </div>
  )
}
