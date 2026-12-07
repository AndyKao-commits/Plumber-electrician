import { canProvisionMember } from './authorization.ts'
function equal(actual: boolean, expected: boolean) {
  if (actual !== expected) throw new Error('Unexpected provisioning permission: ' + actual)
}
Deno.test('only active effective administrators can provision', () => {
  equal(canProvisionMember({role:'boss',account_status:'active'}),true)
  equal(canProvisionMember({role:'owner',account_status:'active'}),true)
  equal(canProvisionMember({role:'employee',access_template:'owner',account_status:'active'}),true)
  equal(canProvisionMember({role:'employee',access_template:'admin',account_status:'active'}),false)
  equal(canProvisionMember({role:'employee',access_template:'member',account_status:'active'}),false)
  const delegatedFeature = {role:'employee',access_template:'member',account_status:'active',features:{account:true}}
  equal(canProvisionMember(delegatedFeature),false)
  equal(canProvisionMember({role:'boss',account_status:'disabled'}),false)
  equal(canProvisionMember({role:'boss'}),false)
  equal(canProvisionMember(null),false)
})
