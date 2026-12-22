import { expect, test } from '@playwright/test'
import { JobEventServer } from '../support/job-event-server.js'
import type { ApiReply } from '../support/api-stubs.js'

// The job event server stub is as strict as the backend (UnmatchedScanJobEventHandler, the queue service,
// the dispatcher and the replay buffer): a test that depends on a looser answer would pass here and fail
// against the real server. No browser: the stub is asked directly, as the page's requests reach it.

const BROWSER = '11111111-1111-4111-8111-111111111111'
const TAB = '22222222-2222-4222-8222-222222222222'
const OTHER_TAB = '33333333-3333-4333-8333-333333333333'
const STRANGER = { browserId: '44444444-4444-4444-8444-444444444444', sessionId: TAB }
const SCAN_A = '0a0a0a0a-0a0a-4a0a-8a0a-0a0a0a0a0a0a'
const SCAN_B = '0b0b0b0b-0b0b-4b0b-8b0b-0b0b0b0b0b0b'
const INCOMING = 1
const ARCHIVE = 2

type Sender = { browserId?: string; sessionId?: string; resend?: boolean }

async function setUp() {
  const server = new JobEventServer(() => undefined)
  server.paths.set(INCOMING, '/incoming')
  server.paths.set(ARCHIVE, '/archive')
  const send = async (
    command: string,
    payload: Record<string, unknown>,
    sender: Sender = {},
  ): Promise<ApiReply & { body: Record<string, unknown> }> =>
    (await server.command({
      method: 'POST',
      url: '/api/v1/job-events/commands',
      headers: {},
      body: {
        browserId: sender.browserId ?? BROWSER,
        sessionId: sender.sessionId ?? TAB,
        jobType: 'UnmatchedScan',
        command,
        payload,
        resend: sender.resend ?? false,
      },
    })) as ApiReply & { body: Record<string, unknown> }
  const replay = (ranges: unknown) =>
    server.query({
      method: 'POST',
      url: '/api/v1/job-events/queries',
      headers: {},
      body: { jobType: 'UnmatchedScan', query: 'replay', payload: { ranges } },
    }) as ApiReply & { body: Record<string, unknown> }
  // A scan of the page's own, started by its tab
  const ownScan = async (name: string, id = SCAN_A, folder = INCOMING) => {
    const scan = await server.addScan(folder, name)
    const started = await send('start', { rootFolderId: folder, jobExternalId: id })
    expect(started.statusCode ?? 200).toBe(200)
    return scan
  }
  return { server, send, replay, ownScan }
}

const status = (reply: ApiReply) => reply.statusCode ?? 200

test.describe('the envelope of a command', () => {
  test('refuses a browser id or a tab id that is empty or not a UUID, naming the field', async () => {
    const { send } = await setUp()
    for (const [field, bad] of [
      ['browserId', ''],
      ['browserId', 'browser-own'],
      ['sessionId', ''],
      ['sessionId', 'tab-own'],
    ] as const) {
      const reply = await send('cancel', { jobExternalId: SCAN_A }, { [field]: bad })
      expect(status(reply), `${field} ${bad}`).toBe(400)
      expect(reply.body.code).toBe('invalid_payload')
      expect(reply.body.fieldErrors).toEqual([{ field, message: 'Must be a UUID.' }])
    }
  })

  test('refuses an empty job id', async () => {
    const { send } = await setUp()

    const reply = await send('cancel', { jobExternalId: '' })

    expect(status(reply)).toBe(400)
    expect(reply.body).toMatchObject({
      code: 'invalid_payload',
      fieldErrors: [{ field: 'jobExternalId' }],
    })
  })

  test('refuses a fail reason the page may not send, and takes the one it may', async () => {
    const { send, ownScan } = await setUp()
    await ownScan('own')

    const refused = await send('fail', { jobExternalId: SCAN_A, reason: 'scan-failed' })
    const missing = await send('fail', { jobExternalId: SCAN_A })
    const accepted = await send('fail', { jobExternalId: SCAN_A, reason: 'start-unanswered' })

    for (const reply of [refused, missing]) {
      expect(status(reply)).toBe(400)
      expect(reply.body).toMatchObject({
        code: 'invalid_payload',
        fieldErrors: [{ field: 'reason' }],
      })
    }
    expect(status(accepted)).toBe(200)
    expect(accepted.body.status).toBe('Failed')
  })
})

test.describe('acknowledge', () => {
  test('answers recorded the first time, alreadyRecorded after, from whichever tab', async () => {
    const { send, server } = await setUp()
    await server.addScan(INCOMING, 'held', {
      startedElsewhere: true,
      queuedBehind: { rootFolderPath: '/archive', startedAt: '2026-01-01T00:00:00Z' },
    })
    const id = 'started-elsewhere-held'

    const first = await send('acknowledge', { jobExternalId: id })
    const again = await send('acknowledge', { jobExternalId: id }, { sessionId: OTHER_TAB })

    expect(first.body.acknowledgement).toBe('recorded')
    expect(again.body.acknowledgement).toBe('alreadyRecorded')
    expect(again.body.acknowledgedBy).toMatchObject({ sessionId: TAB })
  })

  test('answers notWaiting for a scan that is over, and not found for an id it never saw', async () => {
    const { send, server } = await setUp()
    const scan = await server.addScan(INCOMING, 'ended', { startedElsewhere: true })
    scan.cancel()
    await expect.poll(() => server.eventCount).toBe(2)

    const over = await send('acknowledge', { jobExternalId: 'started-elsewhere-ended' })
    const unknown = await send('acknowledge', { jobExternalId: SCAN_B })

    expect(status(over)).toBe(200)
    expect(over.body.acknowledgement).toBe('notWaiting')
    expect(status(unknown)).toBe(404)
    expect(unknown.body.code).toBe('job_not_found')
  })
})

test.describe('cancel and fail of an id the server does not know', () => {
  test('are answered 200 with their status, recorded: a start of that id is then refused as ended', async () => {
    const { send } = await setUp()

    const canceled = await send('cancel', { jobExternalId: SCAN_A })
    const failed = await send('fail', { jobExternalId: SCAN_B, reason: 'start-unanswered' })
    const startA = await send('start', { rootFolderId: INCOMING, jobExternalId: SCAN_A })
    const startB = await send('start', {
      rootFolderId: INCOMING,
      jobExternalId: SCAN_B,
    })

    expect(status(canceled)).toBe(200)
    expect(canceled.body).toMatchObject({ jobExternalId: SCAN_A, status: 'Canceled' })
    expect(status(failed)).toBe(200)
    expect(failed.body).toMatchObject({ jobExternalId: SCAN_B, status: 'Failed' })
    expect(status(startA)).toBe(409)
    expect(startA.body).toMatchObject({
      code: 'job_ended',
      details: { jobExternalId: SCAN_A, scanJobExternalId: SCAN_A, status: 'Canceled' },
    })
    expect(startB.body).toMatchObject({
      code: 'job_ended',
      details: { status: 'Failed', errorReason: 'start-unanswered' },
    })
  })
})

test.describe('fail', () => {
  test('is refused to a browser that neither started the scan nor joined it, and changes nothing', async () => {
    const { send, ownScan } = await setUp()
    await ownScan('own')

    const refused = await send(
      'fail',
      { jobExternalId: SCAN_A, reason: 'start-unanswered' },
      STRANGER,
    )
    const status2 = await send('cancel', { jobExternalId: SCAN_B })

    expect(status(refused)).toBe(403)
    expect(refused.body.code).toBe('not_a_participant')
    expect(status2.body.status).toBe('Canceled')
    const stillActive = await send(
      'start',
      { rootFolderId: INCOMING, jobExternalId: SCAN_A },
      { resend: true },
    )
    expect(stillActive.body.outcome).toBe('started')
  })

  test('is accepted from the tab that started the scan and from one that joined it', async () => {
    const { send, server } = await setUp()
    await server.addScan(INCOMING, 'theirs', { startedElsewhere: true })
    await send('start', { rootFolderId: INCOMING, jobExternalId: SCAN_A })

    const joiner = await send(
      'fail',
      { jobExternalId: 'started-elsewhere-theirs', reason: 'start-unanswered' },
      { sessionId: TAB },
    )

    expect(status(joiner)).toBe(200)
    expect(joiner.body.status).toBe('Failed')
  })
})

test.describe('start, by what the server knows of the id and whether it is a resend', () => {
  test('an unknown id starts the scan, whether it is a first send or a resend', async () => {
    const { send, ownScan, server } = await setUp()
    await ownScan('own')
    expect(server.eventCount).toBe(1)

    const again = await send(
      'start',
      { rootFolderId: INCOMING, jobExternalId: SCAN_A },
      { resend: true },
    )
    const afterLostFirst = await setUp()
    await afterLostFirst.server.addScan(INCOMING, 'lost')
    const resent = await afterLostFirst.send(
      'start',
      { rootFolderId: INCOMING, jobExternalId: SCAN_B },
      { resend: true },
    )

    expect(again.body).toMatchObject({ jobExternalId: SCAN_A, outcome: 'started' })
    expect(server.eventCount).toBe(1)
    expect(resent.body).toMatchObject({ jobExternalId: SCAN_B, outcome: 'started' })
  })

  test('the id of an active scan is answered with its state, first send or resend, and starts nothing', async () => {
    const { send, ownScan, server } = await setUp()
    await ownScan('own')

    const first = await send('start', { rootFolderId: INCOMING, jobExternalId: SCAN_A })
    const resent = await send(
      'start',
      { rootFolderId: INCOMING, jobExternalId: SCAN_A },
      { resend: true },
    )

    expect(first.body.outcome).toBe('started')
    expect(resent.body.outcome).toBe('started')
    expect(server.eventCount).toBe(1)
  })

  test('the id a start joined another scan with answers that scan, first send or resend', async () => {
    const { send, server } = await setUp()
    await server.addScan(INCOMING, 'theirs', { startedElsewhere: true })
    const joined = await send('start', { rootFolderId: INCOMING, jobExternalId: SCAN_A })

    const resent = await send(
      'start',
      { rootFolderId: INCOMING, jobExternalId: SCAN_A },
      { resend: true },
    )

    expect(joined.body).toMatchObject({
      jobExternalId: 'started-elsewhere-theirs',
      outcome: 'joined',
    })
    expect(resent.body).toMatchObject({
      jobExternalId: 'started-elsewhere-theirs',
      outcome: 'joined',
    })
  })

  test('the id of a scan that ended and is still held: a first send is an id conflict, a resend is job_ended', async () => {
    const { send, ownScan } = await setUp()
    const scan = await ownScan('own')
    scan.finish([])
    await new Promise((resolve) => setTimeout(resolve, 50))

    const first = await send('start', { rootFolderId: INCOMING, jobExternalId: SCAN_A })
    const resent = await send(
      'start',
      { rootFolderId: INCOMING, jobExternalId: SCAN_A },
      { resend: true },
    )

    expect(status(first)).toBe(409)
    expect(first.body.code).toBe('job_id_conflict')
    expect(status(resent)).toBe(409)
    expect(resent.body).toMatchObject({
      code: 'job_ended',
      details: { jobExternalId: SCAN_A, scanJobExternalId: SCAN_A, status: 'Completed' },
    })
  })

  test('the id of a joining start whose scan ended names that scan in job_ended', async () => {
    const { send, server } = await setUp()
    const theirs = await server.addScan(INCOMING, 'theirs', { startedElsewhere: true })
    await send('start', { rootFolderId: INCOMING, jobExternalId: SCAN_A })
    theirs.cancel()
    await new Promise((resolve) => setTimeout(resolve, 50))

    const resent = await send(
      'start',
      { rootFolderId: INCOMING, jobExternalId: SCAN_A },
      { resend: true },
    )

    expect(resent.body).toMatchObject({
      code: 'job_ended',
      details: {
        jobExternalId: SCAN_A,
        scanJobExternalId: 'started-elsewhere-theirs',
        status: 'Canceled',
      },
    })
  })

  test('the id of a scan the server dropped is job_ended on a first send too', async () => {
    const { send, ownScan } = await setUp()
    const scan = await ownScan('own')
    scan.finish([])
    scan.replace(SCAN_B)
    await new Promise((resolve) => setTimeout(resolve, 50))

    const first = await send('start', { rootFolderId: INCOMING, jobExternalId: SCAN_A })

    expect(first.body).toMatchObject({
      code: 'job_ended',
      details: { status: 'Replaced', replacedBy: SCAN_B },
    })
  })

  test('the id of a scan of another folder is an id conflict', async () => {
    const { send, ownScan } = await setUp()
    await ownScan('own')

    const reply = await send(
      'start',
      { rootFolderId: ARCHIVE, jobExternalId: SCAN_A },
      { resend: true },
    )

    expect(status(reply)).toBe(409)
    expect(reply.body.code).toBe('job_id_conflict')
  })
})

test.describe('replay', () => {
  async function withEvents(count: number) {
    const t = await setUp()
    const scan = await t.server.addScan(INCOMING, 'held', { startedElsewhere: true })
    for (let at = 1; at < count; at++)
      await t.send('acknowledge', { jobExternalId: 'started-elsewhere-held' })
    void scan
    return t
  }
  const idOf = (server: JobEventServer, count: number) => `${server.bootTimestamp}-${count}`

  test('refuses another boot, malformed ranges and ids that do not exist yet, as invalid_ranges', async () => {
    const t = await setUp()
    await t.server.addScan(INCOMING, 'a', { startedElsewhere: true })
    await t.server.addScan(INCOMING, 'b', { startedElsewhere: true })
    const id = (count: number) => idOf(t.server, count)

    const boot = await t.replay([{ after: `1-0` }])
    const none = await t.replay([])
    const malformed = await t.replay([{ after: 'nonsense' }])
    const backwards = await t.replay([{ after: id(1), until: id(0) }])
    const beyond = await t.replay([{ after: id(9) }])

    expect(status(boot)).toBe(410)
    expect(boot.body.code).toBe('boot_mismatch')
    for (const reply of [none, malformed, backwards, beyond]) {
      expect(status(reply)).toBe(400)
      expect(reply.body.code).toBe('invalid_ranges')
    }
  })

  test('refuses more events than the limit, counted from the ids, and more ranges than the server takes', async () => {
    const t = await setUp()
    t.server.eventReplayLimit = 3
    for (let at = 0; at < 6; at++)
      await t.server.addScan(INCOMING, `s${at}`, { startedElsewhere: true })
    const id = (count: number) => idOf(t.server, count)

    const tooMany = await t.replay([{ after: id(0) }])
    const withinLimit = await t.replay([{ after: id(3) }])
    const manyRanges = await t.replay(
      // Each asks for no event: only their number is too many
      Array.from({ length: 21 }, () => ({ after: id(0), until: id(1) })),
    )

    expect(status(tooMany)).toBe(422)
    expect(tooMany.body.code).toBe('replay_limit_exceeded')
    expect(status(withinLimit)).toBe(200)
    expect(withinLimit.body.events).toHaveLength(2)
    expect(status(manyRanges)).toBe(422)
  })

  test('answers the code the test makes it refuse with, with that code status', async () => {
    const t = await withEvents(2)
    t.server.replayRefusedWith = 'events_unavailable'

    const reply = await t.replay([{ after: idOf(t.server, 0) }])

    expect(status(reply)).toBe(410)
  })
})

test.describe('a list that names an older latest event', () => {
  const list = (server: JobEventServer) =>
    server.query({
      method: 'POST',
      url: '/api/v1/job-events/queries',
      headers: {},
      body: { jobType: 'UnmatchedScan', query: 'list', payload: {} },
    }) as ApiReply & { body: { latestEventId: string | null; jobs: unknown[] } }

  test('names the event it was frozen at while the scans it lists are the current ones', async () => {
    const { server, ownScan } = await setUp()
    await ownScan('first')
    const frozenAt = (await list(server)).body.latestEventId
    server.freezeListedLatestEventId()

    await ownScan('second', SCAN_B, ARCHIVE)
    const frozen = (await list(server)).body

    expect(frozen.latestEventId).toBe(frozenAt)
    expect(frozen.jobs).toHaveLength(2)
  })

  test('names the latest event again once it is let go', async () => {
    const { server, ownScan } = await setUp()
    await ownScan('first')
    server.freezeListedLatestEventId()
    await ownScan('second', SCAN_B, ARCHIVE)

    server.unfreezeListedLatestEventId()

    expect((await list(server)).body.latestEventId).toBe(server.latestEventIdNow)
  })
})
