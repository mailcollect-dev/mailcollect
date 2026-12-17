import { currentUser } from '../../../../utils/auth'
import { fail } from '../../../../utils/http'
import { db } from '../../../../utils/store'

export default defineEventHandler(async (event) => {
  if (await proxyToBackend(event)) return
  const user = currentUser(event)
  const id = getRouterParam(event, 'id')
  const d = db()
  const folder = d.folders.find(f => f.id === id && f.userId === user.id)
  if (!folder) fail('NOT_FOUND', 'Folder not found')
  if (folder.system) fail('VALIDATION', 'System folders cannot be deleted')
  d.folders = d.folders.filter(f => f.id !== id)
  for (const st of Object.values(d.states[user.id] ?? {})) {
    st.folderIds = st.folderIds.filter(fid => fid !== id)
  }
  return { ok: true }
})
