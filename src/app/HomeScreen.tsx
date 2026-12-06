import { useRef, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db, type Project } from '../projects/db'
import { repo, requestPersistentStorage } from '../projects/repo'
import { backupFileName, BackupError, exportRoom, importRoom } from '../projects/backup'
import { ConfirmDialog } from '../ui/ConfirmDialog'
import { IconDownload, IconPhoto, IconPlus, IconTrash, IconUpload } from '../ui/icons'
import { saveFile } from '../ui/saveFile'
import { InstallTip } from './InstallTip'
import { useObjectUrl } from '../ui/useObjectUrl'
import { navigate } from './router'

export function HomeScreen() {
  const projects = useLiveQuery(() => repo.listProjects(), [])
  const [creating, setCreating] = useState(false)
  const [name, setName] = useState('')
  const [toDelete, setToDelete] = useState<Project | null>(null)
  const [status, setStatus] = useState<{ text: string; error?: boolean } | null>(null)
  const fileRef = useRef<HTMLInputElement>(null)

  const backUp = async (p: Project) => {
    setStatus({ text: `Saving a backup of ${p.name}…` })
    try {
      const file = await exportRoom(db, p.id)
      const saved = await saveFile(file, backupFileName(p.name), p.name)
      setStatus(saved ? { text: `Backup of ${p.name} saved. Open it here, or in another browser, with Open a backup.` } : null)
    } catch (err) {
      console.error(err)
      setStatus({ text: `The backup couldn't be made. ${err instanceof Error ? err.message : ''}`.trim(), error: true })
    }
  }

  const restore = async (file: File) => {
    setStatus({ text: `Opening ${file.name}…` })
    try {
      const p = await importRoom(db, file)
      void requestPersistentStorage()
      setStatus({ text: `${p.name} was added from the backup.` })
    } catch (err) {
      console.error(err)
      setStatus({ text: err instanceof BackupError ? err.message : "That backup couldn't be opened. It may be damaged, or this device may be low on space.", error: true })
    }
  }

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
        <button type="button" className="btn" onClick={() => fileRef.current?.click()} title="Add a room from a backup file">
          <IconUpload /> Open a backup
        </button>
        <input ref={fileRef} type="file" hidden onChange={(e) => {
          const f = e.target.files?.[0]
          e.target.value = ''
          if (f) void restore(f)
        }} />
        {!creating && (
          <button type="button" className="btn btn-primary" onClick={() => setCreating(true)}>
            <IconPlus /> New room
          </button>
        )}
      </header>

      <main className="home-main">
        <InstallTip />
        {status && (
          <p className={status.error ? 'home-status error' : 'home-status'} role={status.error ? 'alert' : 'status'}>
            <span>{status.text}</span>
            <button type="button" className="icon-btn" aria-label="Dismiss" onClick={() => setStatus(null)}>×</button>
          </p>
        )}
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
            <p>Moving rooms from another browser? Save a backup there, then use <strong>Open a backup</strong> here.</p>
            <button type="button" className="btn btn-primary" onClick={() => setCreating(true)}>
              <IconPlus /> New room
            </button>
          </div>
        )}

        {projects && projects.length > 0 && (
          <ul className="project-grid" aria-label="Rooms">
            {projects.map((p) => (
              <ProjectCard key={p.id} project={p} onDelete={() => setToDelete(p)} onBackUp={() => void backUp(p)} />
            ))}
          </ul>
        )}
      </main>

      <ConfirmDialog
        open={!!toDelete}
        title={`Delete “${toDelete?.name}”?`}
        message="This removes the room and all its photos from this device. It can't be undone. To keep a copy, save a backup first."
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

function ProjectCard({ project, onDelete, onBackUp }: { project: Project; onDelete: () => void; onBackUp: () => void }) {
  const info = useLiveQuery(async () => {
    const first = await db.photos.where('[projectId+createdAt]').between([project.id, -Infinity], [project.id, Infinity]).first()
    const count = await db.photos.where('projectId').equals(project.id).count()
    return { thumb: first?.thumb, count }
  }, [project.id])
  const url = useObjectUrl(project.cover ?? info?.thumb)
  const dots = project.cover ? (project.coverColors ?? []).filter((c, i, a) => a.indexOf(c) === i).slice(0, 5) : []
  const updated = new Date(project.updatedAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })

  return (
    <li className="project-card card">
      <a className="project-link" href={`#/room/${encodeURIComponent(project.id)}`}>
        <div className="project-thumb">
          {url ? <img src={url} alt="" /> : <IconPhoto width={40} height={40} />}
          {dots.length > 0 && (
            <span className="project-dots" aria-hidden="true">
              {dots.map((c) => <span key={c} style={{ background: c }} />)}
            </span>
          )}
        </div>
        <div className="project-meta">
          <span className="project-name">{project.name}</span>
          <span className="muted">
            {info?.count ?? 0} {info?.count === 1 ? 'photo' : 'photos'} · {updated}
          </span>
        </div>
      </a>
      <div className="project-actions">
        <button type="button" className="icon-btn" aria-label={`Save a backup of ${project.name}`} title="Save a backup" onClick={onBackUp}>
          <IconDownload />
        </button>
        <button type="button" className="icon-btn" aria-label={`Delete ${project.name}`} title="Delete room" onClick={onDelete}>
          <IconTrash />
        </button>
      </div>
    </li>
  )
}
