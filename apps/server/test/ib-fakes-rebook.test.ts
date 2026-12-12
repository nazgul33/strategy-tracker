import { makeIbFakes } from './ib-fakes'
import { rebookRepoCases } from './ib-rebook-repo-cases'

rebookRepoCases('fake rebook', async () => makeIbFakes().repos)
