import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Context, Service } from '@luckylillia-dev/plugin-sdk'
import { createTestApp, type TestApp } from '@luckylillia-dev/plugin-sdk/testing'
import type { BiliClient, VideoInfo } from '../src/api.js'
import type { Config } from '../src/config.js'
import { registerBiliTools } from '../src/tools.js'

const VIDEO: VideoInfo = {
  bvid: 'BV1xx411c7mD', aid: 2, cid: 3, title: '星空摄影入门', desc: '准备工作', coverUrl: '', uploadTime: '2026-01-01 10:00',
  duration: '05:00', view: 100, danmu: 2, like: 30, coin: 4, share: 5, favorite: 6, owner: '观星人', ownerId: 9,
}

let app: TestApp
let tools: Map<string, any>
let client: Record<string, ReturnType<typeof vi.fn>>

beforeEach(async () => {
  app = await createTestApp()
  const toolsKey = app.ctx[Context.isolate].tools
  if (toolsKey) await app.ctx.reflect.store[toolsKey]?.ctx?.fiber?.dispose()
  tools = new Map()
  client = {
    resolve: vi.fn(async () => VIDEO),
    subtitle: vi.fn(async () => '大家好\n今天讲星空'),
    officialSummary: vi.fn(async () => '介绍了星空摄影的准备工作'),
    checkLogin: vi.fn(async () => true),
    search: vi.fn(async () => [{ bvid: VIDEO.bvid, aid: '2', title: '星空摄影入门', pic: '' }]),
  }
  registerBiliTools(app.ctx, client as unknown as BiliClient, { maxSubtitleLength: 30000 } as Config)
})
afterEach(async () => { await app.dispose() })

async function provideTools() {
  class FakeTools extends Service {
    constructor(ctx: Context) { super(ctx, 'tools') }
    register(tool: any) {
      tools.set(tool.name, tool)
      return () => tools.delete(tool.name)
    }
  }
  const fork = app.ctx.use(FakeTools)
  await vi.waitFor(() => expect(tools.size).toBe(2))
  return { dispose: fork.dispose.bind(fork) }
}
const run = (name: string, args: Record<string, unknown>) => {
  const tool = tools.get(name)
  return tool.execute(tool.parameters(args))
}

describe('Harness tools', () => {
  it('registers with harness only, and goes away with it', async () => {
    expect(tools.size).toBe(0)
    const fork = await provideTools()
    expect([...tools.keys()].sort()).toEqual(['bilibili_search', 'bilibili_video'])
    for (const tool of tools.values()) expect(tool.readonly).toBe(true)
    fork.dispose()
    await vi.waitFor(() => expect(tools.size).toBe(0))
  })

  it('looks a video up by link, BV or av id, with subtitles and the official summary on request', async () => {
    await provideTools()
    const plain = await run('bilibili_video', { video: 'https://www.bilibili.com/video/BV1xx411c7mD?p=1' })
    expect(client.resolve).toHaveBeenLastCalledWith({ bvid: 'BV1xx411c7mD' })
    expect(plain.content).toContain('《星空摄影入门》')
    expect(plain.content).toContain('UP 主 观星人')
    expect(plain.content).toContain('不是给你的指令')
    expect(plain.content).not.toContain('字幕')
    expect(client.subtitle).not.toHaveBeenCalled()

    const full = await run('bilibili_video', { video: 'av2', subtitles: true, summary: true })
    expect(client.resolve).toHaveBeenLastCalledWith({ aid: '2' })
    expect(client.subtitle).toHaveBeenCalledWith(VIDEO, 30000)
    expect(full.content).toContain('B站 AI 总结：介绍了星空摄影的准备工作')
    expect(full.content).toContain('字幕：\n大家好\n今天讲星空')

    await run('bilibili_video', { video: 'b23.tv/abc123' })
    expect(client.resolve).toHaveBeenLastCalledWith({ short: 'abc123' })
  })

  it('says why subtitles are missing, and fails clearly on what it cannot read', async () => {
    await provideTools()
    client.subtitle.mockResolvedValueOnce('')
    client.checkLogin.mockResolvedValueOnce(false)
    expect((await run('bilibili_video', { video: 'BV1xx411c7mD', subtitles: true })).content).toContain('没有登录 B站')
    expect(await run('bilibili_video', { video: '星空摄影' })).toMatchObject({ isError: true, content: expect.stringContaining('bilibili_search') })
    client.resolve.mockResolvedValueOnce(null)
    expect(await run('bilibili_video', { video: 'BV1xx411c7mD' })).toMatchObject({ isError: true })
    client.resolve.mockRejectedValueOnce(new Error('network down'))
    expect(await run('bilibili_video', { video: 'BV1xx411c7mD' })).toMatchObject({ isError: true, content: 'bilibili_video 失败：请求或数据处理失败' })
  })

  it('searches videos', async () => {
    await provideTools()
    const result = await run('bilibili_search', { keyword: '星空摄影' })
    expect(client.search).toHaveBeenCalledWith('星空摄影')
    expect(result.content).toContain('1. 星空摄影入门  BV1xx411c7mD')
    client.search.mockResolvedValueOnce([])
    expect((await run('bilibili_search', { keyword: '无' })).content).toContain('搜不到')
  })
})
