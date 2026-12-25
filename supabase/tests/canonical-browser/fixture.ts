import {supabase,WORKSPACE_SESSION_KEY} from '../../../src/lib/supabase.ts'
import {isCanonicalWorkspaceCandidate} from '../../../src/lib/supabaseConfig.ts'
import {supabaseRepos} from '../../../src/lib/supabaseRepos.ts'
import {switchFormalWorkspace} from '../../../src/lib/workspaceSession.ts'
import {readCandidateWorkspace} from '../../../src/lib/candidateWorkspaceSession.ts'
import {roleLevelNameOf} from '../../../src/domain/roleGroups.ts'

if(!isCanonicalWorkspaceCandidate()||!supabase)throw Error('isolated browser only')
const client=supabase
const api={
 async login(email:string,password:string){await supabaseRepos.signIn(email,password);return api.scope()},
 async scope(){return readCandidateWorkspace(client)},
 async actualProfile(){
  const me=await supabaseRepos.getCurrentUser()
  if(!me)return null
  const organization=await supabaseRepos.getCurrentOrganization()
  const teams=await supabaseRepos.listOwnWorkspaceMemberships(me)
  return {id:me.id,organizationId:me.organizationId,role:roleLevelNameOf(me),organization,teams}
 },
 async sites(){
  const me=await supabaseRepos.getCurrentUser()
  if(!me)throw Error('fixture no user')
  return (await supabaseRepos.listSites(me)).map(s=>({id:s.id,organization_id:s.organizationId}))
 },
 async switch(organizationId:string,password:string){await switchFormalWorkspace(organizationId,{password});return true},
 async refresh(){const r=await client.auth.refreshSession();if(r.error||!r.data.session)throw Error('fixture refresh');return api.scope()},
 async logout(){await supabaseRepos.signOut();return true},
 localOnly(){return localStorage.length===0&&sessionStorage.getItem(WORKSPACE_SESSION_KEY)!==null},
}
Object.assign(window,{ciBrowser:api,ciBoot:crypto.randomUUID()})
