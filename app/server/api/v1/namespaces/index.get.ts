import { namespacesDb } from '../../../utils/store'

export default defineEventHandler(async (event) => {
  if (await proxyToBackend(event)) return
  return { items: namespacesDb() }
})
