import type { AppUser } from '@/domain/types'
import type { WorkspaceTeamOption } from '@/domain/workspaceIdentity'

export const previewTeamsEnabled = false
export function previewOrganizationName(_id?: string): string { return '偉豐工程（示範）' }
export function previewTeamOptions(_user: AppUser | null): WorkspaceTeamOption[] { return [] }
export function renamePreviewOrganization(_id: string, _name: string): { id: string; name: string } { throw new Error('未啟用本機團隊示範') }
export function switchPreviewTeam(_user: AppUser, _id: string): void { throw new Error('未啟用本機團隊示範') }
