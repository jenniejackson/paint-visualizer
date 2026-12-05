import { useRoute } from './router'
import { HomeScreen } from './HomeScreen'
import { ProjectScreen } from './ProjectScreen'

export function App() {
  const route = useRoute()
  if (route.name === 'project') return <ProjectScreen key={route.projectId} projectId={route.projectId} photoId={route.photoId} />
  return <HomeScreen />
}
