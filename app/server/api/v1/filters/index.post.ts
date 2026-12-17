import { z } from 'zod'
import {
  ConditionGroup as ConditionGroupSchema, FilterAction as FilterActionSchema,
  type MessageFilter,
} from '@mailcollect/shared'
import { currentUser } from '../../../utils/auth'
import { fail, parseBody } from '../../../utils/http'
import { db, nextId } from '../../../utils/store'

export const FilterInput = z.object({
  order: z.number().int().min(0).optional(),
  stop: z.boolean().optional(),
  match: ConditionGroupSchema,
  actions: z.array(FilterActionSchema).min(1),
})

export default defineEventHandler(async (event) => {
  if (await proxyToBackend(event)) return
  const user = currentUser(event)
  if (user.id === 'anonymous') fail('AUTH_REQUIRED', 'Anonymous cannot own filters')
  const body = await parseBody(event, FilterInput)
  const d = db()
  for (const a of body.actions) {
    if (a.type === 'moveTo') {
      for (const fid of a.folderIds) {
        if (!d.folders.some(f => f.id === fid && f.userId === user.id)) {
          fail('VALIDATION', `Unknown folder id: ${fid}`)
        }
      }
    }
  }
  const filter: MessageFilter = {
    id: nextId('flt'),
    userId: user.id,
    order: body.order ?? d.filters.filter(f => f.userId === user.id).length,
    stop: body.stop ?? false,
    match: body.match,
    actions: body.actions,
  }
  d.filters.push(filter)
  return filter
})
