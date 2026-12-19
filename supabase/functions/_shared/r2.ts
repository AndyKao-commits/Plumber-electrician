import { AwsClient } from 'npm:aws4fetch@1.0.20'

export type R2Config = { endpoint: string; bucket: string; accessKeyId: string; secretAccessKey: string }
type Env = (name: string) => string | undefined
export function readR2Config(env: Env = name => Deno.env.get(name)): R2Config {
  const endpoint = (env('R2_ENDPOINT') ?? '').trim().replace(/\/$/, '')
  const bucket = (env('R2_BUCKET') ?? '').trim()
  const accessKeyId = (env('R2_ACCESS_KEY_ID') ?? '').trim()
  const secretAccessKey = (env('R2_SECRET_ACCESS_KEY') ?? '').trim()
  if (!endpoint || !bucket || !accessKeyId || !secretAccessKey) throw new Error('R2_CONFIG_MISSING')
  if (!/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/.test(bucket)) throw new Error('R2_BUCKET_INVALID')
  const url = new URL(endpoint)
  if (url.protocol !== 'https:' || !/^[a-f0-9]{32}(?:\.(?:eu|fedramp))?\.r2\.cloudflarestorage\.com$/.test(url.hostname) ||
      url.username || url.password || url.port || url.search || url.hash ||
      !['/', '/'+bucket].includes(url.pathname)) throw new Error('R2_ENDPOINT_INVALID')
  return { endpoint: url.origin, bucket, accessKeyId, secretAccessKey }
}

export function r2ObjectUrl(config: R2Config, key: string): string {
  const parts = key.split('/')
  if (!key || parts.some(p => !p || p === '.' || p === '..' || /[\\\u0000-\u001f\u007f]/.test(p)) || new TextEncoder().encode(key).length > 1024) throw new Error('R2_KEY_INVALID')
  return config.endpoint + '/' + encodeURIComponent(config.bucket) + '/' + parts.map(encodeURIComponent).join('/')
}

// Server-only low-level transport. Callers must enforce authorization, quotas and object ownership before invoking any operation.
export function createR2(config: R2Config = readR2Config()) {
  const client = new AwsClient({ accessKeyId: config.accessKeyId, secretAccessKey: config.secretAccessKey, service: 's3', region: 'auto', retries: 0 })
  const request = (key: string, init: RequestInit) => client.fetch(r2ObjectUrl(config,key), {...init, redirect:'error', signal:AbortSignal.timeout(10000)})
  return {
    put: (key:string, body: Uint8Array, contentType:string) => request(key,{method:'PUT',body,headers:{'Content-Type':contentType,'If-None-Match':'*'}}),
    get: (key:string) => request(key,{method:'GET'}),
    head: (key:string) => request(key,{method:'HEAD'}),
    remove: (key:string) => request(key,{method:'DELETE'}),
    async signedReadUrl(key:string, seconds=300) {
      if(!Number.isSafeInteger(seconds)||seconds<1||seconds>900) throw new Error('R2_EXPIRY_INVALID')
      const url = new URL(r2ObjectUrl(config,key)); url.searchParams.set('X-Amz-Expires',String(seconds))
      const signed = await client.sign(url,{method:'GET',aws:{signQuery:true}})
      return signed.url
    }
  }
}
