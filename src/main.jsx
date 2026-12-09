import React from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import { AdminDashboardRoute, AdminLanding, AdminLoginPage } from './AdminPortal.jsx'
import Demo from './Demo.jsx'
import Home from './Home.jsx'

const route = window.location.pathname.replace(/\/+$/, '') || '/'
const App = route === '/demo'
  ? Demo
  : route === '/admin/login'
    ? AdminLoginPage
    : route === '/admin/dashboard'
      ? AdminDashboardRoute
      : route === '/admin' || route.startsWith('/admin/')
        ? AdminLanding
        : Home

createRoot(document.getElementById('root')).render(<React.StrictMode><App /></React.StrictMode>)
