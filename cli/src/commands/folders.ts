// `folders` (list alias + create/delete). Split verbatim out of commands.ts.
import type { Command } from 'commander'
import { Client, FolderItem } from '../client.js'
import { emitJson, folderLine, status } from '../output.js'
import { clientFor, resolveFolder, type Opts } from './common.js'

async function listFolders(opts: Opts, cmd: Command): Promise<void> {
  const client = clientFor(cmd)
  const folders = await client.listFolders()
  if (opts['json']) emitJson(folders)
  else for (const f of folders) process.stdout.write(folderLine(f) + '\n')
}

export function registerFolders(program: Command): void {
  const folders = program
    .command('folders')
    .description('list folders (default) — or create/delete one')
    .option('--json', 'machine-readable JSON (Folder[] with per-folder count)')
    .action(async (_opts: Opts, cmd: Command) => listFolders(cmd.optsWithGlobals() as Opts, cmd))

  folders
    .command('list')
    .description('list folders (same as bare `folders`)')
    .option('--json', 'machine-readable JSON (Folder[] with per-folder count)')
    .action(async (_opts: Opts, cmd: Command) => listFolders(cmd.optsWithGlobals() as Opts, cmd))

  folders
    .command('create <name>')
    .description('create a user folder')
    .option('--json', 'machine-readable JSON (Folder)')
    .action(async (name: string, _opts: Opts, cmd: Command) => {
      const opts = cmd.optsWithGlobals() as Opts
      const client = clientFor(cmd)
      const created = await client.postJson('/folders', { name })
      const folder = Client.parseWith(FolderItem, created, 'POST /folders')
      if (opts['json']) emitJson(folder)
      else process.stdout.write(folderLine(folder) + '\n')
    })

  folders
    .command('delete <idOrName>')
    .description('delete a folder by id or name (system folders are rejected)')
    .option('--json', 'machine-readable JSON')
    .option('-q, --quiet', 'suppress confirmation')
    .action(async (idOrName: string, _opts: Opts, cmd: Command) => {
      const opts = cmd.optsWithGlobals() as Opts
      const client = clientFor(cmd)
      const folder = await resolveFolder(client, idOrName)
      await client.deleteVoid(`/folders/${encodeURIComponent(folder.id)}`)
      if (opts['json']) emitJson({ deleted: folder.id, name: folder.name })
      else status(opts['quiet'], `deleted folder ${folder.id} (${folder.name})`)
    })
}
