import { describe } from 'bun:test'
import { makeIbSimFake } from './ib-sim-fakes'
import { simRepoCases } from './ib-sim-repo-cases'

describe('ib sim fake repository', () => {
  simRepoCases(async () => makeIbSimFake().repo)
})
