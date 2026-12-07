import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { expect, test } from './support/test.js'

const exec = promisify(execFile)
const image =
  'lscr.io/linuxserver/deluge@sha256:52314116ba684ae5cdcbd380758be2a5f7cc866b4235f44ba7af8ff7c35c42b7'
const hash = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex')

async function docker(...args: string[]) {
  return exec('docker', args, { timeout: 120_000 })
}

// A private, trackerless torrent whose only source is the isolated test host.
function torrent(payload: Buffer) {
  const pieces: Buffer[] = []
  for (let offset = 0; offset < payload.length; offset += 16384)
    pieces.push(
      createHash('sha1')
        .update(payload.subarray(offset, offset + 16384))
        .digest(),
    )
  const text = (value: string | Buffer) => {
    const bytes = Buffer.from(value)
    return Buffer.concat([Buffer.from(`${bytes.length}:`), bytes])
  }
  return Buffer.concat([
    Buffer.from(`d4:infod6:lengthi${payload.length}e4:name`),
    text('Deluge E2E.wav'),
    Buffer.from('12:piece lengthi16384e6:pieces'),
    text(Buffer.concat(pieces)),
    Buffer.from('7:privatei1ee8:url-list'),
    text('http://127.0.0.1:4545/api/v1/test/downloads/media'),
    Buffer.from('e'),
  ])
}

function audio() {
  const bytes = Buffer.alloc(262144)
  bytes.write('RIFF', 0)
  bytes.writeUInt32LE(bytes.length - 8, 4)
  bytes.write('WAVEfmt ', 8)
  bytes.writeUInt32LE(16, 16)
  bytes.writeUInt16LE(1, 20)
  bytes.writeUInt16LE(1, 22)
  bytes.writeUInt32LE(8000, 24)
  bytes.writeUInt32LE(16000, 28)
  bytes.writeUInt16LE(2, 32)
  bytes.writeUInt16LE(16, 34)
  bytes.write('data', 36)
  bytes.writeUInt32LE(bytes.length - 44, 40)
  return bytes
}

type DelugeRpc = <T>(method: string, params?: unknown[]) => Promise<T>

// Deluge's JSON-RPC API, called from inside its container.
function delugeRpc(name: string): DelugeRpc {
  return async <T>(method: string, params: unknown[] = []): Promise<T> => {
    const { stdout } = await docker(
      'exec',
      name,
      'curl',
      '--fail',
      '--silent',
      '--show-error',
      '--max-time',
      '5',
      '--cookie',
      '/tmp/e2e-cookies',
      '--cookie-jar',
      '/tmp/e2e-cookies',
      '--header',
      'Content-Type: application/json',
      '--data',
      JSON.stringify({ method, params, id: 1 }),
      'http://127.0.0.1:8112/json',
    )
    const response = JSON.parse(stdout) as { result: T; error: unknown }
    if (response.error) throw new Error(`${method}: ${JSON.stringify(response.error)}`)
    return response.result
  }
}

// Signs in to the web UI and connects it to its local daemon.
async function connectDeluge(rpc: DelugeRpc) {
  await expect
    .poll(
      async () => {
        try {
          return await rpc<boolean>('auth.login', ['deluge'])
        } catch {
          return false
        }
      },
      { timeout: 45_000 },
    )
    .toBe(true)
  const hosts = await rpc<[string, string, number, string][]>('web.get_hosts')
  if (!hosts[0]) throw new Error('Deluge has no configured local daemon.')
  await expect
    .poll(
      async () => {
        try {
          await rpc('web.connect', [hosts[0]![0]])
          return await rpc<boolean>('web.connected')
        } catch {
          return false
        }
      },
      { timeout: 45_000 },
    )
    .toBe(true)
}

// A torrent's label, read the way the post-import label assertion reads it.
async function torrentLabel(rpc: DelugeRpc, id: string) {
  const snapshot = await rpc<{ torrents: Record<string, { label: string }> }>('web.update_ui', [
    ['label'],
    { id: [id] },
  ])
  return snapshot.torrents[id]?.label
}

test('reads a torrent label right after Listenarr changes it', async () => {
  // MarkItemAsImportedAsync relabels a torrent that the download monitor has just listed through
  // web.update_ui. Deluge's web UI answers web.update_ui from a status cache kept 1.5 s
  // (deluge/ui/sessionproxy.py), so the label must be read in a way that sees the change at once.
  test.setTimeout(120_000)
  const name = `${process.env.LISTENARR_E2E_CONTAINER ?? 'listenarr-e2e'}-deluge-label`
  try {
    await docker('image', 'inspect', image)
  } catch {
    await docker('pull', image)
  }
  await docker('run', '--detach', '--name', name, image)
  try {
    const rpc = delugeRpc(name)
    await connectDeluge(rpc)
    await rpc('core.enable_plugin', ['Label'])
    await rpc('label.add', ['listenarr'])
    await rpc('label.add', ['listenarr-imported'])
    const id = await rpc<string>('core.add_torrent_file', [
      'label.torrent',
      torrent(audio()).toString('base64'),
      { add_paused: true },
    ])
    await rpc('label.set_torrent', [id, 'listenarr'])
    // The download monitor's listing: the label is now in the web UI's cache.
    expect(await torrentLabel(rpc, id)).toBe('listenarr')

    // What MarkItemAsImportedAsync sends once the import is done.
    await rpc('label.set_torrent', [id, 'listenarr-imported'])

    expect(await torrentLabel(rpc, id)).toBe('listenarr-imported')
  } finally {
    await docker('rm', '--force', '--volumes', name)
  }
})

for (const mapped of [false, true]) {
  test(`Deluge imports a real torrent and retains its source${mapped ? ' after paused submission with remote path mapping and a post-import label' : ''}`, async ({
    listenarr,
    page,
  }) => {
    test.setTimeout(180_000)
    const app = process.env.LISTENARR_E2E_CONTAINER
    const filesystem = process.env.LISTENARR_E2E_FILESYSTEM_DIR
    if (!app || !filesystem) throw new Error('The Deluge scenario needs the Docker E2E stack.')
    const name = `${app}-deluge`
    const localDownloads = '/e2e/deluge-downloads'
    const remoteDownloads = mapped ? '/downloads' : localDownloads
    const clientId = 'e2e-deluge'
    const payload = audio()
    await mkdir(join(filesystem, 'deluge-downloads'), { recursive: true })
    await writeFile(join(filesystem, 'deluge-source.wav'), payload)
    await writeFile(join(filesystem, 'deluge-fixture.torrent'), torrent(payload))
    try {
      await docker('image', 'inspect', image)
    } catch {
      await docker('pull', image)
    }
    await docker(
      'run',
      '--detach',
      '--name',
      name,
      '--network',
      `container:${app}`,
      '--env',
      `PUID=${process.getuid?.() ?? 0}`,
      '--env',
      `PGID=${process.getgid?.() ?? 0}`,
      '--volume',
      `${join(filesystem, 'deluge-downloads')}:${remoteDownloads}`,
      image,
    )
    let lastSnapshot: unknown
    try {
      const rpc = delugeRpc(name)
      await connectDeluge(rpc)
      await rpc('core.set_config', [
        { dht: false, lsd: false, upnp: false, natpmp: false, utpex: false },
      ])
      await rpc('core.enable_plugin', ['Label'])
      expect(await rpc<string[]>('label.get_labels')).not.toContain('listenarr')
      const client = {
        id: clientId,
        name: 'E2E Deluge',
        type: 'deluge',
        host: '127.0.0.1',
        port: 8112,
        password: 'deluge',
        isEnabled: true,
        downloadPath: remoteDownloads,
        removeCompletedDownloads: 'none',
        settings: {
          category: 'listenarr',
          ...(mapped ? { addPaused: true, postImportCategory: 'listenarr-imported' } : {}),
        },
      }
      const connection = await listenarr.send('POST', '/api/v1/download-clients/test', client)
      expect(await connection.json()).toMatchObject({ success: true })
      await listenarr.send('POST', '/api/v1/download-clients', client)
      if (mapped)
        await listenarr.send('POST', '/api/v1/remotepathmappings', {
          downloadClientId: clientId,
          remotePath: remoteDownloads,
          localPath: localDownloads,
        })
      const profileResponse = await listenarr.send('POST', '/api/v1/qualityprofile', {
        name: 'E2E WAV',
        preferredFormats: ['wav'],
        qualities: [],
        isDefault: false,
      })
      const profile = (await profileResponse.json()) as { id: number }
      const root = await listenarr.rootFolder('E2E Library')
      const bookResponse = await listenarr.send('POST', '/api/v1/library/add', {
        metadata: { title: 'Deluge E2E', authors: ['E2E Author'], language: 'English' },
        qualityProfileId: profile.id,
        monitored: false,
        autoSearch: false,
        destinationPath: `${root.path}/Deluge E2E`,
      })
      const { audiobook } = (await bookResponse.json()) as { audiobook: { id: number } }
      const referenceResponse = await listenarr.send(
        'POST',
        '/api/v1/test/downloads/media-reference',
      )
      const { downloadReference } = (await referenceResponse.json()) as {
        downloadReference: string
      }
      const sent = await listenarr.send('POST', '/api/v1/download/send', {
        audiobookId: audiobook.id,
        downloadClientId: clientId,
        downloadReference,
      })
      const { downloadId } = (await sent.json()) as { downloadId: string }
      if (mapped) {
        const pausedSnapshot = () =>
          rpc<{
            torrents: Record<string, { state: string; label: string; total_done: number }>
          }>('web.update_ui', [['state', 'label', 'total_done'], {}])
        await expect
          .poll(async () => {
            const snapshot = await pausedSnapshot()
            lastSnapshot = snapshot
            return Object.values(snapshot.torrents)
          })
          .toEqual([{ state: 'Paused', label: 'listenarr', total_done: 0 }])

        // Exercise the real monitor/import processors while paused: no imported file or
        // post-import label may appear before the torrent has actually downloaded.
        for (let cycle = 0; cycle < 2; cycle++) {
          await listenarr.send('POST', '/api/v1/test/downloads/process')
          const download = await listenarr.get<{ status: string }>(
            `/api/v1/downloads/${downloadId}`,
          )
          expect(download.status).not.toBe('Moved')
          const book = await listenarr.get<{ files: unknown[] }>(`/api/v1/library/${audiobook.id}`)
          expect(book.files).toHaveLength(0)
          expect(Object.values((await pausedSnapshot()).torrents)).toEqual([
            { state: 'Paused', label: 'listenarr', total_done: 0 },
          ])
          expect(await rpc<string[]>('label.get_labels')).not.toContain('listenarr-imported')
        }
        const ids = Object.keys((await pausedSnapshot()).torrents)
        expect(ids).toHaveLength(1)
        await rpc('core.resume_torrent', [ids])
      }
      await expect
        .poll(
          async () => {
            const snapshot = await rpc<{ torrents: Record<string, { state: string }> }>(
              'web.update_ui',
              [['state', 'message', 'progress', 'save_path'], {}],
            )
            lastSnapshot = snapshot
            return Object.values(snapshot.torrents).map(({ state }) => state)
          },
          { timeout: 60_000 },
        )
        .toEqual(['Seeding'])
      await expect
        .poll(
          async () => {
            await listenarr.send('POST', '/api/v1/test/downloads/process')
            return (await listenarr.get<{ status: string }>(`/api/v1/downloads/${downloadId}`))
              .status
          },
          { timeout: 30_000 },
        )
        .toBe('Moved')
      const book = await listenarr.get<{ files: { path: string; size: number }[] }>(
        `/api/v1/library/${audiobook.id}`,
      )
      expect(book.files).toHaveLength(1)
      expect(book.files[0]!.size).toBe(payload.length)
      const { stdout } = await docker('exec', app, 'sha256sum', book.files[0]!.path)
      expect(stdout.split(/\s/)[0]).toBe(hash(payload))
      expect(hash(await readFile(join(filesystem, 'deluge-downloads', 'Deluge E2E.wav')))).toBe(
        hash(payload),
      )
      expect(await rpc<string[]>('label.get_labels')).toContain('listenarr')
      if (mapped) expect(await rpc<string[]>('label.get_labels')).toContain('listenarr-imported')
      const snapshot = await rpc<{ torrents: Record<string, { label: string; state: string }> }>(
        'web.update_ui',
        [['label', 'state'], {}],
      )
      expect(Object.values(snapshot.torrents)).toHaveLength(1)
      expect(Object.values(snapshot.torrents)[0]).toMatchObject({
        label: mapped ? 'listenarr-imported' : 'listenarr',
        state: 'Seeding',
      })
      await page.goto(`/audiobooks/${audiobook.id}`)
      await expect(page.getByRole('heading', { name: 'Deluge E2E', exact: true })).toBeVisible()
    } catch (error) {
      await test.info().attach('deluge-status.json', {
        body: JSON.stringify(lastSnapshot ?? null, null, 2),
        contentType: 'application/json',
      })
      const logs = await docker('logs', name)
      await test
        .info()
        .attach('deluge.log', { body: logs.stdout + logs.stderr, contentType: 'text/plain' })
      throw error
    } finally {
      await docker('rm', '--force', '--volumes', name)
    }
  })
}
