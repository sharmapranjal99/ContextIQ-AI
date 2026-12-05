import {
  BarChart3, Bell, Bookmark, Boxes, Database, FileText, FlaskConical, GitBranch, HelpCircle, History,
  LayoutDashboard, MessageSquare, Search, Settings, ShieldCheck, SlidersHorizontal, User, Users, HeartPulse, type LucideIcon,
} from 'lucide-react'

export interface NavItem {
  label: string
  to: string
  icon: LucideIcon
}
export interface NavGroup {
  label: string
  items: NavItem[]
  admin?: boolean
}

export const NAV: NavGroup[] = [
  { label: 'Workspace', items: [
    { label: 'Overview', to: '/dashboard', icon: LayoutDashboard },
    { label: 'Knowledge Bases', to: '/knowledge-bases', icon: Database },
    { label: 'Documents', to: '/documents', icon: FileText },
  ] },
  { label: 'AI Tools', items: [
    { label: 'AI Chat', to: '/chat', icon: MessageSquare },
    { label: 'Semantic Search', to: '/search', icon: Search },
    { label: 'RAG Playground', to: '/playground', icon: SlidersHorizontal },
  ] },
  { label: 'Developer Tools', items: [
    { label: 'Pipeline Explorer', to: '/pipeline', icon: GitBranch },
    { label: 'Chunk Explorer', to: '/chunks', icon: Boxes },
    { label: 'RAG Evaluation', to: '/evaluation', icon: FlaskConical },
  ] },
  { label: 'Activity', items: [
    { label: 'Analytics', to: '/analytics', icon: BarChart3 },
    { label: 'Chat History', to: '/history', icon: History },
    { label: 'Bookmarks', to: '/bookmarks', icon: Bookmark },
    { label: 'Notifications', to: '/notifications', icon: Bell },
  ] },
  { label: 'Account', items: [
    { label: 'Profile', to: '/profile', icon: User },
    { label: 'Settings', to: '/settings', icon: Settings },
    { label: 'Help', to: '/help', icon: HelpCircle },
  ] },
  { label: 'Administration', admin: true, items: [
    { label: 'Admin Dashboard', to: '/admin', icon: ShieldCheck },
    { label: 'User Management', to: '/admin/users', icon: Users },
    { label: 'System Health', to: '/admin/health', icon: HeartPulse },
  ] },
]

