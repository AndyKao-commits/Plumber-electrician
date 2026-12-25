// Trusted deployment config only, never supplied by a LINE message/postback.
// Production dispatch remains disabled until the full identity cutover.
export const canonicalLiffTestOrigin='http://127.0.0.1:18081'
export type CanonicalLiffConfig={origin:string}|{liffIds:{shared?:string;attendance?:string;location?:string;expense?:string}}
const entries={'/liff':'shared','/liff/attendance':'attendance','/liff/location':'location','/liff/expense':'expense'} as const
const validId=(id:unknown):id is string=>typeof id==='string'&&/^\d{5,20}-[A-Za-z0-9_-]{4,64}$/.test(id)
export function canonicalLiffLink(path:string,epoch:string,config?:CanonicalLiffConfig):string|null{
 if(!config||!Object.hasOwn(entries,path)||!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(epoch))return null
 if('origin' in config)return config.origin===canonicalLiffTestOrigin?config.origin+path+'?ws='+epoch:null
 const entry=entries[path as keyof typeof entries]
 const dedicated=entry==='shared'?undefined:config.liffIds[entry]
 // A malformed explicitly configured ID must not fall back silently.
 if(dedicated!==undefined&&!validId(dedicated))return null
 if(dedicated)return 'https://liff.line.me/'+dedicated+'?ws='+epoch
 const shared=config.liffIds.shared
 if(!validId(shared))return null
 return 'https://liff.line.me/'+shared+(entry==='shared'?'':'/'+entry)+'?ws='+epoch
}
