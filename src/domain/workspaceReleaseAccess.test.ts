import { describe, expect, it } from 'vitest'
import { workspaceRouteAllowed } from './workspaceRouteAccess'
import { parseOwnMemberships } from './workspaceIdentity'
import { primaryNavigation } from './navigation'

const boss={role:'boss'}
const admin={role:'employee',accessTemplate:'admin'}
const member={role:'employee',accessTemplate:'member'}
describe('release workspace access',()=>{
  it('retains all intended entry points for the owner and all three navigation roles',()=>{
    for (const u of [boss,admin,member]) {
      for (const entry of primaryNavigation(u)) expect(workspaceRouteAllowed(u,entry.path)).toBe(true)
    }
    for(const path of ['/salary','/settings','/access','/audit','/announcements','/nlp-training','/nlp-test','/quotes/123','/sites/123']) expect(workspaceRouteAllowed(boss,path)).toBe(true)
  })
  it('rejects direct URLs for sensitive management screens and draft quotes without feature grant',()=>{
    for(const path of ['/salary','/settings','/access','/audit','/announcements','/nlp-training','/nlp-test']) {
      expect(workspaceRouteAllowed(member,path)).toBe(false)
      expect(workspaceRouteAllowed(admin,path)).toBe(false)
    }
    expect(workspaceRouteAllowed(member,'/quotes/some-id?tab=billing')).toBe(false)
    expect(workspaceRouteAllowed(admin,'/quotes/some-id?tab=billing')).toBe(true)
  })
  it('applies per-user feature restrictions to child and LINE routes',()=>{
    const restricted={...admin,permissionOverrides:{sites:false,attendance:false,photos:false,todos:false,expenses:false,quotes:false}}
    for(const path of ['/sites/123','/reports','/team','/location-checkin','/attendance','/photos','/todos','/expenses','/quotes/123','/liff/attendance','/liff/location','/liff/photos','/liff/todos','/liff/expense']) expect(workspaceRouteAllowed(restricted,path)).toBe(false)
    expect(workspaceRouteAllowed(restricted,'/liff')).toBe(true)
    expect(workspaceRouteAllowed({...member,permissionOverrides:{account:true}},'/access')).toBe(true)
    expect(workspaceRouteAllowed(null,'/')).toBe(false)
    expect(workspaceRouteAllowed(boss,'//sites.example.com')).toBe(false)
    expect(workspaceRouteAllowed(boss,'https://example.com/sites')).toBe(false)
  })
})
describe('read-only membership mapping',()=>{
  const owner={user_id:'high',organization_id:'A',relationship:'owner',role:'owner',organizations:{name:'偉豐工程'}}
  const joined={user_id:'high',organization_id:'B',relationship:'member',role:'member',organizations:null}
  it('returns only valid own rows; missing organization names stay unknown',()=>{
    expect(parseOwnMemberships([owner,joined],'high')).toEqual([
      {id:'A',name:'偉豐工程',role:'團隊老闆',owned:true},
      {id:'B',name:null,role:'師傅',owned:false}
    ])
  })
  it('rejects another user, duplicate memberships, excess ownership and invalid roles',()=>{
    expect(()=>parseOwnMemberships([{...owner,user_id:'other'}],'high')).toThrow()
    expect(()=>parseOwnMemberships([owner,owner],'high')).toThrow()
    expect(()=>parseOwnMemberships([owner,{...owner,organization_id:'C'}],'high')).toThrow()
    expect(()=>parseOwnMemberships([owner,{...joined,role:'owner'}],'high')).toThrow()
    expect(()=>parseOwnMemberships([owner,joined,{...joined,organization_id:'C'}],'high')).toThrow()
  })
})
