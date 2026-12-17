import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import {
  formatAnnouncement,
  postAnnouncement,
  prepareAnnouncement,
  readDiscordToken,
} from '../scripts/release-discord.mjs'
import {
  releaseCommit,
  updateReadmeDownloads,
  verifyReleaseChecks,
} from '../scripts/release-prod.mjs'

test('only a successful release check on the draft commit permits publication', () => {
  const sha = 'a'.repeat(40)
  assert.equal(releaseCommit('main', sha), sha)
  assert.equal(releaseCommit(sha, null), sha)
  assert.throws(() => releaseCommit('main', null))
  assert.throws(() => releaseCommit(sha, 'b'.repeat(40)))
  const gate = {
    name: 'Release candidate integrity',
    app: { slug: 'github-actions' },
    head_sha: sha,
    conclusion: 'success',
  }
  verifyReleaseChecks(sha, [gate])
  assert.throws(() => verifyReleaseChecks('main', [gate]))
  assert.throws(() => verifyReleaseChecks(sha, []))
  for (const change of [
    { conclusion: 'failure' },
    { conclusion: null },
    { app: null },
    { head_sha: 'b'.repeat(40) },
    { name: 'Candidate integrity' },
  ]) {
    assert.throws(() => verifyReleaseChecks(sha, [{ ...gate, ...change }]))
  }
})

const readme = readFileSync(new URL('../README.md', import.meta.url), 'utf8')
const base =
  'https://github.com/AtomicBot-ai/Atomic-Chat/releases/download/v9.8.7/Atomic.Chat_9.8.7_'
const downloads = {
  macos: base + 'universal.dmg',
  windows: base + 'x64-setup.exe',
  linux: base + 'amd64.AppImage',
}

test('only the three desktop badge URLs change and a retry is a no-op', () => {
  const updated = updateReadmeDownloads(readme, downloads)
  let restored = updated
  for (const url of Object.values(downloads)) {
    const assetSuffix = url.split('_').at(-1)
    const oldURL = [...readme.matchAll(/href="([^"]+)"/g)]
      .map((match) => match[1])
      .find((href) => href.endsWith(assetSuffix))
    assert.ok(oldURL)
    assert.ok(updated.includes(`href="${url}"`))
    restored = restored.replace(`href="${url}"`, `href="${oldURL}"`)
  }
  assert.equal(restored, readme)
  assert.equal(updateReadmeDownloads(updated, downloads), updated)
})

test('missing and duplicate desktop badges fail before writing', () => {
  for (const invalid of [
    readme.replace('Download for Linux', 'Linux'),
    readme + readme,
  ]) {
    assert.throws(
      () => updateReadmeDownloads(invalid, downloads),
      /expected one Download/
    )
  }
})

const release = {
  tagName: 'v2.6.1',
  body: `## 🚀 New Features

- Added Qwen4 to the Hub for Strata
- Added Splash as a local inference engine in the Hub
- **Planning mode** — review a plan before running it

## 🔧 Improvements & Fixes
- A crash on startup is fixed

## ⚠️ Breaking Changes
- Upgrade the engine first

## 🙏 Contributors
- Thanks to @someone`,
}
const tagUrl = 'https://github.com/AtomicBot-ai/Atomic-Chat/releases/tag/v2.6.1'

test('Discord announcement follows the channel format and links to the public tag', () => {
  const post = formatAnnouncement(release)
  assert.equal(
    post,
    `## 🚀 Qwen4 and Splash, now in Atomic Chat

**Breaking changes**
- Upgrade the engine first

**Atomic Chat updates**
- Find **Qwen4** in the Hub for Strata
- Use **Splash** as a local inference engine in the Hub
- **Planning mode** — review a plan before running it

**Fixes**
- A crash on startup is fixed

⬇️ Update the app to **v2.6.1**, or grab it from [atomic.chat](<https://atomic.chat/>) if you're new here
⭐ Star us on [GitHub](<https://github.com/AtomicBot-ai/Atomic-Chat>) · [Full release notes](<${tagUrl}>)`
  )
})

test('long announcements keep whole bullets, fixes and links within 2000 characters', () => {
  const bullet = 'x'.repeat(540)
  const body =
    '## New Features\n' +
    ('- ' + bullet + '\n').repeat(8) +
    '## Fixes\n- Fast startup'
  const post = formatAnnouncement({ ...release, body })
  assert.ok(post.length <= 2000)
  assert.ok(post.includes(bullet))
  assert.ok(!post.replaceAll(bullet, '').includes('xxx'))
  assert.ok(post.includes('- Fast startup'))
  assert.ok(post.endsWith(`<${tagUrl}>)`))
})

test('empty notes and GitHub fallback notes do not invent features or ping authors', () => {
  const empty = formatAnnouncement({ tagName: release.tagName })
  assert.match(empty, /^## 🚀 Atomic Chat v2\.6\.1 is out/)
  assert.doesNotMatch(empty, /Fixes|updates|@everyone/)
  const body =
    "## What's Changed\r\n* Add [models](https://example.com) by @foo in https://github.com/org/repo/pull/42\r\n## New Contributors\r\n* @foo"
  const post = formatAnnouncement({ ...release, body })
  assert.match(post, /- Add models\n/)
  assert.doesNotMatch(post, /@foo|example\.com/)
})

test('Discord sends once to the configured channel with all mention parsing disabled', async () => {
  const calls = []
  const result = await postAnnouncement(
    release,
    'fixture',
    'Preview @everyone <@123> <@&456>',
    async (url, options) => {
      calls.push({ url, ...options })
      return Response.json(
        options.method === 'GET' ? [{ content: tagUrl + '1' }] : { id: '123' }
      )
    }
  )
  assert.deepEqual(
    calls.map((c) => c.method),
    ['GET', 'POST']
  )
  const post = calls[1]
  assert.equal(
    post.url,
    'https://discord.com/api/v10/channels/1508508674761691247/messages'
  )
  assert.equal(post.headers.Authorization, 'Bot fixture')
  assert.equal(post.redirect, 'error')
  const payload = JSON.parse(post.body)
  assert.equal(payload.content, 'Preview @everyone <@123> <@&456>')
  assert.deepEqual(payload.allowed_mentions, { parse: [] })
  assert.equal(payload.enforce_nonce, true)
  assert.equal(payload.nonce, 'atomic-v2.6.1')
  assert.ok(result.endsWith('/1486762360784949378/1508508674761691247/123'))
})

test('Discord retry skips an existing release link and refuses unpublished versions', async () => {
  let calls = 0
  const request = async () => {
    calls++
    return Response.json([{ content: formatAnnouncement(release) }])
  }
  assert.equal(
    await postAnnouncement(release, 'fixture', 'preview', request),
    'already announced'
  )
  for (const flag of ['isDraft', 'isPrerelease']) {
    await assert.rejects(
      postAnnouncement(
        { ...release, [flag]: true },
        'fixture',
        'preview',
        request
      ),
      /not published/
    )
  }
  assert.equal(calls, 1)
})

test('Discord fails closed on a history error and does not print sensitive details', async () => {
  let calls = 0
  await assert.rejects(
    postAnnouncement(release, 'fixture', 'preview', async () => {
      calls++
      return new Response('private response', { status: 403 })
    }),
    { message: 'Discord HTTP 403' }
  )
  assert.equal(calls, 1)
  await assert.rejects(
    postAnnouncement(release, 'fixture', 'preview', async () => {
      throw new Error('private request')
    }),
    { message: 'Discord request failed or timed out' }
  )
})

test('release credentials use an explicit environment override and reject an empty token', () => {
  assert.equal(
    readDiscordToken({ ATOMIC_DISCORD_BOT_TOKEN: ' fixture ' }),
    'fixture'
  )
  assert.throws(
    () => readDiscordToken({ ATOMIC_DISCORD_BOT_TOKEN: '' }),
    /ATOMIC_DISCORD_BOT_TOKEN/
  )
})

const editorEnv = {
  AIMLAPI_API_KEY: 'model-fixture',
  RELEASE_NOTES_MODEL: '',
  ATOMIC_DISCORD_BOT_TOKEN: 'discord-fixture',
}
const edited = {
  title: 'Plan and clone agent tasks',
  updates: [
    'Review the **plan** before running a task',
    'Clone a finished task and try another approach',
  ],
  fixes: ['Startup is more reliable'],
  breaking: ['Upgrade the engine first'],
}
const completion = (content) =>
  Response.json({
    choices: [{ message: { content, reasoning_content: 'private reasoning' } }],
  })

test('AI/ML sees the whole release, returns edited copy, and never handles Discord delivery', async () => {
  const body = release.body.replace(
    '## 🔧',
    '- More options\n'.repeat(7) + '- Clone a finished agent task\n## 🔧'
  )
  const calls = []
  const post = await prepareAnnouncement(
    { ...release, body },
    {
      env: editorEnv,
      request: async (url, options) => {
        calls.push({ url, ...options })
        return completion(JSON.stringify(edited))
      },
    }
  )
  assert.equal(calls.length, 1)
  const [call] = calls
  assert.equal(call.url, 'https://api.aimlapi.com/v1/chat/completions')
  assert.equal(call.headers.Authorization, 'Bearer model-fixture')
  assert.equal(call.redirect, 'error')
  const { model, messages } = JSON.parse(call.body)
  assert.equal(model, 'z-ai/glm-5.3-flash')
  assert.equal(
    JSON.parse(messages[1].content).updates.at(-1),
    'Clone a finished agent task'
  )
  assert.doesNotMatch(call.body, /discord-fixture|model-fixture|@someone/)
  assert.ok(post.startsWith('## 🚀 ' + edited.title))
  assert.ok(post.includes('**plan**'))
  assert.ok(post.includes(edited.updates[1]))
  assert.ok(post.endsWith(`<${tagUrl}>)`))
  assert.doesNotMatch(post, /private reasoning|More options/)
})

test('model override works and malformed, unsafe or unavailable responses use the template', async () => {
  for (const response of [
    () => completion('not JSON'),
    () => completion(JSON.stringify({ ...edited, title: '@everyone' })),
    () =>
      completion(
        JSON.stringify({ ...edited, fixes: ['[link](https://example.com)'] })
      ),
    () => completion(JSON.stringify({ ...edited, breaking: [] })),
    () => new Response('private response', { status: 429 }),
    () => {
      throw new Error('model-fixture')
    },
  ]) {
    const warnings = []
    let model
    const post = await prepareAnnouncement(release, {
      env: { ...editorEnv, RELEASE_NOTES_MODEL: 'test-model' },
      warn: (line) => warnings.push(line),
      request: async (_, options) => {
        model = JSON.parse(options.body).model
        return response()
      },
    })
    assert.equal(model, 'test-model')
    assert.equal(post, formatAnnouncement(release))
    assert.equal(warnings.length, 1)
    assert.doesNotMatch(warnings[0], /private response|model-fixture/)
  }
})

test('empty notes or missing credentials skip inference', async () => {
  let calls = 0
  for (const input of [{ tagName: release.tagName }, release]) {
    const post = await prepareAnnouncement(input, {
      env: input.body ? { AIMLAPI_API_KEY: '' } : editorEnv,
      request: async () => {
        calls++
      },
      warn: () => {},
    })
    assert.equal(post, formatAnnouncement(input))
  }
  assert.equal(calls, 0)
})
