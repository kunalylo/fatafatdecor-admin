'use client'

import { useEffect, useState } from 'react'
import {
  ShoppingBag, Users, Box, TrendingUp, Clock,
  CheckCircle2, AlertCircle, XCircle, RefreshCw, Gift, Sparkles
} from 'lucide-react'
import { api } from '../lib/constants'
import { useApp } from '../context/AppContext'

function StatCard({ icon: Icon, label, value, sub, color }) {
  return (
    <div className="glass-floating rounded-2xl p-5 flex items-center gap-4">
      <div className={`w-12 h-12 rounded-xl flex items-center justify-center shrink-0 ${color}`}>
        <Icon className="w-6 h-6 text-white" />
      </div>
      <div className="min-w-0">
        <p className="text-2xl font-extrabold text-gray-900">{value}</p>
        <p className="text-sm font-medium text-gray-600">{label}</p>
        {sub && <p className="text-xs text-gray-400 mt-0.5">{sub}</p>}
      </div>
    </div>
  )
}

const STATUS_COLORS = {
  pending:    'bg-yellow-100 text-yellow-700',
  assigned:   'bg-blue-100 text-blue-700',
  en_route:   'bg-indigo-100 text-indigo-700',
  arrived:    'bg-cyan-100 text-cyan-700',
  decorating: 'bg-purple-100 text-purple-700',
  delivered:  'bg-emerald-100 text-emerald-700',
  completed:  'bg-green-100 text-green-700',
  cancelled:  'bg-red-100 text-red-700',
}

export default function AdminDashboard() {
  const { user, setAdminTab, orders, setOrders, items, setItems, deliveryPersons, setDeliveryPersons, showToast } = useApp()
  const [referencesCount, setReferencesCount] = useState(0)
  const [giftOrders, setGiftOrders] = useState([])
  const [refreshing, setRefreshing] = useState(false)

  // Same permission gate AppContext uses for the initial load. The backend's requireAdmin
  // accepts any sub_admin without checking the granular `permissions` array, so these calls
  // would otherwise SUCCEED and surface counts a restricted sub-admin isn't meant to see.
  const isFullAdmin  = user?.role === 'admin'
  const perms        = user?.permissions || []
  const canOrders    = isFullAdmin || perms.includes('orders')
  const canGifts     = isFullAdmin || perms.includes('gifts')
  const canTeam      = isFullAdmin || perms.includes('delivery')
  const canInventory = isFullAdmin || ['inventory', 'items', 'kits', 'smart'].some(p => perms.includes(p))

  useEffect(() => {
    api('admin/references-stats').then(d => { if (!d.error) setReferencesCount(d.active || 0) })
    // Gift orders live in their own collection. The dashboard previously ignored them entirely,
    // so every headline number under-reported the business by the whole gift channel.
    if (canGifts) api('admin/gift-orders').then(d => { if (Array.isArray(d)) setGiftOrders(d) })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canGifts])

  // Refresh every tile this admin is allowed to see, not just the orders table.
  const refresh = async () => {
    setRefreshing(true)
    const [ordersData, refStats, team, inventory, gifts] = await Promise.all([
      canOrders    ? api('admin/orders')                       : null,
      api('admin/references-stats'),
      canTeam      ? api('delivery-persons')                   : null,
      canInventory ? api('admin/inventory/items?limit=200')     : null,
      canGifts     ? api('admin/gift-orders')                   : null,
    ])
    if (Array.isArray(ordersData)) setOrders(ordersData)
    if (!refStats.error)           setReferencesCount(refStats.active || 0)
    if (Array.isArray(team))       setDeliveryPersons(team)
    if (Array.isArray(inventory?.items)) setItems(inventory.items)
    if (Array.isArray(gifts))      setGiftOrders(gifts)
    setRefreshing(false)
    // Only the orders fetch can meaningfully fail here; if it wasn't attempted, report the refresh
    // as successful rather than blaming a call that never ran.
    const failed = canOrders && !Array.isArray(ordersData)
    showToast(failed ? (ordersData?.error || 'Refresh failed') : 'Dashboard refreshed', failed ? 'error' : 'success')
  }

  // Exclude unpaid drafts from BOTH channels (customer cancelled Razorpay before paying).
  const realOrders     = orders.filter(o => o.payment_status !== 'pending')
  const realGiftOrders = giftOrders.filter(o => o.payment_status !== 'pending')

  // One tagged stream so every headline number covers decoration AND gift orders.
  const allOrders = [
    ...realOrders.map(o     => ({ ...o, _kind: 'design', _amount: o.payment_amount || 0 })),
    ...realGiftOrders.map(o => ({ ...o, _kind: 'gift',   _amount: o.gift_total || o.payment_amount || 0 })),
  ]

  const designRevenue   = realOrders.reduce((s, o) => s + (o.payment_amount || 0), 0)
  const giftRevenue     = realGiftOrders.reduce((s, o) => s + (o.gift_total || o.payment_amount || 0), 0)
  const totalRevenue    = designRevenue + giftRevenue
  const pendingOrders   = allOrders.filter(o => o.delivery_status === 'pending').length
  const activeOrders    = allOrders.filter(o => ['assigned', 'en_route', 'arrived', 'decorating'].includes(o.delivery_status)).length
  const deliveredOrders = allOrders.filter(o => o.delivery_status === 'delivered' || o.delivery_status === 'completed').length
  const cancelledOrders = allOrders.filter(o => o.delivery_status === 'cancelled').length
  const activeTeam      = deliveryPersons.filter(dp => dp.is_active).length
  const partialPayments = realOrders.filter(o => o.payment_status === 'partial').length
  // Recent orders merges both channels so the newest activity is actually the newest.
  const recentOrders    = [...allOrders].sort((a, b) => new Date(b.created_at || 0) - new Date(a.created_at || 0)).slice(0, 10)

  return (
    <div className="p-6 space-y-6">

      {/* Header with Refresh */}
      <div className="flex items-center justify-between">
        <div>
          <p className="eyebrow text-gray-400">Overview</p>
          <h2 className="font-display text-3xl text-gray-900 leading-tight">Dash<span className="italic iridescent-text">board</span></h2>
        </div>
        <button
          onClick={refresh}
          disabled={refreshing}
          className="flex items-center gap-2 px-4 py-2 rounded-xl glass-card text-sm text-gray-600 hover:bg-white/70 transition-colors disabled:opacity-50"
        >
          <RefreshCw className={`w-4 h-4 ${refreshing ? 'animate-spin' : ''}`} />
          Refresh
        </button>
      </div>

      {/* Stats Grid — decoration + gift combined */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <StatCard
          icon={ShoppingBag}
          label="Total Orders"
          value={allOrders.length}
          sub={`${realOrders.length} design · ${realGiftOrders.length} gift`}
          color="bg-pink-500"
        />
        <StatCard
          icon={TrendingUp}
          label="Revenue Collected"
          value={`₹${totalRevenue.toLocaleString('en-IN')}`}
          sub={`₹${designRevenue.toLocaleString('en-IN')} design · ₹${giftRevenue.toLocaleString('en-IN')} gift`}
          color="bg-emerald-500"
        />
        <StatCard icon={Users} label="Team Members" value={deliveryPersons.length} sub={`${activeTeam} active`} color="bg-blue-500" />
        <StatCard icon={Box} label="Inventory" value={items.length.toLocaleString()} sub={`${referencesCount} live references`} color="bg-violet-500" />
      </div>

      {partialPayments > 0 && (
        <p className="text-xs text-gray-400 -mt-2">{partialPayments} design order{partialPayments === 1 ? '' : 's'} on partial payment</p>
      )}

      {/* Status Summary */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
        <div className="glass-floating rounded-2xl p-4 text-center">
          <Clock className="w-6 h-6 text-yellow-500 mx-auto mb-1" />
          <p className="text-2xl font-bold text-gray-900">{pendingOrders}</p>
          <p className="text-xs text-gray-500">Pending</p>
        </div>
        <div className="glass-floating rounded-2xl p-4 text-center">
          <AlertCircle className="w-6 h-6 text-blue-500 mx-auto mb-1" />
          <p className="text-2xl font-bold text-gray-900">{activeOrders}</p>
          <p className="text-xs text-gray-500">Active</p>
        </div>
        <div className="glass-floating rounded-2xl p-4 text-center">
          <CheckCircle2 className="w-6 h-6 text-green-500 mx-auto mb-1" />
          <p className="text-2xl font-bold text-gray-900">{deliveredOrders}</p>
          <p className="text-xs text-gray-500">Delivered</p>
        </div>
        <div className="glass-floating rounded-2xl p-4 text-center">
          <XCircle className="w-6 h-6 text-red-400 mx-auto mb-1" />
          <p className="text-2xl font-bold text-gray-900">{cancelledOrders}</p>
          <p className="text-xs text-gray-500">Cancelled</p>
        </div>
      </div>

      {/* Recent Orders Table */}
      <div className="glass-floating rounded-2xl overflow-hidden">
        <div className="px-6 py-4 border-b border-white/50 flex items-center justify-between">
          <h3 className="font-display text-lg text-gray-900">Recent Orders</h3>
          <button onClick={() => setAdminTab('orders')} className="text-xs text-gray-400 hover:text-pink-500 transition-colors">
            {allOrders.length} total — view all
          </button>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="bg-white/40 text-left">
                <th className="px-6 py-3 text-xs font-semibold text-gray-500 uppercase tracking-wide">Order</th>
                <th className="px-6 py-3 text-xs font-semibold text-gray-500 uppercase tracking-wide">Type</th>
                <th className="px-6 py-3 text-xs font-semibold text-gray-500 uppercase tracking-wide">Customer</th>
                <th className="px-6 py-3 text-xs font-semibold text-gray-500 uppercase tracking-wide">Amount</th>
                <th className="px-6 py-3 text-xs font-semibold text-gray-500 uppercase tracking-wide">Status</th>
                <th className="px-6 py-3 text-xs font-semibold text-gray-500 uppercase tracking-wide">Date</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-50">
              {recentOrders.length === 0 && (
                <tr><td colSpan={6} className="px-6 py-12 text-center text-gray-400 text-sm">No orders yet</td></tr>
              )}
              {recentOrders.map(order => {
                const isGift = order._kind === 'gift'
                const itemCount = (isGift ? order.gift_items : order.items || []).length
                return (
                <tr key={`${order._kind}-${order.id}`} className="hover:bg-gray-50 transition-colors">
                  <td className="px-6 py-4">
                    <p className="font-semibold text-gray-700 font-mono text-xs">{(order.id || '').slice(0, 8)}...</p>
                    <p className="text-xs text-gray-400">{itemCount} item(s)</p>
                  </td>
                  <td className="px-6 py-4">
                    <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold ${isGift ? 'bg-pink-50 text-pink-600' : 'bg-violet-50 text-violet-600'}`}>
                      {isGift ? <Gift className="w-3 h-3" /> : <Sparkles className="w-3 h-3" />}
                      {isGift ? 'Gift' : 'Design'}
                    </span>
                  </td>
                  <td className="px-6 py-4">
                    <p className="text-sm text-gray-700 truncate max-w-[160px]">{order.user_name || order.delivery_address || '—'}</p>
                    {order.user_name && order.delivery_address && (
                      <p className="text-[10px] text-gray-400 truncate max-w-[160px]">{order.delivery_address}</p>
                    )}
                    {order.delivery_slot && (
                      <p className="text-[10px] text-gray-400">
                        {order.delivery_slot.date} {order.delivery_slot.time_label || (order.delivery_slot.hour != null ? `${order.delivery_slot.hour}:00` : '')}
                      </p>
                    )}
                  </td>
                  <td className="px-6 py-4">
                    <p className="font-semibold text-gray-700">₹{(order._amount || 0).toLocaleString('en-IN')}</p>
                    <p className="text-xs text-gray-400 capitalize">{order.payment_status}</p>
                  </td>
                  <td className="px-6 py-4">
                    <span className={`inline-flex px-2.5 py-1 rounded-full text-xs font-semibold capitalize ${STATUS_COLORS[order.delivery_status] || 'bg-gray-100 text-gray-600'}`}>
                      {(order.delivery_status || 'unknown').replace(/_/g, ' ')}
                    </span>
                  </td>
                  <td className="px-6 py-4 text-xs text-gray-400 whitespace-nowrap">
                    {order.created_at ? new Date(order.created_at).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) : '—'}
                  </td>
                </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  )
}
