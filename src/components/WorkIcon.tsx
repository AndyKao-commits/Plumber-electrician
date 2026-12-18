/** Small dependency-free interface icons using the existing theme. */
const paths = {
  search: 'M16 10a6 6 0 1 1-12 0 6 6 0 0 1 12 0z M14.5 14.5l5.5 5.5',
  lock: 'M5 10h14v11H5z M8 10V7a4 4 0 1 1 8 0v3 M12 14v3',
  cloud: 'M6 18a4 4 0 0 1-.6-8 7 7 0 0 1 13.5 1A3.5 3.5 0 0 1 18 18z',
  cash: 'M3 5h18v14H3z M7 5v14 M17 5v14 M14 9h-3a2 2 0 0 0 0 4h2a2 2 0 0 1 0 4h-3 M12 7v2 M12 17v1',
  history: 'M3 12a9 9 0 1 1 3 6.7 M3 5v7h7 M12 7v5l4 2',
  restore: 'M3 12a9 9 0 1 1 3 6.7 M3 5v7h7',
  calendar: 'M4 5h16v16H4z M4 10h16 M8 3v4 M16 3v4 M8 14h2 M14 14h2 M8 17h2',
  check: 'M4 12l5 5L20 6',
  close: 'M6 6l12 12 M18 6 6 18',
  plus: 'M12 4v16 M4 12h16',
  edit: 'M4 16v4h4L20 8l-4-4z M13 7l4 4',
  download: 'M12 3v12 M7 10l5 5 5-5 M4 16v5h16v-5',
  upload: 'M12 16V4 M7 9l5-5 5 5 M4 16v5h16v-5',
  image: 'M3 4h18v16H3z M7 8h.01 M3 17l5-5 4 4 4-5 5 6',
  folder: 'M3 6h7l2 2h9v12H3z',
  trash: 'M3 6h18 M9 6V3h6v3 M5 6l1 15h12l1-15 M10 10v7 M14 10v7',
  back: 'M20 12H4 M10 6l-6 6 6 6',
  left: 'm15 6-6 6 6 6',
  right: 'm9 6 6 6-6 6',
  clockIn: 'M14 3h7v18h-7 M3 12h12 M10 7l5 5-5 5',
  clockOut: 'M10 3H3v18h7 M9 12h12 M16 7l5 5-5 5',
  home: 'M3 10.5 12 3l9 7.5V21h-6v-7H9v7H3z',
  site: 'M3 17h18v3H3z M5 17v-4a7 7 0 0 1 5-6.7 M19 17v-4a7 7 0 0 0-5-6.7 M10 12V5h4v7',
  clock: 'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0z M12 7v5l4 2',
  wallet: 'M3 7h16a2 2 0 0 1 2 2v11H3V7z M3 7l14-4v4 M21 11h-6v5h6',
  more: 'M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z',
  bell: 'M18 8a6 6 0 0 0-12 0c0 7-3 8-3 9h18c0-1-3-2-3-9 M10 21h4',
  person: 'M16 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0z M4 21v-2a8 8 0 0 1 16 0v2z',
  logout: 'M10 4H4v16h6 M9 12h12 M17 8l4 4-4 4',
  camera: 'M3 7h5l2-3h4l2 3h5v14H3z M16 14a4 4 0 1 1-8 0 4 4 0 0 1 8 0z',
  checklist: 'M8 4h8v3H8z M8 5H4v16h16V5h-4 M8 14l3 3 5-6',
  document: 'M5 3h10l4 4v14H5z M14 3v5h5 M8 12h8 M8 16h8',
  team: 'M10 8a3 3 0 1 1-6 0 3 3 0 0 1 6 0z M2 20v-3a5 5 0 0 1 10 0v3 M15 5a3 3 0 0 1 0 6 M15 14a5 5 0 0 1 7 4v2',
  settings: 'M12 3v3 M12 18v3 M3 12h3 M18 12h3 M5.6 5.6l2.1 2.1 M16.3 16.3l2.1 2.1 M5.6 18.4l2.1-2.1 M16.3 7.7l2.1-2.1 M17 12a5 5 0 1 1-10 0 5 5 0 0 1 10 0z',
  shield: 'M12 3 3 7v5c0 5 4 8 9 10 5-2 9-5 9-10V7z M8 12l3 3 5-6',
  megaphone: 'M3 9h5l11-5v16L8 15H3z M7 15l2 6h3',
  chat: 'M3 4h18v13h-9l-5 4v-4H3z M7 9h10 M7 13h6',
  chevron: 'm9 6 6 6-6 6',
  down: 'm6 9 6 6 6-6',
  income: 'M3 7h18v14H3z M12 10v8 M8 14l4 4 4-4 M7 3h10',
  expense: 'M3 7h18v14H3z M12 18v-8 M8 14l4-4 4 4 M7 3h10',
  pin: 'M12 22s7-8 7-13A7 7 0 0 0 5 9c0 5 7 13 7 13z M15 9a3 3 0 1 1-6 0 3 3 0 0 1 6 0z',
} as const

export type WorkIconName = keyof typeof paths

export function WorkIcon({ name, className = '' }: { name: WorkIconName; className?: string }) {
  return <svg className={`work-icon ${className}`} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false"><path d={paths[name]} /></svg>
}

export function workIconForPath(path: string): WorkIconName {
  switch (path) {
    case '/': return 'home'
    case '/sites': return 'site'
    case '/attendance': return 'clock'
    case '/expenses': return 'wallet'
    case '/photos': return 'camera'
    case '/notifications': return 'bell'
    case '/todos': return 'checklist'
    case '/reports': return 'checklist'
    case '/quotes': return 'document'
    case '/audit': return 'history'
    case '/team': return 'team'
    case '/salary': case '/my-salary': return 'cash'
    case '/profile': return 'person'
    case '/settings': return 'settings'
    case '/access': return 'shield'
    case '/announcements': return 'megaphone'
    case '/nlp-test': case '/nlp-training': return 'chat'
    default: return 'more'
  }
}
