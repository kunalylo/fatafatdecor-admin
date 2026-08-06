const API_BASE = process.env.NEXT_PUBLIC_API_URL || ''

export const api = async (path, opts = {}) => {
  try {
    const token = typeof window !== 'undefined' ? localStorage.getItem('admin_token') : null
    const { headers: extraHeaders, body, ...rest } = opts
    const isMultipart = typeof FormData !== 'undefined' && body instanceof FormData
    // Multipart must NOT carry an explicit Content-Type — the browser has to set it itself so it
    // can append the boundary. Forcing application/json here would silently break every upload.
    const headers = { ...(isMultipart ? {} : { 'Content-Type': 'application/json' }), ...extraHeaders }
    // Auth header wins — a caller-supplied `headers` must never drop the admin token.
    if (token) headers['Authorization'] = `Bearer ${token}`
    const url = API_BASE ? `${API_BASE}/api/${path}` : `/api/${path}`
    const res = await fetch(url, {
      ...rest,
      headers,
      // Already-serialised bodies (string / FormData) pass through untouched.
      body: body == null || typeof body === 'string' || isMultipart
        ? body ?? undefined
        : JSON.stringify(body),
    })
    if (res.status === 401) {
      if (typeof window !== 'undefined') {
        localStorage.removeItem('admin_token')
        localStorage.removeItem('fd_admin_user')
        window.dispatchEvent(new CustomEvent('fd:auth-expired'))
      }
      return { error: 'Session expired. Please log in again.' }
    }
    const text = await res.text()
    let data
    try { data = JSON.parse(text) } catch { data = null }
    if (data === null) {
      // Non-JSON body — surface the real status instead of a generic message.
      return { error: res.ok ? 'Invalid server response' : `Request failed (${res.status})` }
    }
    // A non-2xx that didn't include an `error` key would otherwise read as success.
    if (!res.ok && !(data && data.error)) {
      return { error: data?.message || data?.detail || `Request failed (${res.status})` }
    }
    return data
  } catch (e) {
    console.error(`API error [${path}]:`, e.message)
    return { error: 'Network error. Please check your connection.' }
  }
}
