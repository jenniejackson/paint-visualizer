import { useRoute } from './router'
import { HomeScreen } from './HomeScreen'
import { ProjectScreen } from './ProjectScreen'
import { UpdateBanner } from './UpdateBanner'

export function App() {
  const route = useRoute()
  return (
    <>
      {route.name === 'project'
        ? <ProjectScreen key={route.projectId} projectId={route.projectId} photoId={route.photoId} />
        : <HomeScreen />}
      <UpdateBanner />
    </>
  )
}
