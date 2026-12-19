import { parseWorkspaceAction,isWorkspaceTarget } from './protocol.ts'
const id='a1000000-0000-4000-8000-000000000001'
function assert(v:unknown) { if(!v) throw new Error('assertion failed') }
Deno.test('accept exactly the supported actions',()=>{
  assert(parseWorkspaceAction({action:'switch',organizationId:id}))
  assert(parseWorkspaceAction({action:'switch',organizationId:null}))
  assert(parseWorkspaceAction({action:'join',code:id}))
  assert(parseWorkspaceAction({action:'create',name:'新團隊'}))
})
Deno.test('reject caller-selected actor, account email or privilege',()=>{
  for(const raw of [
    {action:'switch',organizationId:id,actor_id:id},
    {action:'switch',organizationId:id,email:'other@example.com'},
    {action:'join',code:id,role:'owner'},
    {action:'create',name:'新團隊',account_id:id},
    {action:'switch',organizationId:'not-uuid'},
    {action:'join',code:'bad-code'},null,[],{action:'create',name:'a'},
  ]) assert(parseWorkspaceAction(raw)===null)
})
Deno.test('verify server target structure',()=>{
  assert(isWorkspaceTarget({actor_id:id,organization_id:id}))
  assert(!isWorkspaceTarget({actor_id:id,organization_id:'other'}))
  assert(!isWorkspaceTarget({email:'person@example.com'}))
})
