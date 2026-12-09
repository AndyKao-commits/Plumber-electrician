/** Account provisioning is restricted to active effective administrators. */
export function canProvisionMember(actor: {
  role?: string | null
  access_template?: string | null
  account_status?: string | null
} | null | undefined): boolean {
  return !!actor && actor.account_status === 'active' &&
    (actor.role === 'boss' || actor.role === 'owner' || actor.access_template === 'owner')
}
