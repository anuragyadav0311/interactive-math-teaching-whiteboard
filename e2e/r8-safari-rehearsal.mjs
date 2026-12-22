/** Run on demand for actual owner Safari / physical trackpad acceptance.
 * Only synthetic users and an isolated, temporary loopback database are used.
 */
import { randomBytes } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { Stack, apiRequest, REPO_ROOT } from './lib/stack.mjs'
const git = (...args) => execFileSync('git', ['-C', REPO_ROOT, ...args], { encoding: 'utf8' }).trim()
if (git('status', '--porcelain')) throw new Error('Use the clean audited checkout.')
const sha = git('rev-parse', 'HEAD')
if (process.argv[2] !== sha) throw new Error('Pass the complete audited commit SHA.')
const stack = new Stack()
let finish
const stopSignal = new Promise(resolve => { finish = resolve })
for (const sig of ['SIGINT','SIGTERM']) process.once(sig, () => finish(sig))
const limit = setTimeout(() => finish('45 minute timeout'), 45 * 60 * 1000)
try {
  await stack.start({ frontendMode: 'fastapi' })
  const create = (path, token, body = {}) => apiRequest(stack.apiUrl, 'POST', path, { token, body })
  const pwd = 'Safari!' + randomBytes(16).toString('hex')
  const register = name => create('/auth/register', undefined, { name, email: name+'@example.com', password: pwd })
  // Do not reuse the owner's notes, sign-in, or existing preview database.
  const host = await register('safari-host'); await register('safari-writer')
  const room = await create('/rooms', host.access_token, {name:'Disposable Safari rehearsal',subject:'Maths'})
  const invitation = await create('/rooms/'+room.id+'/invitations',host.access_token)
  console.log('Candidate:',sha,'\nNormal window (host):',stack.webUrl+'/classroom/'+room.room_code,
    '\nPrivate Safari window (writer; open before signing in):',stack.webUrl+'/join/'+invitation.token,
    '\nAccounts: safari-host@example.com, safari-writer@example.com\nDisposable password for this run only:',pwd,
    '\nFollow docs/audits/closure/m8-r8-safari.md. Press Ctrl-C when finished. This rehearsal ends automatically after 45 minutes.')
  await stopSignal
} finally {
  clearTimeout(limit)
  await stack.stop()
}
