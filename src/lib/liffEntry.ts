// Match only actual LIFF route endpoints. Never derive an auth or team
// identity from LINE SDK parameters, or navigate to a decoded liff.state.
export type LiffEntry = 'attendance' | 'location' | 'expense' | 'hub'
const entryByPath:Readonly<Record<string,LiffEntry>>=Object.freeze({
 '/liff':'hub','/liff/attendance':'attendance','/liff/location':'location',
 '/liff/expense':'expense','/liff/photos':'hub','/liff/todos':'hub',
})
export function liffEntryForPath(path:string):LiffEntry|null{
 const normalized=path.replace(/\/$/,'')
 return Object.hasOwn(entryByPath,normalized)?entryByPath[normalized]:null
}
// Only after SDK success: ignore its documented navigation metadata when
// deriving an application query. Never copy liff.referrer into login storage.
export function liffApplicationSearch(search:string,sdkInitialized:boolean):string{
 if(!sdkInitialized)return search
 const p=new URLSearchParams(search)
 p.delete('liff.referrer')
 p.delete('lineAppVersion')
 const remaining=p.toString()
 return remaining?'?'+remaining:''
}
export function unresolvedLiffRedirect(search:string,hash:string):boolean{
 const query=new URLSearchParams(search)
 const fragment=new URLSearchParams(hash.replace(/^#/,''))
 return ['liff.state','access_token','id_token','refresh_token','code','error','error_description'].some(k=>query.has(k)||fragment.has(k))
}
