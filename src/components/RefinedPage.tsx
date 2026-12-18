import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { WorkIcon, type WorkIconName } from './WorkIcon'

export function RefinedTitle({ title, back = '/more', children }: { title: string; back?: string; children?: ReactNode }) {
  return <div className="refined-title"><Link className="refined-back" to={back} aria-label="返回"><WorkIcon name="back" /></Link><h1>{title}</h1>{children && <div className="refined-title-actions">{children}</div>}</div>
}
export function PlatformBanner() {
  return <div className="mock-admin-banner refined-platform-banner"><WorkIcon name="settings" /><div><strong>工程管家</strong><small>平台管理工具</small></div></div>
}
export function SectionHeading({ icon, children }: { icon: WorkIconName; children: ReactNode }) {
  return <h2 className="refined-heading"><WorkIcon name={icon} />{children}</h2>
}
export function RefinedDisclosure({ icon, title, description, children }: { icon: WorkIconName; title: string; description?: string; children: ReactNode }) {
  return <details className="panel refined-disclosure"><summary><span className="refined-section-icon"><WorkIcon name={icon} /></span><span><strong>{title}</strong>{description && <small>{description}</small>}</span><WorkIcon name="chevron" /></summary><div className="refined-disclosure-content stack">{children}</div></details>
}
