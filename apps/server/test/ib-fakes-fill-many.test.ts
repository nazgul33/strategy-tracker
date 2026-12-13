import { makeIbFakes } from './ib-fakes'
import { fillManyRepoCases } from './ib-fill-many-repo-cases'

fillManyRepoCases('fake insertMany', async () => makeIbFakes().repos)
