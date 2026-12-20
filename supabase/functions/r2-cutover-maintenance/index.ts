import {createClient} from 'https://esm.sh/@supabase/supabase-js@2.49.1'
import {createR2} from '../_shared/r2.ts'
import {handleCutover} from './handler.ts'
// Deployment operator substitutes SHA256 of a random, short-lived token.
// The repository value deliberately cannot authorize any operation.
const TOKEN_HASH='DISABLED'
Deno.serve(req=>{
 const client=createClient(Deno.env.get('SUPABASE_URL')!,Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,{auth:{persistSession:false,autoRefreshToken:false}})
 return handleCutover(req,TOKEN_HASH,{
  async inventory(){const {data,error}=await client.rpc('r2_cutover_inventory');if(error||!data)throw Error('inventory unavailable');return data},
  readR2:key=>createR2().get(key),
  async readSource(path){const {data,error}=await client.storage.from('site-photos').download(path);if(error||!data)throw Error('source unavailable');return data},
  async removeSource(path){const {data,error}=await client.storage.from('site-photos').remove([path]);if(error||!data||data.length!==1||data[0].name!==path)throw Error('source removal unconfirmed')}
 })
})
