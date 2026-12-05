import { useRef, useState } from 'react'
import { PhotoTip } from '../ui/PhotoTip'
import { IconPhoto } from '../ui/icons'
import { ACCEPT } from './formats'
import { importPhoto, type ImportStage } from './importPhoto'
import { PhotoError } from './decode'
import type { Photo } from '../projects/db'

const STAGE_LABEL: Record<ImportStage, string> = {
  reading: 'Reading…',
  converting: 'Converting HEIC…',
  resizing: 'Preparing…',
  saving: 'Saving…',
}

interface Job {
  name: string
  stage: ImportStage | 'done' | 'error'
  error?: string
}

/** Add-photos area: file picker + drag and drop, with per-file progress. */
export function UploadPanel({ projectId, onImported, compact }: { projectId: string; onImported: (p: Photo) => void; compact?: boolean }) {
  const inputRef = useRef<HTMLInputElement>(null)
  const [jobs, setJobs] = useState<Job[]>([])
  const [dragging, setDragging] = useState(false)

  const run = async (files: File[]) => {
    const start = jobs.length
    setJobs((j) => [...j.filter((x) => x.stage === 'error'), ...files.map((f) => ({ name: f.name, stage: 'reading' as const }))])
    // One at a time keeps memory low on iPad.
    for (let i = 0; i < files.length; i++) {
      const setJob = (patch: Partial<Job>) =>
        setJobs((js) => js.map((j) => (j.name === files[i].name && j.stage !== 'done' && j.stage !== 'error' ? { ...j, ...patch } : j)))
      try {
        const photo = await importPhoto(projectId, files[i], (stage) => setJob({ stage }))
        setJob({ stage: 'done' })
        onImported(photo)
      } catch (err) {
        setJob({ stage: 'error', error: err instanceof PhotoError ? err.message : `Something went wrong with ${files[i].name}.` })
      }
    }
    void start
    setJobs((js) => js.filter((j) => j.stage === 'error'))
  }

  const busy = jobs.some((j) => j.stage !== 'done' && j.stage !== 'error')

  return (
    <section className={compact ? 'upload upload-compact' : 'upload'} aria-label="Add photos">
      <div
        className={dragging ? 'dropzone dragging' : 'dropzone'}
        onDragOver={(e) => { e.preventDefault(); setDragging(true) }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => {
          e.preventDefault()
          setDragging(false)
          const files = [...e.dataTransfer.files]
          if (files.length) void run(files)
        }}
      >
        {!compact && <IconPhoto width={44} height={44} />}
        {!compact && <h2>Add photos of this room</h2>}
        {!compact && <p className="muted">JPEG, PNG or HEIC. Regular photos or a panorama. Drag them here or choose them.</p>}
        <button type="button" className="btn btn-primary" disabled={busy} onClick={() => inputRef.current?.click()}>
          {busy ? 'Adding…' : compact ? 'Add photos' : 'Choose photos'}
        </button>
        <input
          ref={inputRef}
          type="file"
          accept={ACCEPT}
          multiple
          hidden
          onChange={(e) => {
            const files = [...(e.target.files ?? [])]
            e.target.value = ''
            if (files.length) void run(files)
          }}
        />
      </div>
      {jobs.length > 0 && (
        <ul className="jobs" aria-live="polite">
          {jobs.map((j, i) => (
            <li key={i} className={j.stage === 'error' ? 'job job-error' : 'job'}>
              {j.stage === 'error' ? j.error : `${j.name}: ${j.stage === 'done' ? 'Added' : STAGE_LABEL[j.stage]}`}
            </li>
          ))}
        </ul>
      )}
      {!compact && <PhotoTip />}
    </section>
  )
}
