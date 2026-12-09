import React, { lazy, Suspense } from 'react'
import { BrowserRouter, Navigate, Route, Routes, useParams } from 'react-router-dom'
import Providers from './app/providers'
import { NavBar } from './components/NavBar'
import { RequireAuth } from './components/RequireAuth'
import { currentUserId, useAuthStatus, useSignal } from './state/appState'
import { Spinner } from './components/Spinner'

// Landing, NotFound, login and the practice redirect stay eager: they're the first paint for
// signed-out visitors and crawlers, or trivially small. Everything else is a route-level chunk.
import { Landing } from './views/Landing'
import { NotFound } from './views/NotFound'
import PracticeIndexRedirect from './app/practice/page'
import { MsalLoginPanel } from './components/MsalLoginPanel'

const Dashboard = lazy(() => import('./views/Dashboard').then((m) => ({ default: m.Dashboard })))
const GroupSetDetail = lazy(() => import('./views/GroupSetDetail').then((m) => ({ default: m.GroupSetDetail })))
const Groups = lazy(() => import('./views/Groups').then((m) => ({ default: m.Groups })))
const SessionsHubView = lazy(() => import('./views/SessionsHubView').then((m) => ({ default: m.SessionsHubView })))
const ModeratorView = lazy(() => import('./views/ModeratorView').then((m) => ({ default: m.ModeratorView })))
const PrivacyPolicy = lazy(() => import('./views/PrivacyPolicy').then((m) => ({ default: m.PrivacyPolicy })))
const Profile = lazy(() => import('./views/Profile').then((m) => ({ default: m.Profile })))
const Repertoire = lazy(() => import('./views/Repertoire').then((m) => ({ default: m.Repertoire })))
const SetBuilder = lazy(() => import('./views/SetBuilder').then((m) => ({ default: m.SetBuilder })))
const SetDetail = lazy(() => import('./views/SetDetail').then((m) => ({ default: m.SetDetail })))
const TuneDetail = lazy(() => import('./views/TuneDetail').then((m) => ({ default: m.TuneDetail })))
const TuneLibraryDetail = lazy(() => import('./views/TuneLibraryDetail').then((m) => ({ default: m.TuneLibraryDetail })))
const TunesSearchPage = lazy(() => import('./app/tunes/page'))
const TunesPopularPage = lazy(() => import('./app/tunes/popular/page'))
const TunesNewestPage = lazy(() => import('./app/tunes/newest/page'))
const TuneHubView = lazy(() => import('./views/tuneLibrary/TuneHubView').then((m) => ({ default: m.TuneHubView })))
const IdentifyPage = lazy(() => import('./app/identify/page'))
const GroupDetailLayout = lazy(() => import('./app/group/[groupId]/layout'))
const PublicProfileLayout = lazy(() => import('./app/profile/[username]/layout'))
const ProfileOverviewPanel = lazy(() => import('./views/profile/ProfileOverviewPanel').then((m) => ({ default: m.ProfileOverviewPanel })))
const ProfileSetsPanel = lazy(() => import('./views/profile/ProfileSetsPanel').then((m) => ({ default: m.ProfileSetsPanel })))
const ProfileTunesPanel = lazy(() => import('./views/profile/ProfileTunesPanel').then((m) => ({ default: m.ProfileTunesPanel })))
const GroupOverviewPanel = lazy(() => import('./views/group/GroupOverviewPanel').then((m) => ({ default: m.GroupOverviewPanel })))
const GroupTunesPanel = lazy(() => import('./views/group/GroupTunesPanel').then((m) => ({ default: m.GroupTunesPanel })))
const GroupSetsPanel = lazy(() => import('./views/group/GroupSetsPanel').then((m) => ({ default: m.GroupSetsPanel })))
const GroupRepertoirePanel = lazy(() => import('./views/group/GroupRepertoirePanel').then((m) => ({ default: m.GroupRepertoirePanel })))
const GroupMembersPanel = lazy(() => import('./views/group/GroupMembersPanel').then((m) => ({ default: m.GroupMembersPanel })))
const GroupSettingsPanel = lazy(() => import('./views/group/GroupSettingsPanel').then((m) => ({ default: m.GroupSettingsPanel })))
const GroupActivityPanel = lazy(() => import('./views/group/GroupActivityPanel').then((m) => ({ default: m.GroupActivityPanel })))
const PracticeLayout = lazy(() => import('./app/practice/layout'))
const DailyQueuePage = lazy(() => import('./app/practice/queue/page'))
const EarPage = lazy(() => import('./app/practice/ear/page'))
const IntervalsPage = lazy(() => import('./app/practice/intervals/page'))
const FretboardPage = lazy(() => import('./app/practice/fretboard/page'))

// Nested panels get their own boundary so switching tabs keeps the layout (header, tabs) on screen
// while the next panel's chunk loads, instead of falling back to the page-level spinner.
const panelFallback = <div className="spinner-row"><Spinner /></div>

function isAuthRedirectReturn(): boolean {
  if (typeof window === 'undefined') return false
  const hash = window.location.hash
  const search = window.location.search
  return (
    hash.includes('code=') ||
    hash.includes('id_token=') ||
    hash.includes('error=') ||
    (search.includes('code=') && search.includes('state='))
  )
}

function HomePage() {
  const userId = useSignal(currentUserId)
  const status = useAuthStatus()
  if (status === 'pending' && isAuthRedirectReturn()) {
    return <div className="spinner-row" style={{ minHeight: '80dvh' }}><Spinner /></div>
  }
  return userId ? <Dashboard /> : <Landing />
}

function TuneDetailRoute() {
  const { userTuneId } = useParams<{ userTuneId: string }>()
  return (
    <RequireAuth message="Sign in to view your personal repertoire.">
      <TuneDetail userTuneId={userTuneId} />
    </RequireAuth>
  )
}

function TuneLibraryDetailRoute() {
  const { tuneId } = useParams<{ tuneId: string }>()
  return <TuneLibraryDetail tuneId={tuneId} />
}

function SetDetailRoute() {
  const { setId } = useParams<{ setId: string }>()
  return <SetDetail setId={setId} />
}

function GroupSetDetailRoute() {
  const { groupSetId } = useParams<{ groupSetId: string }>()
  return (
    <RequireAuth message="Sign in to view group sets.">
      <GroupSetDetail groupSetId={groupSetId} />
    </RequireAuth>
  )
}

export function App() {
  return (
    <BrowserRouter>
      <Providers>
        <NavBar />
        <main>
          <Suspense fallback={<div className="spinner-row" style={{ minHeight: '80dvh' }}><Spinner /></div>}>
            <Routes>
            <Route path="/" element={<HomePage />} />
            <Route path="/login" element={<MsalLoginPanel />} />
            <Route path="/privacy" element={<PrivacyPolicy />} />
            <Route
              path="/repertoire"
              element={
                <RequireAuth message="Sign in to manage your repertoire.">
                  <Repertoire />
                </RequireAuth>
              }
            />
            <Route path="/tune/:userTuneId" element={<TuneDetailRoute />} />

            {/* Tune Library */}
            <Route path="/tunes" element={<TunesSearchPage />} />
            <Route path="/tunes/newest" element={<TunesNewestPage />} />
            <Route path="/tunes/popular" element={<TunesPopularPage />} />
            <Route path="/tunes/type/:typeSlug" element={<TuneHubView />} />
            <Route path="/tunes/type/:typeSlug/:keySlug" element={<TuneHubView />} />
            <Route path="/tunes/:tuneId" element={<TuneLibraryDetailRoute />} />

            {/* Tune Identifier */}
            <Route path="/identify" element={<IdentifyPage />} />

            {/* Sets */}
            <Route
              path="/sets"
              element={
                <RequireAuth message="Sign in to build and view tune sets.">
                  <SetBuilder />
                </RequireAuth>
              }
            />
            <Route path="/set/:setId" element={<SetDetailRoute />} />

            {/* Practice Room */}
            <Route path="/practice" element={<PracticeIndexRedirect />} />
            <Route path="/practice/*" element={
              <PracticeLayout>
                <Suspense fallback={panelFallback}>
                <Routes>
                  {/* Ear training, intervals, and fretboard are open to everyone;
                      the daily queue is built on the player's own repertoire. */}
                  <Route path="queue" element={
                    <RequireAuth message="Sign in to get a daily practice queue built from your repertoire.">
                      <DailyQueuePage />
                    </RequireAuth>
                  } />
                  <Route path="ear" element={<EarPage />} />
                  <Route path="intervals" element={<IntervalsPage />} />
                  <Route path="fretboard" element={<FretboardPage />} />
                  <Route path="*" element={<NotFound />} />
                </Routes>
                </Suspense>
              </PracticeLayout>
            } />

            {/* Groups */}
            <Route path="/groups" element={<Groups />} />
            <Route path="/sessions/*" element={<SessionsHubView />} />
            <Route path="/group/:groupId/*" element={
              <GroupDetailLayout>
                <Suspense fallback={panelFallback}>
                <Routes>
                  <Route path="" element={<GroupOverviewPanel />} />
                  <Route path="tunes" element={<GroupTunesPanel />} />
                  <Route path="sets" element={<GroupSetsPanel />} />
                  <Route path="repertoire" element={<GroupRepertoirePanel />} />
                  <Route path="activity" element={<GroupActivityPanel />} />
                  <Route path="members" element={<GroupMembersPanel />} />
                  <Route path="settings" element={<GroupSettingsPanel />} />
                  <Route path="*" element={<NotFound />} />
                </Routes>
                </Suspense>
              </GroupDetailLayout>
            } />
            <Route path="/groupset/:groupSetId" element={<GroupSetDetailRoute />} />

            {/* Profile & Moderator */}
            <Route
              path="/profile"
              element={
                <RequireAuth message="Sign in to view your profile and settings.">
                  <Profile />
                </RequireAuth>
              }
            />
            <Route path="/profile/:username/*" element={
              <PublicProfileLayout>
                <Suspense fallback={panelFallback}>
                <Routes>
                  <Route path="" element={<ProfileOverviewPanel />} />
                  <Route path="tunes" element={<ProfileTunesPanel />} />
                  <Route path="sets" element={<ProfileSetsPanel />} />
                  <Route path="*" element={<NotFound />} />
                </Routes>
                </Suspense>
              </PublicProfileLayout>
            } />
            <Route
              path="/moderator"
              element={
                <RequireAuth message="Sign in to access moderator tools.">
                  <ModeratorView />
                </RequireAuth>
              }
            />

            {/* Catch-all: show a branded 404 rather than silently bouncing to home */}
            <Route path="*" element={<NotFound />} />
          </Routes>
          </Suspense>
        </main>
      </Providers>
    </BrowserRouter>
  )
}

export default App
