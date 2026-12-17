import { z } from 'zod'
import {
  ConditionGroup as ConditionGroupSchema, FilterAction as FilterActionSchema,
  type MessageFilter,
} from '@mailcollect/shared'
import { currentUser } from '../../../../utils/auth'
import { fail, parseBody } from '../../../../utils/http'
import { db } from '../../../../utils/store'

const FilterPatch = z.object({
  order: z.number().int().min(0).optional(),
  stop: z.boolean().optional(),
  match: ConditionGroupSchema.optional(),
  actions: z.array(FilterActionSchema).min(1).optional(),
})

export default defineEventHandler(async (event) => {
  if (await proxyToBackend(event)) return
  const user = currentUser(event)
  const id = getRouterParam(event, 'id')
  const filter = db().filters.find(f => f.id === id && f.userId === user.id)
  if (!filter) fail('NOT_FOUND', 'Filter not found')
  const body = await parseBody(event, FilterPatch)
  if (body.order !== undefined) filter.order = body.order
  if (body.stop !== undefined) filter.stop = body.stop
  if (body.match !== undefined) filter.match = body.match
  if (body.actions !== undefined) filter.actions = body.actions
  return filter
})
