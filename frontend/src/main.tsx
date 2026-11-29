import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App.tsx'
import './index.css'
import { ClassroomProvider } from './store/ClassroomProvider.tsx'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ClassroomProvider>
      <App />
    </ClassroomProvider>
  </StrictMode>,
)
