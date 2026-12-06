import { useRoute } from './router'
import { HomeScreen } from './HomeScreen'
import { ProjectScreen } from './ProjectScreen'
import { UpdateBanner } from './UpdateBanner'
import { ErrorBoundary } from './ErrorBoundary'

export function App() {
  const route = useRoute()
  return (
    <>
      <ErrorBoundary key={route.name === 'project' ? route.projectId : 'home'}>
        {route.name === 'project'
          ? <ProjectScreen key={route.projectId} projectId={route.projectId} photoId={route.photoId} />
          : <HomeScreen />}
      </ErrorBoundary>
      <UpdateBanner />
    </>
  )
}
