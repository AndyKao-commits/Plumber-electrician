import { useSyncExternalStore, type ReactNode } from 'react'
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom'
import { QueryClientProvider } from '@tanstack/react-query'
import { AppShell } from '@/components/AppShell'
import { CandidateLiffGate } from '@/components/CandidateLiffGate'
import { RequireAuth } from '@/components/RequireAuth'
import { queryClient } from '@/lib/queryClient'
import { backendConfigState, isPreviewReadOnly } from '@/lib/supabaseConfig'
import { AttendancePage } from '@/pages/AttendancePage'
import { HomePage } from '@/pages/HomePage'
import { LineBindCallbackPage } from '@/pages/LineBindCallbackPage'
import { LoginPage } from '@/pages/LoginPage'
import { MorePage } from '@/pages/MorePage'
import { NlpTestPage } from '@/pages/NlpTestPage'
import { NlpTrainingPage } from '@/pages/NlpTrainingPage'
import { AnnouncementAdmin } from '@/components/OrgAnnouncements'
import { NotificationsPage } from '@/pages/NotificationsPage'
import { PhotosPage } from '@/pages/PhotosPage'
import { LineMenuAdminPage } from '@/pages/LineMenuAdminPage'
import { SettingsPage } from '@/pages/SettingsPage'
import { LocationCheckinPage } from '@/pages/LocationCheckinPage'
import { MySalaryPage } from '@/pages/MySalaryPage'
import { AccessPage } from '@/pages/AccessPage'
import { ChangePasswordPage } from '@/pages/ChangePasswordPage'
import { ProfilePage } from '@/pages/ProfilePage'
import { ManageTeamsPage } from '@/pages/ManageTeamsPage'
import { SalaryAdminPage } from '@/pages/SalaryAdminPage'
import { ReportsPage } from '@/pages/ReportsPage'
import { QuoteDetailPage } from '@/pages/QuoteDetailPage'
import { QuotesPage } from '@/pages/QuotesPage'
import { SiteDetailPage } from '@/pages/SiteDetailPage'
import { SitesPage } from '@/pages/SitesPage'
import { TeamPage } from '@/pages/TeamPage'
import { AuditPage } from '@/pages/AuditPage'
import { ExpensesPage } from '@/pages/ExpensesPage'
import { TodosPage } from '@/pages/TodosPage'
import { LiffAttendancePage } from '@/pages/liff/LiffAttendancePage'
import { LiffExpensePage } from '@/pages/liff/LiffExpensePage'
import { LiffHubPage, LiffPhotosPage, LiffTodosPage } from '@/pages/liff/LiffHubPage'
import { LiffLocationPage } from '@/pages/liff/LiffLocationPage'

function Protected({ children }: { children: ReactNode }) {
  return <RequireAuth>{children}</RequireAuth>
}

function subscribeConnectivity(notify: () => void) {
  window.addEventListener('online', notify)
  window.addEventListener('offline', notify)
  return () => {
    window.removeEventListener('online', notify)
    window.removeEventListener('offline', notify)
  }
}

function getOnlineSnapshot() {
  return typeof navigator === 'undefined' || navigator.onLine !== false
}

export default function App() {
  const online = useSyncExternalStore(subscribeConnectivity, getOnlineSnapshot, () => true)
  if (backendConfigState() === 'blocked') {
    return <main role="alert" style={{ padding: 16 }}><h1>系統連線設定異常</h1><p>目前無法安全連線，已停止所有操作。請聯絡管理者確認環境設定。</p></main>
  }
  if (isPreviewReadOnly()) {
    if (!online) return <main role="alert" style={{ padding: 16 }}><h1>目前網路未連線</h1><p>工程管家僅支援連線使用。</p></main>
    return <QueryClientProvider client={queryClient}><BrowserRouter><Routes>
      <Route path="/login" element={<LoginPage />} />
      <Route path="/nlp-test" element={<Protected><NlpTestPage /></Protected>} />
      <Route path="/nlp-training" element={<Protected><NlpTrainingPage /></Protected>} />
      <Route path="/change-password" element={<main role="alert" style={{ padding: 16 }}>請在正式網站完成初次密碼設定，再返回語意預覽。</main>} />
      <Route path="*" element={<Navigate to="/nlp-test" replace />} />
    </Routes></BrowserRouter></QueryClientProvider>
  }
  return (
    <>
    {!online && (
      <main role="alert" style={{ padding: 16 }}>
        <h1>目前網路未連線</h1>
        <p>工程管家僅支援連線使用。請重新連線後再操作。</p>
        <p>尚未送出的表單不會自動提交。</p>
      </main>
    )}
    <div hidden={!online} inert={!online} style={!online ? { display: 'none' } : undefined}>
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <Routes>
          <Route path="/login" element={<LoginPage />} />
          <Route path="/change-password" element={<ChangePasswordPage />} />
          <Route path="/line-bind-callback" element={<LineBindCallbackPage />} />
          {/* LIFF / LINE in-app: no bottom nav */}
          <Route
            path="/liff"
            element={
              <Protected>
                <CandidateLiffGate><LiffHubPage /></CandidateLiffGate>
              </Protected>
            }
          />
          <Route
            path="/liff/attendance"
            element={
              <Protected>
                <CandidateLiffGate><LiffAttendancePage /></CandidateLiffGate>
              </Protected>
            }
          />
          <Route
            path="/liff/location"
            element={
              <Protected>
                <CandidateLiffGate><LiffLocationPage /></CandidateLiffGate>
              </Protected>
            }
          />
          <Route
            path="/liff/expense"
            element={
              <Protected>
                <CandidateLiffGate><LiffExpensePage /></CandidateLiffGate>
              </Protected>
            }
          />
          <Route path="/liff/photos" element={<Protected><CandidateLiffGate><LiffPhotosPage /></CandidateLiffGate></Protected>} />
          <Route path="/liff/todos" element={<Protected><CandidateLiffGate><LiffTodosPage /></CandidateLiffGate></Protected>} />
          <Route element={<RequireAuth checkRoute={false}><AppShell /></RequireAuth>}>
            <Route path="/" element={<Protected><HomePage /></Protected>} />
            <Route path="/sites" element={<Protected><SitesPage /></Protected>} />
            <Route path="/sites/:siteId" element={<Protected><SiteDetailPage /></Protected>} />
            <Route path="/attendance" element={<Protected><AttendancePage /></Protected>} />
            <Route path="/expenses" element={<Protected><ExpensesPage /></Protected>} />
            <Route path="/more" element={<Protected><MorePage /></Protected>} />
            <Route path="/nlp-test" element={<Protected><NlpTestPage /></Protected>} />
            <Route path="/nlp-training" element={<Protected><NlpTrainingPage /></Protected>} />
            <Route path="/quotes" element={<Protected><QuotesPage /></Protected>} />
            <Route path="/quotes/:quoteId" element={<Protected><QuoteDetailPage /></Protected>} />
            <Route path="/notifications" element={<Protected><NotificationsPage /></Protected>} />
            <Route path="/todos" element={<Protected><TodosPage /></Protected>} />
            <Route path="/team" element={<Protected><TeamPage /></Protected>} />
            <Route path="/photos" element={<Protected><PhotosPage /></Protected>} />
            <Route path="/announcements" element={<Protected><AnnouncementAdmin /></Protected>} />
            <Route path="/platform-line-menu" element={<Protected><LineMenuAdminPage /></Protected>} />
            <Route path="/settings" element={<Protected><SettingsPage /></Protected>} />
            <Route path="/profile" element={<Protected><ProfilePage /></Protected>} />
            <Route path="/manage-teams" element={<Protected><ManageTeamsPage /></Protected>} />
            <Route path="/access" element={<Protected><AccessPage /></Protected>} />
            <Route path="/my-salary" element={<Protected><MySalaryPage /></Protected>} />
            <Route path="/salary" element={<Protected><SalaryAdminPage /></Protected>} />
            <Route path="/location-checkin" element={<Protected><LocationCheckinPage /></Protected>} />
            <Route path="/reports" element={<Protected><ReportsPage /></Protected>} />
            <Route path="/audit" element={<Protected><AuditPage /></Protected>} />
          </Route>
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </BrowserRouter>
    </QueryClientProvider>
    </div>
    </>
  )
}
