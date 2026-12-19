import { useEffect, useState } from "react"
import { setHomeRole } from "./default-route"

type CacheData = {
  perms: string[] | "*"
  mkt_code: string | null
  mkt_codes: string[]
  is_super: boolean
  role: string | null
  email: string
  loadedAt: number
}

let cache: CacheData | null = null

export function useCurrentPermissions() {
  const [data, setData] = useState<Omit<CacheData, "loadedAt"> | null>(
    cache ? { perms: cache.perms, mkt_code: cache.mkt_code, mkt_codes: cache.mkt_codes, is_super: cache.is_super, role: cache.role, email: cache.email } : null
  )
  const [loading, setLoading] = useState(!cache)

  useEffect(() => {
    if (cache && Date.now() - cache.loadedAt < 30_000) return
    fetch("/admin/permissions/me", { credentials: "include" })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        // 401 on the login page must not be cached: it would hide permission-gated
        // buttons on any page opened within the cache window after signing in.
        if (!d?.permissions) {
          cache = null
          setHomeRole(null)
          setData(null)
          return
        }
        const mktCode = d.mkt_code ?? null
        const mktCodes: string[] = Array.isArray(d.mkt_codes) ? d.mkt_codes : (mktCode ? [mktCode] : [])
        setHomeRole(d.role ?? null)
        cache = {
          perms: d.permissions,
          mkt_code: mktCode,
          mkt_codes: mktCodes,
          is_super: !!d.is_super,
          role: d.role ?? null,
          email: d.email ?? "",
          loadedAt: Date.now(),
        }
        setData({ perms: cache.perms, mkt_code: cache.mkt_code, mkt_codes: cache.mkt_codes, is_super: cache.is_super, role: cache.role, email: cache.email })
      })
      .catch(() => {
        setData({ perms: [], mkt_code: null, mkt_codes: [], is_super: false, role: null, email: "" })
      })
      .finally(() => setLoading(false))
  }, [])

  return {
    perms: data?.perms ?? null,
    mktCode: data?.mkt_code ?? null,
    mktCodes: data?.mkt_codes ?? [],
    isSuper: data?.is_super ?? false,
    role: data?.role ?? null,
    email: data?.email ?? "",
    loading,
    has: (p: string) => data?.perms === "*" || (Array.isArray(data?.perms) && data.perms.includes(p)),
  }
}

export function invalidatePermissionsCache() {
  cache = null
}
