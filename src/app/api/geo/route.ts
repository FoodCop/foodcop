import { createClient as adminClient } from '@supabase/supabase-js'
import { createClient } from '@/lib/supabase/server'
import { buildRequest, queryProvider } from '@/lib/maps/geoProvider'

const failure = (error:string,status:number) => Response.json({error},{status})

export async function POST(request: Request) {
  const url = buildRequest(await request.json().catch(()=>null))
  if (!url) return failure('invalid_request',400)
  const key = process.env.GEOAPIFY_API_KEY
  const host = process.env.NEXT_PUBLIC_SUPABASE_URL
  const service = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!key || !host || !service || !process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY)
    return failure('unavailable',503)
  try {
    const client = await createClient()
    const {data:{user}} = await client.auth.getUser()
    if (!user || user.is_anonymous) return failure('sign_in',401)
    // Existing atomic counter accepts arbitrary text buckets. Never charge Google counters.
    const admin = adminClient(host,service,{auth:{persistSession:false,autoRefreshToken:false}})
    const {data,error} = await admin.rpc('consume_google_quota',{
      p_kind:'geoapify',p_user:user.id,p_daily_limit:2700,p_user_limit:60
    })
    if (error) return failure('unavailable',503)
    if (data === 'daily_limit' || data === 'user_limit') return failure(data,429)
    if (data !== 'ok') return failure('unavailable',503)
    return Response.json(await queryProvider(url,key))
  } catch {
    return failure('unavailable',503)
  }
}
