// FileStore — raw .eml and attachments live on the filesystem, content-addressed under
// DATA_DIR; the DB keeps a registry with a reference count so identical payloads shared by
// duplicate messages survive until the last message referencing them is purged
// (PROJECT_NOTES: Storage Layout / Message Retention).
import { mkdir, readFile, unlink, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { sql } from 'drizzle-orm'
import type { FileStore } from '../contracts.js'
import type { Db, Logger } from './db.js'
import type { StorageSchema } from './schema/types.js'
import { newId, nowIso, sha256Hex } from './ids.js'
import { toInt } from './rows.js'
import { bare } from './sql-dialect.js'

export class LocalFileStore implements FileStore {
  private readonly root: string

  constructor(
    dataDir: string,
    private readonly db: Db,
    private readonly schema: StorageSchema,
    private readonly logger?: Logger,
  ) {
    this.root = path.resolve(dataDir)
  }

  get rootDir(): string {
    return this.root
  }

  async saveRaw(messageId: string, raw: Buffer): Promise<string> {
    const sha = sha256Hex(raw)
    const rel = path.posix.join('raw', sha.slice(0, 2), `${sha}.eml`)
    await this.write(rel, raw)
    await this.register(rel, sha, 'raw', raw.length, messageId)
    return rel
  }

  async saveAttachment(
    messageId: string,
    filename: string,
    data: Buffer,
    mimeType: string,
  ): Promise<{ id: string; path: string; size: number }> {
    const sha = sha256Hex(data)
    const rel = path.posix.join('att', sha.slice(0, 2), sha)
    await this.write(rel, data)
    await this.register(rel, sha, 'attachment', data.length, messageId)
    // filename/mimeType belong to the attachments row (written by MessageStore.insert),
    // the payload here is keyed only by its content hash.
    return { id: newId('att'), path: rel, size: data.length }
  }

  async readRaw(relPath: string): Promise<Buffer> {
    return this.read(relPath)
  }

  async read(relPath: string): Promise<Buffer> {
    return readFile(this.absolute(relPath))
  }

  exists(relPath: string): boolean {
    try {
      this.absolute(relPath)
      return true
    } catch {
      return false
    }
  }

  /** Drops one reference per path; unlinks and forgets the row at refcount 0. */
  async release(relPaths: string[]): Promise<string[]> {
    const removed: string[] = []
    const fl = this.schema.files
    await this.db.transaction(async (tx) => {
      for (const rel of relPaths) {
        let normalized: string
        try {
          normalized = this.normalize(rel)
        } catch (err) {
          this.logger?.warn('refused to release path outside the data dir', { rel, error: String(err) })
          continue
        }
        await tx.run(
          sql`update ${fl} set ${bare(fl.refcount)} = ${fl.refcount} - 1 where ${fl.path} = ${normalized}`,
        )
        const row = await tx.get(
          sql`select ${fl.refcount} as refcount, ${fl.sha256} as sha256 from ${fl} where ${fl.path} = ${normalized}`,
        )
        if (!row || toInt(row.refcount) > 0) continue
        await tx.run(sql`delete from ${fl} where ${fl.path} = ${normalized}`)
        try {
          await unlink(this.absolute(normalized))
          removed.push(normalized)
        } catch (err) {
          const code = (err as NodeJS.ErrnoException).code
          if (code !== 'ENOENT') {
            this.logger?.warn('could not unlink stored file', { path: normalized, error: String(err) })
          }
          removed.push(normalized)
        }
      }
    })
    return removed
  }

  /** Registry snapshot for metrics (store size) and the retention job. */
  async registryStats(): Promise<{ files: number; bytes: number }> {
    const fl = this.schema.files
    const row = await this.db.get(
      sql`select count(*) as files, coalesce(sum(${fl.size}), 0) as bytes from ${fl}`,
    )
    return { files: toInt(row?.files), bytes: toInt(row?.bytes) }
  }

  absolute(relPath: string): string {
    const rel = this.normalize(relPath)
    // Stored paths are also accepted when an operator passes an absolute one that is
    // already inside the data dir (e.g. restored from a backup).
    const abs = path.isAbsolute(rel) ? path.resolve(rel) : path.resolve(this.root, rel)
    if (abs !== this.root && !abs.startsWith(this.root + path.sep)) {
      throw new Error(`path escapes the data dir: ${relPath}`)
    }
    return abs
  }

  private normalize(relPath: string): string {
    const rel = String(relPath ?? '').trim()
    if (!rel) throw new Error('empty path')
    if (rel.includes('\0')) throw new Error('invalid path')
    return rel.replaceAll('\\', '/')
  }

  private async write(rel: string, data: Buffer): Promise<void> {
    const abs = this.absolute(rel)
    await mkdir(path.dirname(abs), { recursive: true })
    try {
      // 'wx' keeps content-addressed writes cheap and race-safe: first writer wins.
      await writeFile(abs, data, { flag: 'wx' })
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err
    }
  }

  private async register(
    rel: string,
    sha: string,
    kind: 'raw' | 'attachment',
    size: number,
    messageId: string,
  ): Promise<void> {
    const fl = this.schema.files
    await this.db.run(
      sql`insert into ${fl} (${bare(fl.path)}, ${bare(fl.sha256)}, ${bare(fl.kind)}, ${bare(fl.size)}, ${bare(fl.refcount)}, ${bare(fl.createdAt)})
          values (${rel}, ${sha}, ${kind}, ${size}, ${1}, ${nowIso()})
          on conflict (${bare(fl.path)}) do update set ${bare(fl.refcount)} = ${fl.refcount} + 1`,
    )
    this.logger?.debug?.('stored file', { path: rel, kind, messageId })
  }
}
