import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { Capacitor } from '@capacitor/core'
import { registerSW } from 'virtual:pwa-register'
import './index.css'
import App from './App/000--App/App'
import { createBrowserRouter, RouterProvider } from 'react-router-dom'
import Home from './App/100--Home/Home'
import InterviewForm from './App/200--Interview/InterviewForm'
import CandidatePhotos from './App/300--CandidatePhotos/CandidatePhotos'
import LocalArchives from './App/400--LocalArchives/LocalArchives'
import CandidateNotes from './App/500--CandidateNotes/CandidateNotes'
import InterviewResults from './App/600--InterviewResults/InterviewResults'
import InterviewResultDetail from './App/600--InterviewResults/InterviewResultDetail'
import RecoveryUpload from './App/700--Recovery/RecoveryUpload'
import RecoveryInbox from './App/700--Recovery/RecoveryInbox'

if (!Capacitor.isNativePlatform()) registerSW()

const router = createBrowserRouter(
  [
    {
      path: "/",
      element: <App />,
      children: [
        {
          index: true,
          element: <Home />
        },
        {
          path: "interviews/new",
          element: <InterviewForm />
        },
        {
          path: "interviews/drafts/:draftId",
          element: <InterviewForm />
        },
        {
          path: "candidate-photos",
          element: <CandidatePhotos />
        },
        {
          path: "local-archives",
          element: <LocalArchives />
        },
        {
          path: "candidate-notes",
          element: <CandidateNotes />
        },
        {
          path: "resultats",
          element: <InterviewResults />
        },
        {
          path: "resultats/:interviewId",
          element: <InterviewResultDetail />
        },
        {
          path: "interview-results/:interviewId",
          element: <InterviewResultDetail />
        },
        {
          path: "envoi",
          element: <RecoveryUpload />
        },
        {
          path: "recovery-inbox",
          element: <RecoveryInbox />
        }
      ]
    }
  ]
)


createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <RouterProvider router={router} />
  </StrictMode>,
)
