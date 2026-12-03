import { expect, test } from 'bun:test'
import { httpNotify } from '../src/http/routes/ib-entries'
import { makeDeps, makeFakes } from './http-fakes'

test('httpNotify hands the deps\' chats, send and notification repo', () => {
  const deps = makeDeps(makeFakes())
  expect(httpNotify(deps)).toEqual({ allowedChatIds: deps.allowedChatIds, send: deps.send, notificationRepo: deps.repos.notificationRepo })
})
