import { useState, useEffect } from 'react';
import { useRouter } from 'next/router';
import Head from 'next/head';
import Link from 'next/link';
import { motion, AnimatePresence } from 'framer-motion';
import { 
  HomeIcon, 
  UserIcon, 
  AcademicCapIcon, 
  ClipboardDocumentListIcon,
  Cog6ToothIcon,
  ArrowLeftOnRectangleIcon,
  Bars3Icon,
  XMarkIcon,
  WifiIcon,
  ExclamationTriangleIcon
} from '@heroicons/react/24/outline';
import { useAuth } from '../hooks/useAuth';
import { useOfflineSync } from '../hooks/useOfflineSync';
import { useNetworkStatus } from '../hooks/useNetworkStatus';

export default function Layout({ children, title = 'College Attendance' }) {
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const { user, logout } = useAuth();
  const { isOnline } = useNetworkStatus();
  const { syncStatus, pendingItems } = useOfflineSync();
  const router = useRouter();

  const navigation = {
    student: [
      { name: 'Dashboard', href: '/student/dashboard', icon: HomeIcon },
      { name: 'Mark Attendance', href: '/student/attendance', icon: ClipboardDocumentListIcon },
      { name: 'History', href: '/student/history', icon: ClipboardDocumentListIcon },
      { name: 'Profile', href: '/student/profile', icon: UserIcon },
    ],
    teacher: [
      { name: 'Dashboard', href: '/teacher/dashboard', icon: HomeIcon },
      { name: 'Sessions', href: '/teacher/sessions', icon: AcademicCapIcon },
      { name: 'Attendance', href: '/teacher/attendance', icon: ClipboardDocumentListIcon },
      { name: 'Students', href: '/teacher/students', icon: UserIcon },
    ],
    admin: [
      { name: 'Dashboard', href: '/admin/dashboard', icon: HomeIcon },
      { name: 'Branches', href: '/admin/branches', icon: Cog6ToothIcon },
      { name: 'Teachers', href: '/admin/teachers', icon: UserIcon },
      { name: 'Students', href: '/admin/students', icon: UserIcon },
      { name: 'Analytics', href: '/admin/analytics', icon: ClipboardDocumentListIcon },
    ]
  };

  const currentNav = navigation[user?.role] || [];

  const handleLogout = async () => {
    await logout();
    router.push('/login');
  };

  return (
    <div className="min-h-screen bg-gray-50">
      <Head>
        <title>{title} - College Attendance System</title>
        <meta name="description" content="Smart college attendance system with offline capabilities" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <link rel="icon" href="/favicon.ico" />
        <link rel="manifest" href="/manifest.json" />
        <meta name="theme-color" content="#2563eb" />
        <link rel="apple-touch-icon" href="/icons/icon-192x192.png" />
      </Head>

      {/* Mobile sidebar */}
      <AnimatePresence>
        {sidebarOpen && (
          <>
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="fixed inset-0 bg-gray-600 bg-opacity-75 z-40 lg:hidden"
              onClick={() => setSidebarOpen(false)}
            />
            <motion.div
              initial={{ x: -280 }}
              animate={{ x: 0 }}
              exit={{ x: -280 }}
              className="fixed inset-y-0 left-0 flex flex-col w-64 bg-white shadow-xl z-50 lg:hidden"
            >
              <div className="flex items-center justify-between px-4 py-4 border-b">
                <h1 className="text-xl font-semibold text-gray-900">Attendance</h1>
                <button
                  onClick={() => setSidebarOpen(false)}
                  className="text-gray-500 hover:text-gray-700"
                >
                  <XMarkIcon className="h-6 w-6" />
                </button>
              </div>
              <nav className="flex-1 px-4 py-4 space-y-2">
                {currentNav.map((item) => (
                  <Link
                    key={item.name}
                    href={item.href}
                    className={`flex items-center px-3 py-2 text-sm font-medium rounded-md transition-colors ${
                      router.pathname === item.href
                        ? 'bg-blue-100 text-blue-700'
                        : 'text-gray-700 hover:bg-gray-100'
                    }`}
                    onClick={() => setSidebarOpen(false)}
                  >
                    <item.icon className="h-5 w-5 mr-3" />
                    {item.name}
                  </Link>
                ))}
              </nav>
              <div className="border-t p-4">
                <button
                  onClick={handleLogout}
                  className="flex items-center w-full px-3 py-2 text-sm font-medium text-red-600 hover:bg-red-50 rounded-md transition-colors"
                >
                  <ArrowLeftOnRectangleIcon className="h-5 w-5 mr-3" />
                  Logout
                </button>
              </div>
            </motion.div>
          </>
        )}
      </AnimatePresence>

      {/* Desktop sidebar */}
      <div className="hidden lg:fixed lg:inset-y-0 lg:flex lg:w-64 lg:flex-col">
        <div className="flex flex-col bg-white shadow-lg">
          <div className="flex items-center px-6 py-4 border-b">
            <h1 className="text-xl font-semibold text-gray-900">Attendance System</h1>
          </div>
          <nav className="flex-1 px-4 py-4 space-y-2">
            {currentNav.map((item) => (
              <Link
                key={item.name}
                href={item.href}
                className={`flex items-center px-3 py-2 text-sm font-medium rounded-md transition-colors ${
                  router.pathname === item.href
                    ? 'bg-blue-100 text-blue-700'
                    : 'text-gray-700 hover:bg-gray-100'
                }`}
              >
                <item.icon className="h-5 w-5 mr-3" />
                {item.name}
              </Link>
            ))}
          </nav>
          <div className="border-t p-4">
            <button
              onClick={handleLogout}
              className="flex items-center w-full px-3 py-2 text-sm font-medium text-red-600 hover:bg-red-50 rounded-md transition-colors"
            >
              <ArrowLeftOnRectangleIcon className="h-5 w-5 mr-3" />
              Logout
            </button>
          </div>
        </div>
      </div>

      {/* Main content */}
      <div className="lg:pl-64">
        {/* Top bar */}
        <div className="bg-white shadow-sm border-b">
          <div className="px-4 sm:px-6 lg:px-8">
            <div className="flex justify-between items-center py-4">
              <div className="flex items-center">
                <button
                  onClick={() => setSidebarOpen(true)}
                  className="text-gray-500 hover:text-gray-700 lg:hidden"
                >
                  <Bars3Icon className="h-6 w-6" />
                </button>
                <div className="ml-4 lg:ml-0">
                  <h2 className="text-lg font-medium text-gray-900">{title}</h2>
                </div>
              </div>
              
              {/* Status indicators */}
              <div className="flex items-center space-x-4">
                {/* Network status */}
                <div className={`flex items-center space-x-2 px-3 py-1 rounded-full text-xs font-medium ${
                  isOnline ? 'bg-green-100 text-green-800' : 'bg-red-100 text-red-800'
                }`}>
                  <WifiIcon className="h-4 w-4" />
                  <span>{isOnline ? 'Online' : 'Offline'}</span>
                </div>

                {/* Sync status */}
                {!isOnline && pendingItems > 0 && (
                  <div className="flex items-center space-x-2 px-3 py-1 bg-yellow-100 text-yellow-800 rounded-full text-xs font-medium">
                    <ExclamationTriangleIcon className="h-4 w-4" />
                    <span>{pendingItems} pending</span>
                  </div>
                )}

                {/* User info */}
                <div className="flex items-center space-x-2">
                  <div className="w-8 h-8 bg-blue-500 rounded-full flex items-center justify-center">
                    <span className="text-white text-sm font-medium">
                      {user?.name?.charAt(0) || 'U'}
                    </span>
                  </div>
                  <div className="hidden sm:block">
                    <p className="text-sm font-medium text-gray-900">{user?.name}</p>
                    <p className="text-xs text-gray-500 capitalize">{user?.role}</p>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Page content */}
        <main className="py-6">
          <div className="px-4 sm:px-6 lg:px-8">
            <motion.div
              initial={{ opacity: 0, y: 20 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.3 }}
            >
              {children}
            </motion.div>
          </div>
        </main>
      </div>
    </div>
  );
}