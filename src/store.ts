// The autosave in the browser, from dotto's indexeddb-store.adapter.ts.
import { freshIds } from './files.ts'
import { readMap } from './map-file.ts'
import type { MapFile } from './map-file.ts'
import type { SavePicture } from './picture-store.ts'
import { isKept } from './picture.ts'
import type { Kept } from './picture.ts'

export type Storage = {
  start?: MapFile
  notice?: string
  off?: string
  save?: (text: string) => Promise<void>
  picture?: { blob: Blob; kept: Kept }
  savePicture?: SavePicture
}

const NAME = 'map-builder'
const STORE = 'maps'
const KEY = 'autosave'
const PICTURE = 'picture'
const PLACE = 'picture-place'

const request = <T>(req: IDBRequest<T>): Promise<T> =>
  new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })

const done = (tx: IDBTransaction): Promise<void> =>
  new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve()
    tx.onabort = () => reject(tx.error)
  })

let db: Promise<IDBDatabase> | undefined
function open() {
  const req = () => {
    const opening = indexedDB.open(NAME, 1)
    opening.onupgradeneeded = () => opening.result.createObjectStore(STORE)
    return request(opening)
  }
  db ??= req().then(
    (opened) => {
      opened.onclose = () => (db = undefined)
      return opened
    },
    (reason: unknown) => {
      db = undefined
      throw reason
    },
  )
  return db
}

let chain: Promise<unknown> = Promise.resolve()
/** Writes in order; resolves when the transaction is complete. */
function save(text: string): Promise<void> {
  const run = chain.then(async () => {
    const tx = (await open()).transaction(STORE, 'readwrite')
    tx.objectStore(STORE).put(text, KEY)
    tx.commit() // without it, a save started on pagehide is dropped with the page
    await done(tx)
  })
  chain = run.catch(() => undefined)
  return run
}

let pictureChain: Promise<unknown> = Promise.resolve()
let stale = false // the new picture was not stored: its place must not go to the old one
/** Its own chain: a large picture must not hold up the save of the map. */
const savePicture: SavePicture = (kept, blob) => {
  const run = pictureChain.then(async () => {
    if (stale && kept && !blob) return
    if (blob) stale = true
    const tx = (await open()).transaction(STORE, 'readwrite')
    const store = tx.objectStore(STORE)
    if (!kept) {
      store.delete(PICTURE)
      store.delete(PLACE)
    } else {
      if (blob) store.put(blob, PICTURE)
      store.put(kept, PLACE)
    }
    tx.commit()
    await done(tx)
    if (blob || !kept) stale = false
  })
  pictureChain = run.catch(() => undefined)
  return run
}

async function readPicture(): Promise<Storage['picture']> {
  try {
    const store = (await open()).transaction(STORE, 'readonly').objectStore(STORE)
    const [blob, kept]: unknown[] = await Promise.all([request(store.get(PICTURE)), request(store.get(PLACE))])
    if (blob instanceof Blob && isKept(kept)) return { blob, kept }
  } catch {
    return // the editor works without the picture
  }
}

/** Only one tab may autosave: it holds this lock as long as it is open. */
const takeLock = () =>
  new Promise<boolean>((resolve, reject) => {
    navigator.locks
      .request(NAME, { ifAvailable: true }, (lock) => {
        resolve(lock !== null)
        if (lock) return new Promise<never>(() => {})
      })
      .catch(reject)
  })

function parse(raw: unknown): MapFile | undefined {
  if (typeof raw !== 'string') return
  try {
    const value: unknown = JSON.parse(raw)
    const { map } = readMap(value)
    return map && freshIds(map)
  } catch {
    return
  }
}

export async function openStorage(): Promise<Storage> {
  try {
    if (!globalThis.indexedDB || !navigator.locks) return { off: 'Autosave is off: this browser cannot store the map.' }
    const mine = await takeLock()
    const other = 'Autosave is off: the map is open in another tab. Use Save map here, or close the other tab and reload.'
    const raw: unknown = await request((await open()).transaction(STORE, 'readonly').objectStore(STORE).get(KEY))
    const start = parse(raw)
    const picture = await readPicture()
    if (!mine) return { start, off: other, picture }
    if (raw === undefined || start) return { start, save, picture, savePicture }
    // Kept as a backup, never deleted without one: both happen in one transaction
    const backup = `${KEY}-backup-${new Date().toISOString()}`
    const tx = (await open()).transaction(STORE, 'readwrite')
    tx.objectStore(STORE).put(raw, backup)
    tx.objectStore(STORE).delete(KEY)
    await done(tx)
    return { save, picture, savePicture, notice: `The saved map could not be read. It is kept in the browser as "${backup}".` }
  } catch (reason) {
    // Not knowing what is saved, nothing may overwrite it
    return { off: `Autosave is off: ${reason instanceof Error ? reason.message : String(reason)}` }
  }
}
