/**
 * The staging fake market's command line: `serve` runs the fake market, every other command steps it through the control API.
 * Run from the repo root: `bun --no-env-file scripts/staging-market.ts serve`, then `bun --no-env-file scripts/staging-market.ts jump STGA 2:1`.
 */
import { makeMarketHandler } from './staging-market-server'
import { existsSync } from 'node:fs'
import { CommandError, DEFAULT_STATE_FILE, fileStore, stateFileLine } from './staging-market-state'

export type CliAction =
  | { kind: 'serve'; port: number; host: string; statePath: string }
  | { kind: 'send'; port: number; body: Record<string, unknown> }
  | { kind: 'status'; port: number }

const DEFAULT_PORT = 8790
const USAGE = [
  'usage: staging-market.ts serve [--port 8790] [--host 127.0.0.1] [--state <file>]',
  '       staging-market.ts quiet|normal <T> | jump <T> <n:d> | report <T> [<n:d>] [--on YYYY-MM-DD]',
  '       staging-market.ts drift <T> <factor> | list <T> <YYYY-MM-DD> <n:d> | unlist <T> <YYYY-MM-DD>',
  '       staging-market.ts status | reset --yes   (every sending command takes [--port 8790])',
].join('\n')

const usage = (why: string): CommandError => new CommandError(`${why}\n${USAGE}`)
const DATED = ['quiet', 'normal', 'jump', 'report']
const VALUE_FLAGS = ['--port', '--host', '--state', '--on']

export function parseCliArgs(argv: string[]): CliAction {
  const words: string[] = []
  const flags = new Map<string, string>()
  let yes = false
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!
    if (arg === '--yes') yes = true
    else if (VALUE_FLAGS.includes(arg)) {
      const value = argv[++i]
      if (value === undefined) throw usage(`${arg} needs a value`)
      flags.set(arg, value)
    } else if (arg.startsWith('--')) throw usage(`unknown option ${arg}`)
    else words.push(arg)
  }
  const [command, ...args] = words
  if (!command) throw usage('give a command')
  const portText = flags.get('--port') ?? String(DEFAULT_PORT)
  const port = Number(portText)
  if (!/^\d+$/.test(portText) || port < 1 || port > 65535) throw usage(`${portText} is not a port`)
  const allowed = command === 'serve' ? ['--port', '--host', '--state'] : DATED.includes(command) ? ['--port', '--on'] : ['--port']
  for (const flag of flags.keys()) if (!allowed.includes(flag)) throw usage(`${command} does not take ${flag}`)
  if (yes && command !== 'reset') throw usage(`${command} does not take --yes`)
  const arity = (min: number, max = min) => {
    if (args.length < min || args.length > max) throw usage(`${command} takes ${min === max ? min : `${min} to ${max}`} argument${max === 1 ? '' : 's'} here, not ${args.length}`)
  }
  const on = flags.get('--on')
  const dated = (body: Record<string, unknown>): CliAction => ({ kind: 'send', port, body: on === undefined ? body : { ...body, on } })

  switch (command) {
    case 'serve':
      arity(0)
      return { kind: 'serve', port, host: flags.get('--host') ?? '127.0.0.1', statePath: flags.get('--state') ?? DEFAULT_STATE_FILE }
    case 'status':
      arity(0)
      return { kind: 'status', port }
    case 'reset':
      arity(0)
      if (!yes) throw usage('reset deletes every step; add --yes to confirm')
      return { kind: 'send', port, body: { cmd: 'reset' } }
    case 'quiet':
    case 'normal':
      arity(1)
      return dated({ cmd: command, ticker: args[0] })
    case 'jump':
      arity(2)
      return dated({ cmd: command, ticker: args[0], ratio: args[1] })
    case 'report':
      arity(1, 2)
      return dated(args[1] === undefined ? { cmd: command, ticker: args[0] } : { cmd: command, ticker: args[0], ratio: args[1] })
    case 'drift':
      arity(2)
      return dated({ cmd: command, ticker: args[0], factor: args[1] })
    case 'list':
      arity(3)
      return { kind: 'send', port, body: { cmd: command, ticker: args[0], on: args[1], ratio: args[2] } }
    case 'unlist':
      arity(2)
      return { kind: 'send', port, body: { cmd: command, ticker: args[0], on: args[1] } }
    default:
      throw usage(`unknown command ${command}`)
  }
}

async function ask(port: number, path: string, body?: Record<string, unknown>): Promise<{ ok: boolean; text: string }> {
  let res: Response
  try {
    res = await fetch(`http://127.0.0.1:${port}${path}`, body ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {})
  } catch {
    return { ok: false, text: `cannot reach the fake market on port ${port}; is "serve" running?` }
  }
  const answer: any = await res.json().catch(() => null)
  if (res.ok && typeof answer?.text === 'string') return { ok: true, text: answer.text }
  return { ok: false, text: String(answer?.error ?? `the fake market answered ${res.status}`) }
}

async function main(argv: string[]): Promise<number> {
  const action = parseCliArgs(argv)
  if (action.kind === 'serve') {
    const store = fileStore(action.statePath)
    const existed = existsSync(action.statePath)
    store.load()
    const handler = makeMarketHandler({ now: () => new Date(), upstream: fetch, store })
    const server = Bun.serve({ port: action.port, hostname: action.host, fetch: handler.handle })
    console.log(`staging market listening on ${server.url}`)
    console.log(stateFileLine(action.statePath, existed))
    console.log(`set on the staging server: MARKET_FAKE_URL=http://host.docker.internal:${action.port}`)
    return 0
  }
  const answer = action.kind === 'status' ? await ask(action.port, '/control/status') : await ask(action.port, '/control', action.body)
  if (answer.ok) console.log(answer.text)
  else console.error(answer.text)
  return answer.ok ? 0 : 1
}

if (import.meta.main) {
  try {
    const code = await main(process.argv.slice(2))
    if (code !== 0) process.exit(code)
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error))
    process.exit(1)
  }
}
