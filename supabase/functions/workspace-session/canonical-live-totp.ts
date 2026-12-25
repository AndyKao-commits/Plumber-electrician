// RFC 6238 six-digit SHA-1 TOTP, using only the synthetic enrollment secret
// in memory. No QR images, secrets, OTPs, or token bodies in assertions/logs.
export async function totp(secret:string):Promise<string>{
 const alphabet='ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'
 const bytes:number[]=[]
 let buffer=0,bits=0
 for(const c of secret.toUpperCase().replace(/=+$/,'')){
  const n=alphabet.indexOf(c);if(n<0)throw Error('invalid synthetic TOTP encoding')
  buffer=(buffer<<5)|n;bits+=5
  if(bits>=8){bits-=8;bytes.push((buffer>>bits)&255)}
 }
 const counter=new Uint8Array(8)
 new DataView(counter.buffer).setBigUint64(0,BigInt(Math.floor(Date.now()/30000)))
 const key=await crypto.subtle.importKey('raw',Uint8Array.from(bytes),{name:'HMAC',hash:'SHA-1'},false,['sign'])
 const digest=new Uint8Array(await crypto.subtle.sign('HMAC',key,counter))
 const offset=digest[digest.length-1]&15
 return String((new DataView(digest.buffer).getUint32(offset)&0x7fffffff)%1000000).padStart(6,'0')
}

