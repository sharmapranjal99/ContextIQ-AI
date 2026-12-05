import { Loader2 } from 'lucide-react'
import { lazy, Suspense, type ReactNode } from 'react'
import { createBrowserRouter, Navigate, Outlet, useLocation } from 'react-router-dom'
import AppLayout from '@/layouts/AppLayout'
import { useAuth } from '@/store/auth'

const p = (loader: () => Promise<{ default: React.ComponentType }>) => lazy(loader)

const Landing = p(() => import('@/pages/public/Landing'))
const Login = p(() => import('@/pages/auth/Login'))
const Signup = p(() => import('@/pages/auth/Signup'))
const ForgotPassword = p(() => import('@/pages/auth/ForgotPassword'))
const ResetPassword = p(() => import('@/pages/auth/ResetPassword'))
const Dashboard = p(() => import('@/pages/app/Dashboard'))
const KnowledgeBases = p(() => import('@/pages/app/KnowledgeBases'))
const KnowledgeBaseDetail = p(() => import('@/pages/app/KnowledgeBaseDetail'))
const Documents = p(() => import('@/pages/app/Documents'))
const DocumentDetail = p(() => import('@/pages/app/DocumentDetail'))
const Chat = p(() => import('@/pages/app/Chat'))
const SearchPage = p(() => import('@/pages/app/Search'))
const Playground = p(() => import('@/pages/app/Playground'))
const Pipeline = p(() => import('@/pages/app/PipelineExplorer'))
const Chunks = p(() => import('@/pages/app/ChunkExplorer'))
const Evaluation = p(() => import('@/pages/app/Evaluation'))
const Analytics = p(() => import('@/pages/app/Analytics'))
const History = p(() => import('@/pages/app/ChatHistory'))
const Bookmarks = p(() => import('@/pages/app/Bookmarks'))
const Notifications = p(() => import('@/pages/app/Notifications'))
const Profile = p(() => import('@/pages/app/Profile'))
const Settings = p(() => import('@/pages/app/Settings'))
const Help = p(() => import('@/pages/app/Help'))
const AdminDashboard = p(() => import('@/pages/admin/AdminDashboard'))
const AdminUsers = p(() => import('@/pages/admin/AdminUsers'))
const AdminHealth = p(() => import('@/pages/admin/AdminHealth'))
const Unauthorized = p(() => import('@/pages/public/Unauthorized'))
const NotFound = p(() => import('@/pages/public/NotFound'))

export function FullScreenLoader() {
  return (
    <div className="flex h-full min-h-[50vh] items-center justify-center" role="status" aria-label="Loading">
      <Loader2 className="size-6 animate-spin text-primary" />
    </div>
  )
}

const S = ({ children }: { children: ReactNode }) => <Suspense fallback={<FullScreenLoader />}>{children}</Suspense>

function RequireAuth() {
  const status = useAuth((s) => s.status)
  const location = useLocation()
  if (status === 'loading') return <FullScreenLoader />
  if (status === 'anonymous') return <Navigate to={`/login?next=${encodeURIComponent(location.pathname + location.search)}`} replace />
  return <Outlet />
}

function RequireAdmin() {
  const user = useAuth((s) => s.user)
  if (user?.role !== 'admin') return <Navigate to="/unauthorized" replace />
  return <Outlet />
}

function GuestOnly() {
  const status = useAuth((s) => s.status)
  if (status === 'loading') return <FullScreenLoader />
  if (status === 'authenticated') return <Navigate to="/dashboard" replace />
  return <Outlet />
}

export const router = createBrowserRouter([
  { path: '/', element: <S><Landing /></S> },
  {
    element: <GuestOnly />,
    children: [
      { path: '/login', element: <S><Login /></S> },
      { path: '/signup', element: <S><Signup /></S> },
      { path: '/forgot-password', element: <S><ForgotPassword /></S> },
    ],
  },
  { path: '/reset-password', element: <S><ResetPassword /></S> },
  { path: '/unauthorized', element: <S><Unauthorized /></S> },
  {
    element: <RequireAuth />,
    children: [
      {
        element: <AppLayout />,
        children: [
          { path: '/dashboard', element: <S><Dashboard /></S> },
          { path: '/knowledge-bases', element: <S><KnowledgeBases /></S> },
          { path: '/knowledge-bases/:id', element: <S><KnowledgeBaseDetail /></S> },
          { path: '/documents', element: <S><Documents /></S> },
          { path: '/documents/:id', element: <S><DocumentDetail /></S> },
          { path: '/chat', element: <S><Chat /></S> },
          { path: '/chat/:id', element: <S><Chat /></S> },
          { path: '/search', element: <S><SearchPage /></S> },
          { path: '/playground', element: <S><Playground /></S> },
          { path: '/pipeline', element: <S><Pipeline /></S> },
          { path: '/chunks', element: <S><Chunks /></S> },
          { path: '/evaluation', element: <S><Evaluation /></S> },
          { path: '/analytics', element: <S><Analytics /></S> },
          { path: '/history', element: <S><History /></S> },
          { path: '/bookmarks', element: <S><Bookmarks /></S> },
          { path: '/notifications', element: <S><Notifications /></S> },
          { path: '/profile', element: <S><Profile /></S> },
          { path: '/settings', element: <S><Settings /></S> },
          { path: '/help', element: <S><Help /></S> },
          {
            element: <RequireAdmin />,
            children: [
              { path: '/admin', element: <S><AdminDashboard /></S> },
              { path: '/admin/users', element: <S><AdminUsers /></S> },
              { path: '/admin/health', element: <S><AdminHealth /></S> },
            ],
          },
        ],
      },
    ],
  },
  { path: '*', element: <S><NotFound /></S> },
])
