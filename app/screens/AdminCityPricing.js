'use client'

// ── City Pricing ─────────────────────────────────────────────────────
// Cities carry a markup; designs are priced by AI from a photo and then marked up.
// A city whose NAME says "Normal" or "25%" takes its markup from the name — the
// backend writes that back into markup_percent on save, so the two never disagree.

import { useState, useEffect, useCallback, useRef } from 'react'
import { api } from '../lib/constants'
import { useApp } from '../context/AppContext'
import {
  MapPin, Plus, Pencil, Trash2, X, Loader2, AlertTriangle, ArrowLeft,
  Sparkles, Upload, ImageIcon, IndianRupee, Percent, ToggleLeft, ToggleRight,
  Check, Info, RefreshCw,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'

const MIN_PRICE = 3000
const MAX_PRICE = 300000

// Mirrors resolveMarkup() in ai_service/api/routes/city-pricing.js — used only to preview
// the effect while typing; the backend is always the authority on what gets stored.
function markupFromName(name) {
  const s = String(name || '').toLowerCase()
  const pct = s.match(/(\d+(?:\.\d+)?)\s*%/)
  if (pct) return Math.min(500, Math.max(0, Number(pct[1])))
  if (/\bnormal\b/.test(s)) return 0
  return null
}
const effectiveMarkup = (name, field) => {
  const fromName = markupFromName(name)
  return fromName !== null ? fromName : Math.min(500, Math.max(0, Number(field) || 0))
}
const applyMarkup = (base, pct) => Math.round((Number(base) || 0) * (1 + (Number(pct) || 0) / 100))
const inr = (n) => `₹${(Number(n) || 0).toLocaleString('en-IN')}`

// 64-bit difference hash — the design's fingerprint. Computed from a 9x8 greyscale
// thumbnail, so the same design re-saved, resized or re-encoded on another device still
// hashes to (almost) the same value. The server treats a <=6-bit difference as the same
// design and reuses its price, which is what stops one design getting three prices.
function dHashFromImage(img) {
  const c = document.createElement('canvas')
  c.width = 9; c.height = 8
  const ctx = c.getContext('2d', { willReadFrequently: true })
  ctx.drawImage(img, 0, 0, 9, 8)
  const d = ctx.getImageData(0, 0, 9, 8).data
  const grey = (i) => 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]
  let bits = ''
  for (let y = 0; y < 8; y++) {
    for (let x = 0; x < 8; x++) {
      bits += grey((y * 9 + x) * 4) > grey((y * 9 + x + 1) * 4) ? '1' : '0'
    }
  }
  let hex = ''
  for (let i = 0; i < 64; i += 4) hex += parseInt(bits.slice(i, i + 4), 2).toString(16)
  return hex
}

// Downscale in the browser so a 12MP phone photo doesn't become a 20MB request body,
// and fingerprint it from the SAME decoded bitmap while we have it.
function readImage(file, max = 1400, quality = 0.85) {
  return new Promise((resolve, reject) => {
    const canvas = document.createElement('canvas')
    const img = new Image()
    const reader = new FileReader()
    reader.onload = (ev) => { img.src = ev.target.result }
    img.onload = () => {
      let phash = ''
      try { phash = dHashFromImage(img) } catch { /* fingerprint is best-effort */ }
      let { width, height } = img
      if (width > max || height > max) {
        if (width > height) { height = Math.round(height * max / width); width = max }
        else { width = Math.round(width * max / height); height = max }
      }
      canvas.width = width; canvas.height = height
      canvas.getContext('2d').drawImage(img, 0, 0, width, height)
      resolve({ base64: canvas.toDataURL('image/jpeg', quality), phash })
    }
    img.onerror = reject
    reader.onerror = reject
    reader.readAsDataURL(file)
  })
}

export default function AdminCityPricing() {
  const { user, showToast } = useApp()
  // Adding, editing or deleting a CITY is full-admin only — a city's markup governs every
  // design priced under it. Everything INSIDE a city (uploading, pricing, managing designs)
  // stays open to sub-admins who hold the `citypricing` permission.
  const canManageCities = user?.role === 'admin'
  const [cities, setCities]     = useState([])
  const [fetching, setFetching] = useState(true)
  const [openCity, setOpenCity] = useState(null)

  const loadCities = useCallback(async (announce = false) => {
    setFetching(true)
    const d = await api('admin/pricing-cities')
    setFetching(false)
    if (Array.isArray(d)) {
      setCities(d)
      if (announce) showToast('Cities refreshed', 'success')
    } else if (d?.error) showToast(d.error, 'error')
  }, [showToast])

  useEffect(() => { loadCities() }, [loadCities])

  // Keep the open city's markup fresh after an edit so the design pricing panel is never stale.
  const current = openCity ? cities.find(c => c.id === openCity.id) || openCity : null

  if (current) {
    return (
      <CityDesigns
        city={current}
        onBack={() => { setOpenCity(null); loadCities() }}
      />
    )
  }

  return (
    <CityList
      cities={cities}
      fetching={fetching}
      canManageCities={canManageCities}
      onOpen={setOpenCity}
      onChanged={loadCities}
    />
  )
}

// ═══════════ CITY LIST ═══════════
function CityList({ cities, fetching, canManageCities, onOpen, onChanged }) {
  const { showToast } = useApp()
  const [editing, setEditing] = useState(null)   // { id?, name, markup_percent, active }
  const [saving, setSaving]   = useState(false)
  const [deleting, setDeleting] = useState(null)
  const [removing, setRemoving] = useState(false)

  const openCreate = () => setEditing({ name: '', markup_percent: 0, active: true })
  const openEdit   = (c) => setEditing({ id: c.id, name: c.name, markup_percent: c.markup_percent ?? 0, active: c.active !== false })

  const save = async () => {
    const name = String(editing.name || '').trim()
    if (!name) { showToast('City name is required', 'error'); return }
    const pct = Number(editing.markup_percent)
    if (Number.isNaN(pct) || pct < 0 || pct > 500) { showToast('Markup must be between 0 and 500%', 'error'); return }

    setSaving(true)
    const body = { name, markup_percent: pct, active: editing.active }
    const d = editing.id
      ? await api(`admin/pricing-cities/${editing.id}`, { method: 'PUT', body })
      : await api('admin/pricing-cities', { method: 'POST', body })
    setSaving(false)
    if (d?.error) { showToast(d.error, 'error'); return }
    showToast(
      d.repriced ? `Saved — ${d.design_count} design${d.design_count === 1 ? '' : 's'} re-priced at ${d.markup_percent}%` : (editing.id ? 'City updated' : 'City added'),
      'success',
    )
    setEditing(null)
    onChanged()
  }

  const remove = async () => {
    setRemoving(true)
    const d = await api(`admin/pricing-cities/${deleting.id}`, { method: 'DELETE' })
    setRemoving(false)
    if (d?.error) { showToast(d.error, 'error'); return }
    showToast(d.designs_deleted ? `City deleted with ${d.designs_deleted} design(s)` : 'City deleted', 'success')
    setDeleting(null)
    onChanged()
  }

  const previewPct = editing ? effectiveMarkup(editing.name, editing.markup_percent) : 0
  const nameDrives = editing ? markupFromName(editing.name) !== null : false

  return (
    <div className="p-6 space-y-6">
      {/* Header */}
      <div className="flex items-center justify-between flex-wrap gap-3">
        <div className="flex items-center gap-3">
          <div className="w-9 h-9 bg-pink-50 rounded-xl flex items-center justify-center">
            <MapPin className="w-5 h-5 text-pink-500" />
          </div>
          <div>
            <h3 className="font-display text-xl text-gray-900 leading-tight">City Pricing</h3>
            <p className="text-xs text-gray-400">
              Open a city to price decorations with AI · the city markup is applied on top
            </p>
          </div>
        </div>
        <div className="flex gap-2">
          <button
            onClick={() => onChanged(true)}
            className="flex items-center gap-1.5 px-3 py-2 rounded-xl bg-white border border-gray-200 text-gray-500 text-xs font-semibold hover:bg-gray-50 transition-colors"
          >
            <RefreshCw className="w-3.5 h-3.5" /> Refresh
          </button>
          {canManageCities && (
            <Button onClick={openCreate} className="btn-primary-luxury text-white border-0 rounded-xl h-9 px-3 flex items-center gap-1.5 text-sm">
              <Plus className="w-4 h-4" /> Add City
            </Button>
          )}
        </div>
      </div>

      {/* How the markup works */}
      <div className="flex items-start gap-2 px-4 py-3 bg-blue-50/70 border border-blue-100 rounded-xl">
        <Info className="w-4 h-4 text-blue-400 shrink-0 mt-0.5" />
        <p className="text-xs text-blue-700 leading-relaxed">
          Put the markup in the city name and it is used automatically — <strong>&ldquo;Ranchi Normal&rdquo;</strong> prices
          at the AI&rsquo;s best price, <strong>&ldquo;Delhi 25%&rdquo;</strong> adds 25% on top. A name without either
          falls back to the Markup field.{canManageCities && <> Changing a city&rsquo;s markup re-prices every design already saved under it.</>}
        </p>
      </div>

      {/* Grid */}
      {fetching ? (
        <div className="flex justify-center items-center py-16">
          <Loader2 className="w-6 h-6 animate-spin text-pink-400" />
        </div>
      ) : cities.length === 0 ? (
        <div className="glass-floating rounded-2xl text-center py-16">
          <MapPin className="w-10 h-10 text-gray-200 mx-auto mb-3" />
          <p className="text-gray-400 text-sm">No cities yet</p>
          {canManageCities && (
            <Button onClick={openCreate} variant="outline" className="mt-4 rounded-xl border-pink-200 text-pink-500">
              <Plus className="w-4 h-4 mr-2" /> Add First City
            </Button>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
          {cities.map(city => {
            const pct = city.markup_percent || 0
            const isActive = city.active !== false
            return (
              <div key={city.id} className={`bg-white rounded-2xl border-2 shadow-sm p-5 transition-all ${isActive ? 'border-green-100' : 'border-gray-100 opacity-60'}`}>
                <div className="flex items-start justify-between mb-3">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <div className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${isActive ? 'bg-green-100' : 'bg-gray-100'}`}>
                      <MapPin className={`w-5 h-5 ${isActive ? 'text-green-600' : 'text-gray-400'}`} />
                    </div>
                    <div className="min-w-0">
                      <p className="font-bold text-gray-800 text-sm leading-tight truncate">{city.name}</p>
                      <p className="text-xs text-gray-400">{city.design_count || 0} design{city.design_count === 1 ? '' : 's'}</p>
                    </div>
                  </div>
                  <span className={`shrink-0 text-[11px] font-bold px-2 py-1 rounded-full ${pct > 0 ? 'bg-amber-50 text-amber-600' : 'bg-green-50 text-green-600'}`}>
                    {pct > 0 ? `+${pct}%` : 'Normal'}
                  </span>
                </div>

                <p className="text-[11px] text-gray-400 mb-3">
                  {pct > 0
                    ? <>e.g. a {inr(10000)} design sells at <strong className="text-gray-600">{inr(applyMarkup(10000, pct))}</strong></>
                    : <>priced at the AI&rsquo;s best price, no markup</>}
                </p>

                <button
                  onClick={() => onOpen(city)}
                  className="w-full flex items-center justify-center gap-1.5 py-2.5 mb-2 rounded-xl btn-primary-luxury text-white text-xs font-bold"
                >
                  <Sparkles className="w-3.5 h-3.5" /> Open &amp; price designs
                </button>
                {canManageCities && (
                  <div className="flex gap-2">
                    <button onClick={() => openEdit(city)} className="flex-1 flex items-center justify-center gap-1.5 py-2 rounded-xl bg-blue-50 text-blue-500 text-xs font-semibold hover:bg-blue-100 transition-colors">
                      <Pencil className="w-3.5 h-3.5" /> Edit
                    </button>
                    <button onClick={() => setDeleting(city)} className="flex-1 flex items-center justify-center gap-1.5 py-2 rounded-xl bg-red-50 text-red-400 text-xs font-semibold hover:bg-red-100 transition-colors">
                      <Trash2 className="w-3.5 h-3.5" /> Delete
                    </button>
                  </div>
                )}
              </div>
            )
          })}
        </div>
      )}

      {/* Add / Edit modal */}
      {editing && (
        <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl shadow-2xl w-full max-w-md max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between p-5 border-b border-gray-100">
              <div className="flex items-center gap-3">
                <div className="w-9 h-9 bg-pink-50 rounded-xl flex items-center justify-center">
                  <MapPin className="w-5 h-5 text-pink-500" />
                </div>
                <h3 className="font-bold text-gray-800">{editing.id ? 'Edit City' : 'Add City'}</h3>
              </div>
              <button onClick={() => setEditing(null)} className="w-8 h-8 rounded-xl bg-gray-100 flex items-center justify-center hover:bg-gray-200">
                <X className="w-4 h-4 text-gray-500" />
              </button>
            </div>

            <div className="p-5 space-y-4">
              <div>
                <label className="text-xs font-semibold text-gray-500 mb-1.5 block">City Name <span className="text-red-400">*</span></label>
                <Input
                  placeholder="e.g. Ranchi Normal, Delhi 25%"
                  value={editing.name}
                  onChange={e => setEditing(p => ({ ...p, name: e.target.value }))}
                  className="h-11 rounded-xl border-gray-200"
                  onKeyDown={e => e.key === 'Enter' && save()}
                />
                <p className="text-[11px] text-gray-400 mt-1">
                  Include &ldquo;Normal&rdquo; or a percentage like &ldquo;25%&rdquo; to set the markup from the name.
                </p>
              </div>

              <div>
                <label className="text-xs font-semibold text-gray-500 mb-1.5 block">Markup %</label>
                <div className="relative">
                  <Percent className="w-4 h-4 text-gray-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <Input
                    type="number" min="0" max="500" step="0.5"
                    value={editing.markup_percent}
                    onChange={e => setEditing(p => ({ ...p, markup_percent: e.target.value }))}
                    disabled={nameDrives}
                    className="pl-9 h-11 rounded-xl border-gray-200 disabled:bg-gray-50 disabled:text-gray-400"
                  />
                </div>
                {nameDrives && (
                  <p className="text-[11px] text-amber-600 mt-1 flex items-center gap-1">
                    <Info className="w-3 h-3" /> Locked to <strong>{previewPct}%</strong> by the city name.
                  </p>
                )}
              </div>

              {/* Live effect */}
              <div className="bg-gray-50 rounded-xl p-3 space-y-1">
                <p className="text-[11px] font-semibold text-gray-500 uppercase tracking-wide">Effect on pricing</p>
                <div className="flex items-center justify-between text-sm">
                  <span className="text-gray-500">Markup applied</span>
                  <span className="font-bold text-gray-800">{previewPct > 0 ? `+${previewPct}%` : 'Normal (0%)'}</span>
                </div>
                <div className="flex items-center justify-between text-sm">
                  <span className="text-gray-500">A {inr(10000)} design sells at</span>
                  <span className="font-bold text-pink-500">{inr(applyMarkup(10000, previewPct))}</span>
                </div>
              </div>

              <button
                type="button"
                onClick={() => setEditing(p => ({ ...p, active: !p.active }))}
                className={`flex items-center justify-between w-full px-4 py-3 rounded-xl border transition-colors ${editing.active ? 'border-green-200 bg-green-50' : 'border-gray-200 bg-white'}`}
              >
                <span className="text-sm font-semibold text-gray-700">Active</span>
                {editing.active ? <ToggleRight className="w-6 h-6 text-green-500" /> : <ToggleLeft className="w-6 h-6 text-gray-300" />}
              </button>
            </div>

            <div className="p-5 pt-0 flex gap-3">
              <Button variant="outline" onClick={() => setEditing(null)} className="flex-1 h-11 rounded-xl border-gray-200">Cancel</Button>
              <Button onClick={save} disabled={saving} className="flex-1 h-11 rounded-xl btn-primary-luxury text-white border-0">
                {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : (editing.id ? 'Save Changes' : 'Add City')}
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* Delete confirm */}
      {deleting && (
        <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl shadow-2xl w-full max-w-sm p-6">
            <div className="flex items-center gap-3 mb-4">
              <div className="w-10 h-10 bg-red-100 rounded-xl flex items-center justify-center shrink-0">
                <AlertTriangle className="w-5 h-5 text-red-500" />
              </div>
              <div>
                <h3 className="font-bold text-gray-800">Delete City?</h3>
                <p className="text-xs text-gray-400">This action cannot be undone</p>
              </div>
            </div>
            <p className="text-sm text-gray-600 mb-5">
              Remove <span className="font-semibold text-gray-800">{deleting.name}</span>
              {deleting.design_count > 0 && <> and its <span className="font-semibold text-red-600">{deleting.design_count} saved design{deleting.design_count === 1 ? '' : 's'}</span></>}?
            </p>
            <div className="flex gap-3">
              <Button variant="outline" onClick={() => setDeleting(null)} className="flex-1 h-11 rounded-xl border-gray-200">Cancel</Button>
              <Button onClick={remove} disabled={removing} className="flex-1 h-11 rounded-xl bg-red-500 hover:bg-red-600 text-white border-0">
                {removing ? <Loader2 className="w-4 h-4 animate-spin" /> : 'Delete'}
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

// ═══════════ CITY DETAIL — upload, AI price, save ═══════════
function CityDesigns({ city, onBack }) {
  const { showToast } = useApp()
  const pct = city.markup_percent || 0

  const [designs, setDesigns]   = useState([])
  const [fetching, setFetching] = useState(true)
  const [analyzing, setAnalyzing] = useState(false)
  const [draft, setDraft]       = useState(null)   // AI result under review
  const [saving, setSaving]     = useState(false)
  const [deleting, setDeleting] = useState(null)
  const [dragOver, setDragOver] = useState(false)
  const [lastFile, setLastFile] = useState(null)   // kept so "Re-price" can re-send the photo
  const fileRef = useRef(null)

  const load = useCallback(async () => {
    setFetching(true)
    const d = await api(`admin/city-designs?city_id=${encodeURIComponent(city.id)}`)
    setFetching(false)
    if (Array.isArray(d)) setDesigns(d)
    else if (d?.error) showToast(d.error, 'error')
  }, [city.id, showToast])

  useEffect(() => { load() }, [load])

  const handleFile = async (file, force = false) => {
    if (!file) return
    if (!file.type.startsWith('image/')) { showToast('Please select an image file', 'error'); return }
    if (file.size > 20 * 1024 * 1024)    { showToast('Image must be under 20MB', 'error'); return }

    setAnalyzing(true)
    setDraft(null)
    setLastFile(file)
    try {
      const { base64, phash } = await readImage(file)
      const d = await api('admin/city-designs/analyze', {
        method: 'POST',
        body: { image_base64: base64, city_id: city.id, phash, force },
      })
      if (d?.error) { showToast(d.error, 'error'); return }
      setDraft({ ...d, base_price: String(d.base_price) })
      showToast(
        d.reused
          ? `Same design as before — reusing ${inr(d.final_price)}`
          : `Priced at ${inr(d.final_price)} — review and save`,
        'success',
      )
    } catch {
      showToast('Could not read that image. Try another file.', 'error')
    } finally {
      setAnalyzing(false)
      if (fileRef.current) fileRef.current.value = ''
    }
  }

  const draftBase  = Math.round(Number(draft?.base_price) || 0)
  const draftFinal = applyMarkup(draftBase, pct)
  const priceValid = draftBase >= MIN_PRICE && draftBase <= MAX_PRICE

  const saveDraft = async () => {
    if (!String(draft.name || '').trim()) { showToast('Design name is required', 'error'); return }
    if (!priceValid) { showToast(`Base price must be between ${inr(MIN_PRICE)} and ${inr(MAX_PRICE)}`, 'error'); return }
    setSaving(true)
    const d = await api('admin/city-designs', {
      method: 'POST',
      body: {
        city_id: city.id,
        name: draft.name,
        description: draft.description,
        image: draft.image,
        occasion: draft.occasion,
        setup_type: draft.setup_type,
        complexity: draft.complexity,
        base_price: draftBase,
        // The fingerprint travels with the save so this design keeps THIS price next time —
        // including a price the admin corrected by hand just now.
        image_sha256: draft.image_sha256,
        phash: draft.phash,
        ai: {
          items: draft.items, items_total: draft.items_total,
          setup_time_minutes: draft.setup_time_minutes, price_reasoning: draft.price_reasoning,
          closest_comparable: draft.closest_comparable,
        },
      },
    })
    setSaving(false)
    if (d?.error) { showToast(d.error, 'error'); return }
    showToast(`Saved at ${inr(d.final_price)}`, 'success')
    setDraft(null)
    load()
  }

  const removeDesign = async () => {
    const d = await api(`admin/city-designs/${deleting.id}`, { method: 'DELETE' })
    if (d?.error) { showToast(d.error, 'error'); return }
    showToast('Design deleted', 'success')
    setDeleting(null)
    load()
  }

  return (
    <div className="p-6 space-y-5">
      {/* Header */}
      <div className="flex items-center justify-between flex-wrap gap-3">
        <button onClick={onBack} className="flex items-center gap-2 text-sm text-gray-600 hover:text-gray-900">
          <ArrowLeft className="w-4 h-4" /> All cities
        </button>
        <div className="flex items-center gap-3">
          <div className="text-right">
            <p className="font-display text-xl text-gray-900 leading-tight">{city.name}</p>
            <p className="text-xs text-gray-400">{designs.length} design{designs.length === 1 ? '' : 's'}</p>
          </div>
          <span className={`text-xs font-bold px-3 py-1.5 rounded-full ${pct > 0 ? 'bg-amber-50 text-amber-600' : 'bg-green-50 text-green-600'}`}>
            {pct > 0 ? `+${pct}% markup` : 'Normal price'}
          </span>
        </div>
      </div>

      {/* Upload */}
      <div
        onDragOver={e => { e.preventDefault(); setDragOver(true) }}
        onDragLeave={() => setDragOver(false)}
        onDrop={e => { e.preventDefault(); setDragOver(false); handleFile(e.dataTransfer.files?.[0]) }}
        onClick={() => !analyzing && fileRef.current?.click()}
        className={`border-2 border-dashed rounded-2xl p-8 text-center transition-all ${
          analyzing ? 'border-pink-300 bg-pink-50/40 cursor-wait'
            : dragOver ? 'border-pink-500 bg-pink-50/60 cursor-pointer'
            : 'border-gray-200 bg-white hover:border-pink-300 hover:bg-pink-50/30 cursor-pointer'
        }`}
      >
        <input ref={fileRef} type="file" accept="image/*" className="hidden" onChange={e => handleFile(e.target.files?.[0])} />
        {analyzing ? (
          <>
            <Loader2 className="w-10 h-10 text-pink-400 mx-auto mb-3 animate-spin" />
            <p className="text-sm font-semibold text-gray-700 mb-1">Analysing the decoration…</p>
            <p className="text-xs text-gray-500">Identifying every element, costing the materials and pricing it (~15s)</p>
          </>
        ) : (
          <>
            <Upload className="w-10 h-10 text-gray-300 mx-auto mb-3" />
            <p className="text-sm font-semibold text-gray-700 mb-1">Drop a decoration photo, or click to browse</p>
            <p className="text-xs text-gray-500">
              AI writes the name and description and prices it for <strong>{city.name}</strong>
            </p>
          </>
        )}
      </div>

      {/* AI draft under review */}
      {draft && (
        <div className="glass-floating rounded-2xl p-5 space-y-4">
          <div className="flex items-center gap-2">
            <Sparkles className="w-5 h-5 text-pink-500" />
            <h4 className="font-display text-xl text-gray-900">
              {draft.reused ? 'Known design — same price as before' : 'AI Result — review & save'}
            </h4>
          </div>

          {draft.reused && (
            <div className="flex items-start gap-2 px-4 py-3 bg-green-50 border border-green-100 rounded-xl">
              <Check className="w-4 h-4 text-green-500 shrink-0 mt-0.5" />
              <p className="text-xs text-green-700 leading-relaxed">{draft.reused_note}</p>
            </div>
          )}

          <div className="flex flex-col md:flex-row gap-5">
            <div className="md:w-56 shrink-0">
              {draft.image
                ? <img src={draft.image} alt="" className="w-full h-44 object-cover rounded-xl border border-gray-200" />
                : <div className="w-full h-44 rounded-xl bg-gray-50 border border-dashed border-gray-300 flex items-center justify-center"><ImageIcon className="w-6 h-6 text-gray-300" /></div>}
              {(draft.occasion || draft.complexity) && (
                <div className="flex flex-wrap gap-1.5 mt-2">
                  {draft.occasion && <span className="text-[10px] bg-purple-50 text-purple-600 font-semibold px-2 py-0.5 rounded-full capitalize">{String(draft.occasion).replace(/_/g, ' ')}</span>}
                  {draft.complexity && <span className="text-[10px] bg-blue-50 text-blue-600 font-semibold px-2 py-0.5 rounded-full capitalize">{draft.complexity}</span>}
                  {draft.setup_time_minutes > 0 && <span className="text-[10px] bg-gray-100 text-gray-500 font-semibold px-2 py-0.5 rounded-full">{draft.setup_time_minutes} min setup</span>}
                </div>
              )}
            </div>

            <div className="flex-1 space-y-3 min-w-0">
              <div>
                <label className="text-xs font-semibold text-gray-500 mb-1.5 block">Design Name <span className="text-red-400">*</span></label>
                <Input value={draft.name} onChange={e => setDraft(p => ({ ...p, name: e.target.value }))} className="h-11 rounded-xl border-gray-200" />
              </div>
              <div>
                <label className="text-xs font-semibold text-gray-500 mb-1.5 block">Description</label>
                <textarea
                  value={draft.description}
                  onChange={e => setDraft(p => ({ ...p, description: e.target.value }))}
                  className="w-full h-24 rounded-xl border border-gray-200 p-3 text-sm outline-none resize-none focus:ring-2 focus:ring-pink-300"
                />
              </div>
            </div>
          </div>

          {/* Price breakdown */}
          <div className="bg-gray-50 rounded-xl p-4 space-y-2">
            <p className="text-[11px] font-semibold text-gray-500 uppercase tracking-wide">Pricing</p>
            {/* The elements ARE the price — no multiplier, no separate labour line. Each charge
                is all-in (rent + material + labour) exactly as the Ranchi market quotes it. */}
            {(draft.items || []).length > 0 && (
              <div className="space-y-1 pb-1">
                {draft.items.map((it, i) => (
                  <div key={i} className="flex justify-between text-xs text-gray-500 gap-3">
                    <span className="truncate">
                      {it.name}
                      {it.detail && <span className="text-gray-400"> · {it.detail}</span>}
                    </span>
                    <span className="shrink-0 tabular-nums">{inr(it.charge ?? it.line_cost ?? 0)}</span>
                  </div>
                ))}
                <div className="flex justify-between text-xs font-semibold text-gray-600 pt-1 border-t border-gray-200">
                  <span>{draft.items.length} element{draft.items.length === 1 ? '' : 's'}, all-in</span>
                  <span className="tabular-nums">{inr(draft.items_total ?? draft.derived_price)}</span>
                </div>
              </div>
            )}
            <div className="flex items-center justify-between gap-3">
              <span className="text-sm text-gray-600 shrink-0">Base price (normal)</span>
              <div className="relative w-40">
                <IndianRupee className="w-3.5 h-3.5 text-gray-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <Input
                  type="number" min={MIN_PRICE} max={MAX_PRICE}
                  value={draft.base_price}
                  onChange={e => setDraft(p => ({ ...p, base_price: e.target.value }))}
                  className={`pl-8 h-10 rounded-xl text-right font-bold ${priceValid ? 'border-gray-200' : 'border-red-300 bg-red-50'}`}
                />
              </div>
            </div>
            <div className="flex items-center justify-between text-sm">
              <span className="text-gray-600">{city.name} markup</span>
              <span className={`font-bold ${pct > 0 ? 'text-amber-600' : 'text-green-600'}`}>{pct > 0 ? `+${pct}%` : 'Normal (0%)'}</span>
            </div>
            <div className="flex items-center justify-between pt-2 border-t border-gray-200">
              <span className="font-bold text-gray-800">Final price for {city.name}</span>
              <span className="text-xl font-extrabold text-pink-500">{inr(draftFinal)}</span>
            </div>
            {!priceValid && (
              <p className="text-[11px] text-red-500">Base price must be between {inr(MIN_PRICE)} and {inr(MAX_PRICE)}.</p>
            )}
            {draft.closest_comparable && (
              <p className="text-[11px] text-gray-500 pt-1">
                Benchmarked against your own past job: <span className="font-semibold text-gray-600">{draft.closest_comparable}</span>
              </p>
            )}
            {draft.price_reasoning && <p className="text-[11px] text-gray-500 italic">{draft.price_reasoning}</p>}
            {draft.price_note && (
              <p className="text-[11px] text-amber-600 flex items-start gap-1">
                <AlertTriangle className="w-3 h-3 shrink-0 mt-0.5" /> {draft.price_note}
              </p>
            )}
          </div>

          {/* Detected items */}
          <div className="flex gap-3">
            <Button variant="outline" onClick={() => setDraft(null)} className="flex-1 h-11 rounded-xl border-gray-200">Discard</Button>
            {lastFile && (
              <Button
                variant="outline"
                onClick={() => handleFile(lastFile, true)}
                disabled={analyzing || saving}
                title="Ignore the saved price for this design and ask the AI again"
                className="h-11 rounded-xl border-gray-200 px-4"
              >
                <RefreshCw className="w-4 h-4 mr-1.5" /> Re-price
              </Button>
            )}
            <Button onClick={saveDraft} disabled={saving || !priceValid} className="flex-1 h-11 rounded-xl btn-primary-luxury text-white border-0">
              {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <><Check className="w-4 h-4 mr-1.5" /> Save to {city.name}</>}
            </Button>
          </div>
        </div>
      )}

      {/* Saved designs */}
      <div>
        <p className="text-xs font-semibold text-gray-500 uppercase tracking-wide mb-3">Saved designs</p>
        {fetching ? (
          <div className="flex justify-center items-center py-12"><Loader2 className="w-6 h-6 animate-spin text-pink-400" /></div>
        ) : designs.length === 0 ? (
          <div className="glass-floating rounded-2xl text-center py-12">
            <Sparkles className="w-8 h-8 text-gray-200 mx-auto mb-2" />
            <p className="text-gray-400 text-sm">No designs priced for {city.name} yet</p>
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
            {designs.map(d => (
              <div key={d.id} className="bg-white rounded-2xl border-2 border-gray-100 shadow-sm overflow-hidden">
                {d.image
                  ? <img src={d.image} alt={d.name} className="w-full h-36 object-cover" />
                  : <div className="w-full h-36 bg-gradient-to-br from-pink-50 to-purple-50 flex items-center justify-center"><ImageIcon className="w-8 h-8 text-pink-200" /></div>}
                <div className="p-4">
                  <p className="font-bold text-gray-800 text-sm leading-tight truncate">{d.name}</p>
                  {d.description && <p className="text-xs text-gray-400 mt-0.5 line-clamp-2">{d.description}</p>}
                  <div className="mt-3 space-y-0.5">
                    <div className="flex items-center justify-between text-[11px] text-gray-400">
                      <span>Base</span><span>{inr(d.base_price)}</span>
                    </div>
                    {d.markup_percent > 0 && (
                      <div className="flex items-center justify-between text-[11px] text-amber-600">
                        <span>+{d.markup_percent}% markup</span><span>+{inr(d.final_price - d.base_price)}</span>
                      </div>
                    )}
                    <div className="flex items-center justify-between pt-1 border-t border-gray-100">
                      <span className="text-xs font-semibold text-gray-600">Sells at</span>
                      <span className="text-lg font-extrabold text-pink-500">{inr(d.final_price)}</span>
                    </div>
                  </div>
                  <button
                    onClick={() => setDeleting(d)}
                    className="w-full mt-3 flex items-center justify-center gap-1.5 py-2 rounded-xl bg-red-50 text-red-400 text-xs font-semibold hover:bg-red-100 transition-colors"
                  >
                    <Trash2 className="w-3.5 h-3.5" /> Delete
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Delete design confirm */}
      {deleting && (
        <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl shadow-2xl w-full max-w-sm p-6">
            <div className="flex items-center gap-3 mb-4">
              <div className="w-10 h-10 bg-red-100 rounded-xl flex items-center justify-center shrink-0">
                <AlertTriangle className="w-5 h-5 text-red-500" />
              </div>
              <div>
                <h3 className="font-bold text-gray-800">Delete Design?</h3>
                <p className="text-xs text-gray-400">This action cannot be undone</p>
              </div>
            </div>
            <p className="text-sm text-gray-600 mb-5">
              Remove <span className="font-semibold text-gray-800">{deleting.name}</span> from {city.name}?
            </p>
            <div className="flex gap-3">
              <Button variant="outline" onClick={() => setDeleting(null)} className="flex-1 h-11 rounded-xl border-gray-200">Cancel</Button>
              <Button onClick={removeDesign} className="flex-1 h-11 rounded-xl bg-red-500 hover:bg-red-600 text-white border-0">Delete</Button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
