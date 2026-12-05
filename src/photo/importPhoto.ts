/** Upload pipeline: file -> decodable blob -> working copy + thumbnail (worker) -> IndexedDB. */
import { repo } from '../projects/repo'
import type { Photo } from '../projects/db'
import { processPhoto } from '../workers/imageClient'
import { PhotoError, toDecodable } from './decode'
import { isSupportedName } from './formats'

export type ImportStage = 'reading' | 'converting' | 'resizing' | 'saving'

export async function importPhoto(projectId: string, file: File, onStage: (s: ImportStage) => void): Promise<Photo> {
  if (!isSupportedName(file.name, file.type)) {
    throw new PhotoError(`${file.name} isn't a JPEG, PNG or HEIC photo.`)
  }
  onStage('reading')
  const decodable = await toDecodable(file, onStage)
  onStage('resizing')
  let processed
  try {
    processed = await processPhoto(decodable.blob, decodable.orientation)
  } catch (err) {
    console.error(err)
    throw new PhotoError(`Couldn't open ${file.name}. The file may be damaged or too large for this device.`)
  }
  onStage('saving')
  return repo.addPhoto({
    projectId,
    name: file.name.replace(/\.[^.]+$/, ''),
    kind: processed.kind,
    original: file,
    working: processed.working,
    thumb: processed.thumb,
    width: processed.width,
    height: processed.height,
    originalWidth: processed.originalWidth,
    originalHeight: processed.originalHeight,
  })
}
