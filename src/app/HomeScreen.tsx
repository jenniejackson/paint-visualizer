import { useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db, type Project } from '../projects/db'
import { repo, requestPersistentStorage } from '../projects/repo'
import { ConfirmDialog } from '../ui/ConfirmDialog'
import { IconPhoto, IconPlus, IconTrash } from '../ui/icons'
import { useObjectUrl } from '../ui/useObjectUrl'
import { navigate } from './router'

export function HomeScreen() {
  const projects = useLiveQuery(() => repo.listProjects(), [])
  const [creating, setCreating] = useState(false)
  const [name, setName] = useState('')
  const [toDelete, setToDelete] = useState<Project | null>(null)

  const create = async (e: React.FormEvent) => {
    e.preventDefault()
    const project = await repo.createProject(name)
    void requestPersistentStorage()
    setName('')
    setCreating(false)
    navigate({ name: 'project', projectId: project.id })
  }

  return (
    <div className="screen home">
      <header className="topbar">
        <h1 className="app-title">Paint Visualizer</h1>
        {!creating && (
          <button type="button" className="btn btn-primary" onClick={() => setCreating(true)}>
            <IconPlus /> New room
          </button>
        )}
      </header>

      <main className="home-main">
        {creating && (
          <form className="new-room card" onSubmit={create}>
            <label htmlFor="room-name">Room name</label>
            <div className="row">
              <input id="room-name" className="input" autoFocus placeholder="e.g. Living room" value={name} onChange={(e) => setName(e.target.value)} />
              <button type="submit" className="btn btn-primary">Create</button>
              <button type="button" className="btn" onClick={() => setCreating(false)}>Cancel</button>
            </div>
          </form>
        )}

        {projects && projects.length === 0 && !creating && (
          <div className="empty">
            <IconPhoto width={48} height={48} />
            <h2>Preview paint colors on your own rooms</h2>
            <p>Start a room, add a few photos, and everything is saved on this device. Nothing is uploaded anywhere.</p>
            <button type="button" className="btn btn-primary" onClick={() => setCreating(true)}>
              <IconPlus /> New room
            </button>
          </div>
        )}

        {projects && projects.length > 0 && (
          <ul className="project-grid" aria-label="Rooms">
            {projects.map((p) => (
              <ProjectCard key={p.id} project={p} onDelete={() => setToDelete(p)} />
            ))}
          </ul>
        )}
      </main>

      <ConfirmDialog
        open={!!toDelete}
        title={`Delete “${toDelete?.name}”?`}
        message="This removes the room and all its photos from this device. It can't be undone."
        confirmLabel="Delete room"
        danger
        onCancel={() => setToDelete(null)}
        onConfirm={async () => {
          if (toDelete) await repo.deleteProject(toDelete.id)
          setToDelete(null)
        }}
      />
    </div>
  )
}

function ProjectCard({ project, onDelete }: { project: Project; onDelete: () => void }) {
  const info = useLiveQuery(async () => {
    const first = await db.photos.where('[projectId+createdAt]').between([project.id, -Infinity], [project.id, Infinity]).first()
    const count = await db.photos.where('projectId').equals(project.id).count()
    return { thumb: first?.thumb, count }
  }, [project.id])
  const url = useObjectUrl(info?.thumb)
  const updated = new Date(project.updatedAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })

  return (
    <li className="project-card card">
      <a className="project-link" href={`#/room/${encodeURIComponent(project.id)}`}>
        <div className="project-thumb">{url ? <img src={url} alt="" /> : <IconPhoto width={40} height={40} />}</div>
        <div className="project-meta">
          <span className="project-name">{project.name}</span>
          <span className="muted">
            {info?.count ?? 0} {info?.count === 1 ? 'photo' : 'photos'} · {updated}
          </span>
        </div>
      </a>
      <button type="button" className="icon-btn" aria-label={`Delete ${project.name}`} onClick={onDelete}>
        <IconTrash />
      </button>
    </li>
  )
}
