import { readR2Config, r2ObjectUrl, createR2 } from './r2.ts'
const env:Record<string,string> = {R2_ENDPOINT:'https://00000000000000000000000000000000.r2.cloudflarestorage.com',R2_BUCKET:'test-photos',R2_ACCESS_KEY_ID:'fake-id',R2_SECRET_ACCESS_KEY:'fake-secret'}
const config = () => readR2Config(k=>env[k])
function assert(x:unknown){if(!x)throw Error('assertion failed')}
function rejects(fn:()=>unknown){let failed=false;try{fn()}catch{failed=true}assert(failed)}
Deno.test('configuration rejects missing secret and untrusted endpoint',()=>{
 rejects(()=>readR2Config(k=>k==='R2_SECRET_ACCESS_KEY'?undefined:env[k]))
 for(const endpoint of ['http://00000000000000000000000000000000.r2.cloudflarestorage.com','https://example.com','https://00000000000000000000000000000000.r2.cloudflarestorage.com/other','https://00000000000000000000000000000000.r2.cloudflarestorage.com?x=1']){
   rejects(()=>readR2Config(k=>k==='R2_ENDPOINT'?endpoint:env[k]))
 }
})
Deno.test('bucket path normalization and encoded key segments',()=>{
 const cfg=readR2Config(k=>k==='R2_ENDPOINT'?env.R2_ENDPOINT+'/test-photos':env[k])
 assert(cfg.endpoint===env.R2_ENDPOINT)
 assert(r2ObjectUrl(cfg,'org/user/a+b #.jpg')===env.R2_ENDPOINT+'/test-photos/org/user/a%2Bb%20%23.jpg')
 for(const key of ['', '../x','a//b','a/../b','a/./b','a\\b','a/'+ 'x'.repeat(1024)]) rejects(()=>r2ObjectUrl(cfg,key))
})
Deno.test('read signatures expire quickly and never include secret',async()=>{
 const url = new URL(await createR2(config()).signedReadUrl('org/user/photo.jpg',300))
 assert(url.searchParams.get('X-Amz-Expires')==='300')
 assert(!!url.searchParams.get('X-Amz-Signature'))
 assert(!url.href.includes('fake-secret'))
 let failed=false
 try{await createR2(config()).signedReadUrl('org/user/photo.jpg',901)}catch{failed=true}
 assert(failed)
})
