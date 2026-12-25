// @vitest-environment happy-dom
// The host focuses a chat it just made (a new Home in the old one's place) before the window lists it.
import type * as RuntimeLayoutClientModule from '@/runtime/workspace-layout/frames/runtime-layout-client'
import type * as WorktreeActivationModule from '@/lib/workspace/activation/worktree-activation'
import { isValidElement } from 'react'
import { toast } from 'sonner'
import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useWorkspaceBoardPanel } from '@/components/sidebar/workspace-board/surface/useWorkspaceBoardPanel'
import { readNativeChatViewMemory } from '@/components/native-chat/pane/ownership/native-chat-view-memory'
import { activateAiVaultStructuredSession } from '@/lib/agent-session/open/activate-ai-vault-structured-session'
import { publishBotGroups } from '@/lib/bot-group-catalog-snapshot'
import { useAppStore } from '@/store/index'
import { applyLocalStructuredSessionTabSnapshots } from '@/runtime/local-structured-session-tabs-sync/snapshot-apply'
import { applyWebSessionTabsStorePatch } from '@/runtime/web-session-tabs-sync/snapshots/store-patch'
import { localStructuredSessionVersionByWorktree } from '@/runtime/local-structured-session-tabs-sync/inventory-generation-fence'
import { resolveWebSessionVisibleTabId } from '@/runtime/web-session-tabs-sync/navigation/web-session-focus-intent'
import { openWorkspaceLayoutFrameSync } from '@/runtime/workspace-layout/frames/workspace-layout-frame-sync'
import {
  chatPaneKey,
  structuredAgentSessionTabId
} from '../../../../../shared/agent-session/view/chat-pane-address'
import type { BotGroup } from '../../../../../shared/bots/bot-group'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../../shared/execution-host/execution-host'
import type { PublishedWorkspaceLayout } from '../../../../../shared/workspace-layout/published-layout/workspace-layout-published'
import {
  diffPublishedLayouts,
  indexPublishedLayout
} from '../../../../../shared/workspace-layout/published-layout/workspace-layout-records'
import {
  makeSnapshot,
  resetWebSessionTabsSyncTestState
} from '@/runtime/web-session-tabs-sync/testing/web-session-tabs-sync.test-fixture'
import { registerTerminalUiRoutingIpcBridge } from './terminal-ui-routing-ipc-bridge'

vi.mock('@/runtime/workspace-layout/frames/runtime-layout-client', async (importOriginal) => ({
  ...(await importOriginal<typeof RuntimeLayoutClientModule>()),
  subscribeRuntimeLayout: () => ({ close: () => {} })
}))
const groupHome = vi.hoisted(() => ({ loaded: true }))
vi.mock('@/lib/workspace/activation/worktree-activation', async (importOriginal) => {
  const actual = await importOriginal<typeof WorktreeActivationModule>()
  return {
    ...actual,
    activateAndRevealFolderWorkspaceWithOutcome: (id: string) => {
      if (!groupHome.loaded) {
        return actual.activateAndRevealFolderWorkspaceWithOutcome(id)
      }
      showWorkspace(`folder:${id}`)
      return { opened: { primaryTabId: null } }
    }
  }
})

const HOME = 'repo-1::/bots/home'
type Listener = (payload: unknown) => void
const listeners = new Map<string, Listener>()
let unsubs: (() => void)[] = []

beforeEach(() => {
  useAppStore.setState(useAppStore.getInitialState(), true)
  resetWebSessionTabsSyncTestState()
  localStructuredSessionVersionByWorktree.clear()
  const ui = new Proxy(
    {},
    {
      get: (_target, name: string) =>
        name.startsWith('on')
          ? (listener: Listener) => {
              listeners.set(name, listener)
              return () => listeners.delete(name)
            }
          : () => undefined
    }
  )
  vi.stubGlobal('api', { ...window.api, ui })
  registerTerminalUiRoutingIpcBridge(unsubs)
})

afterEach(() => {
  cleanup()
  for (const unsub of unsubs) {
    unsub()
  }
  unsubs = []
  listeners.clear()
  vi.unstubAllGlobals()
})

/** The host's chat list for the home: these chats, in this order, `active` being the host's own pick. */
function hostLists(sessionIds: string[], snapshotVersion: number, active?: string): void {
  const ids = sessionIds.map((sessionId) => `agent-session:${sessionId}`)
  const snapshot = makeSnapshot(
    sessionIds.map((sessionId, index) => ({
      type: 'agent-session' as const,
      id: ids[index]!,
      sessionId,
      agent: 'claude' as const,
      title: sessionId,
      isActive: sessionId === active
    })),
    {
      worktree: HOME,
      publicationEpoch: 'structured:1',
      snapshotVersion,
      activeGroupId: 'host-group',
      activeTabId: active ? `agent-session:${active}` : null,
      activeTabType: active ? 'agent-session' : null,
      tabGroups: [
        {
          id: 'host-group',
          activeTabId: active ? `agent-session:${active}` : null,
          tabOrder: ids
        }
      ]
    }
  )
  // Drive snapshot mirror application directly without layout-owner frame suppression.
  applyWebSessionTabsStorePatch(
    (state, changedAgentPaneKeys) =>
      applyLocalStructuredSessionTabSnapshots(
        state,
        [snapshot],
        undefined,
        undefined,
        undefined,
        changedAgentPaneKeys
      ),
    { frames: [] },
    undefined,
    false,
    [HOME]
  )()
}

const shown = () => {
  const state = useAppStore.getState()
  const id = resolveWebSessionVisibleTabId(state, HOME)
  return state.unifiedTabsByWorktree[HOME]?.find((tab) => tab.id === id)?.entityId ?? null
}

/** The window's own pick of a listed chat in the home. */
function pick(sessionId: string): void {
  const store = useAppStore.getState()
  const tab = store.unifiedTabsByWorktree[HOME]!.find((entry) => entry.entityId === sessionId)!
  store.focusGroup(HOME, tab.groupId)
  store.activateTab(tab.id, { worktreeId: HOME })
}

const focusInPlace = (sessionId: string) =>
  listeners.get('onFocusEditorTab')!({
    tabId: `agent-session:${sessionId}`,
    worktreeId: HOME,
    inPlace: true
  })

const homeShown = { activeWorktreeId: HOME, activeView: 'terminal' as const }
const otherShown = { activeWorktreeId: 'repo-2::/elsewhere', activeView: 'terminal' as const }
const settingsShown = { activeWorktreeId: HOME, activeView: 'settings' as const }

it.each([
  ['shows the home', 'before', homeShown],
  ['shows the home', 'after', homeShown],
  ['shows another workspace', 'before', otherShown],
  ['shows another workspace', 'after', otherShown],
  ['shows Settings over the home', 'before', settingsShown],
  ['shows Settings over the home', 'after', settingsShown]
])(
  'a window that %s gets the new Home in the old one’s place and stays put, focused %s it is listed',
  (_, order, view) => {
    useAppStore.setState(view)
    hostLists(['side', 'old-home'], 1)
    pick('side')
    pick('old-home')
    // The close of the old Home leaves the most recent other chat in its place.
    hostLists(['side'], 2)
    expect(shown()).toBe('side')

    // Main publishes the new Home as its active tab, as the reset's activation does.
    if (order === 'after') {
      hostLists(['side', 'new-home'], 3, 'new-home')
      focusInPlace('new-home')
    } else {
      focusInPlace('new-home')
      hostLists(['side', 'new-home'], 3, 'new-home')
    }

    expect(shown()).toBe('new-home')
    expect(useAppStore.getState()).toMatchObject(view)
    const newHome = useAppStore
      .getState()
      .unifiedTabsByWorktree[HOME]!.find((tab) => tab.entityId === 'new-home')!
    expect(newHome.lastFocusedAt).toBeUndefined()
  }
)

it('leaves a chat the user picked before the new Home was listed', () => {
  useAppStore.setState({ activeWorktreeId: HOME })
  hostLists(['side', 'other'], 1)
  pick('side')
  focusInPlace('new-home')
  pick('other')
  hostLists(['side', 'other', 'new-home'], 2, 'new-home')
  expect(shown()).toBe('other')
})

it('closes the Dashboard drawer and Workspace Board on a dismissal, never on a plain focus', () => {
  useAppStore.setState({ ...homeShown, agentDashboardDrawerOpen: true })
  hostLists(['side'], 1)
  const { result: board } = renderHook(() => useWorkspaceBoardPanel())
  act(() => board.current.openWorkspaceBoard())
  const overlays = () => ({
    drawer: useAppStore.getState().agentDashboardDrawerOpen,
    board: board.current.workspaceBoardOpen
  })

  act(() => {
    listeners.get('onFocusTerminal')!({ worktreeId: HOME, tabId: 'term-1', leafId: null })
    listeners.get('onFocusEditorTab')!({
      worktreeId: HOME,
      tabId: 'agent-session:side',
      userInitiated: true
    })
  })
  expect(shown()).toBe('side')
  expect(overlays()).toEqual({ drawer: true, board: true })

  act(() => listeners.get('onDismissWorkspaceOverlays')!(undefined))
  expect(overlays()).toEqual({ drawer: false, board: false })
})

function publishedHomeLayout(sessionIds: string[]): PublishedWorkspaceLayout {
  const tabIds = sessionIds.map((sessionId) => `agent-session:${sessionId}`)
  return {
    worktreeId: HOME,
    groups: [{ id: 'host-group', tabIds }],
    groupLayout: { type: 'leaf', groupId: 'host-group' },
    tabs: sessionIds.map((sessionId, index) => ({
      id: `agent-session:${sessionId}`,
      kind: 'agent-session' as const,
      entityId: sessionId,
      executionHostId: LOCAL_EXECUTION_HOST_ID,
      createdAt: index + 1,
      customTitle: null,
      color: null,
      agentSessionAgent: 'claude' as const
    })),
    editorFiles: [],
    browserTabs: []
  }
}

describe('main-owned layout frames', () => {
  let frameSync: ReturnType<typeof openWorkspaceLayoutFrameSync> | null = null
  let lastPublished: PublishedWorkspaceLayout | null = null
  let seq = 0

  beforeEach(() => {
    lastPublished = null
    seq = 0
    frameSync = openWorkspaceLayoutFrameSync(useAppStore, {
      target: { kind: 'local' },
      draws: () => (key) => key === HOME
    })
    frameSync.start()
  })

  afterEach(() => {
    frameSync?.close()
    frameSync = null
  })

  async function frameLists(sessionIds: string[]): Promise<void> {
    const next = publishedHomeLayout(sessionIds)
    seq += 1
    if (lastPublished === null) {
      frameSync!.receive({
        type: 'snapshot',
        epoch: 'frame:1',
        seq,
        workspaces: [{ key: HOME, layout: next }]
      })
    } else {
      const change = diffPublishedLayouts(
        HOME,
        indexPublishedLayout(lastPublished),
        indexPublishedLayout(next),
        next
      )
      if (change) {
        frameSync!.receive({
          type: 'records',
          epoch: 'frame:1',
          seq,
          workspaces: [change]
        })
      }
    }
    lastPublished = next
    await Promise.resolve()
  }

  it.each([
    ['shows the home', 'before', homeShown],
    ['shows the home', 'after', homeShown],
    ['shows another workspace', 'before', otherShown],
    ['shows another workspace', 'after', otherShown],
    ['shows Settings over the home', 'before', settingsShown],
    ['shows Settings over the home', 'after', settingsShown]
  ])(
    'a window that %s gets the new Home in the old one’s place via frames and stays put, focused %s it is listed',
    async (_, order, view) => {
      useAppStore.setState(view)
      await frameLists(['side', 'old-home'])
      pick('side')
      pick('old-home')
      await frameLists(['side'])
      expect(shown()).toBe('side')

      if (order === 'after') {
        await frameLists(['side', 'new-home'])
        focusInPlace('new-home')
      } else {
        focusInPlace('new-home')
        await frameLists(['side', 'new-home'])
      }

      expect(shown()).toBe('new-home')
      expect(useAppStore.getState()).toMatchObject(view)
      const newHome = useAppStore
        .getState()
        .unifiedTabsByWorktree[HOME]!.find((tab) => tab.entityId === 'new-home')!
      expect(newHome.lastFocusedAt).toBeUndefined()
    }
  )
})

function showWorkspace(id: string): void {
  useAppStore.setState({
    activeWorktreeId: id,
    activeWorkspaceKey: null,
    activeView: 'terminal'
  })
}

describe('Retry after a group reply notification could not open its room', () => {
  const ROOM_HOME = 'folder:research-home'
  const MEMBER = 'bot-group-member-researcher'
  const LATEST = 'bot-group-show-latest'
  const historyRow = { structuredSession: { sessionId: MEMBER, workspaceId: ROOM_HOME } }
  const load = vi.fn<() => Promise<void>>()
  const group: BotGroup = {
    id: 'research-room',
    name: 'Research',
    hostId: LOCAL_EXECUTION_HOST_ID,
    revision: 1,
    createdAt: 1,
    folder: 'research-room',
    folderWorkspaceId: 'research-home',
    replyMode: { kind: 'mentions' },
    members: [{ botId: 'researcher', sessionId: MEMBER }]
  }
  let roomView = { tabId: '', worktreeId: ROOM_HOME }

  beforeEach(() => {
    groupHome.loaded = true
    publishBotGroups([group])
    load.mockReset().mockResolvedValue(undefined)
    useAppStore.setState({ fetchFolderWorkspaces: load })
    const tab = useAppStore.getState().createUnifiedTab(ROOM_HOME, 'room', {
      entityId: 'research-room',
      executionHostId: LOCAL_EXECUTION_HOST_ID,
      label: 'Research'
    })
    roomView = { tabId: tab.id, worktreeId: ROOM_HOME }
    showWorkspace('repo-2::/elsewhere')
  })

  afterEach(() => {
    toast.dismiss()
    publishBotGroups([])
  })

  const click = (paneKey?: string): void =>
    listeners.get('onFocusEditorTab')!({
      tabId: structuredAgentSessionTabId(MEMBER),
      worktreeId: ROOM_HOME,
      userInitiated: true,
      ...(paneKey ? { paneKey } : {})
    })
  const clickNotification = (): void => click(chatPaneKey(MEMBER))

  const retries = (): (() => void)[] =>
    toast.getToasts().flatMap((entry) => {
      const card = 'jsx' in entry ? entry.jsx : undefined
      const retry = isValidElement<{ onRetry?: () => void }>(card) ? card.props.onRetry : undefined
      return retry ? [retry] : []
    })
  /** The one failure card's Retry, once a card other than `previous` is up. */
  const failedCard = (previous?: () => void): Promise<() => void> =>
    vi.waitFor(() => {
      const [retry, ...others] = retries()
      expect(others).toEqual([])
      if (!retry || retry === previous) {
        throw new Error('No new failure card yet')
      }
      return retry
    })

  const asked = (): boolean => readNativeChatViewMemory(roomView, LATEST) !== undefined
  const roomInFront = (): Promise<void> =>
    vi.waitFor(() => expect(useAppStore.getState().activeWorktreeId).toBe(ROOM_HOME))
  /** Once the load settles only promise steps are left, and they all run before this does. */
  const settled = (): Promise<void> => new Promise((resolve) => setImmediate(resolve))

  const failOnce = async (): Promise<() => void> => {
    load.mockRejectedValueOnce(new Error('offline'))
    clickNotification()
    return failedCard()
  }

  it('asks for the newest posts once the room opens, however often it failed first', async () => {
    const first = await failOnce()
    load.mockRejectedValueOnce(new Error('offline'))
    first()
    const second = await failedCard(first)
    expect(asked()).toBe(false)

    second()
    await vi.waitFor(() => expect(asked()).toBe(true))
    expect(useAppStore.getState().activeWorktreeId).toBe(ROOM_HOME)
    expect(retries()).toEqual([])
  })

  it('asks for the newest posts when the group’s home was missing at first', async () => {
    const call = vi.fn(async () => ({ ok: true, result: { groups: [group] } }))
    vi.stubGlobal('api', { ...window.api, runtime: { call } })
    groupHome.loaded = false
    clickNotification()
    const retry = await failedCard()
    expect(call).toHaveBeenCalledWith(expect.objectContaining({ method: 'bots.groups.list' }))
    expect(asked()).toBe(false)

    groupHome.loaded = true
    retry()
    await vi.waitFor(() => expect(asked()).toBe(true))
  })

  it('shares one open between two presses of Retry', async () => {
    const retry = await failOnce()
    const loading = Promise.withResolvers<void>()
    load.mockReturnValueOnce(loading.promise)
    retry()
    retry()
    loading.resolve()
    await vi.waitFor(() => expect(asked()).toBe(true))
    await settled()
    expect(load).toHaveBeenCalledTimes(2)
  })

  // One card serves both openers, and its Retry is the first one's.
  it('keeps the notification’s Retry when Session History joins its failed open', async () => {
    const loading = Promise.withResolvers<void>()
    load.mockReturnValueOnce(loading.promise)
    clickNotification()
    await vi.waitFor(() => expect(load).toHaveBeenCalledTimes(1))
    const history = activateAiVaultStructuredSession(historyRow)
    loading.reject(new Error('offline'))
    expect(await history).toBe(false)
    expect(load).toHaveBeenCalledTimes(1)

    const retry = await failedCard()
    retry()
    await vi.waitFor(() => expect(asked()).toBe(true))
  })

  it.each([
    ['opens, asking for the newest posts', true],
    ['fails, leaving Session History its own Retry', false]
  ])('joins an open Session History started, which %s', async (_outcome, opens) => {
    const oldRetry = await failOnce()
    const loading = Promise.withResolvers<void>()
    load.mockReturnValueOnce(loading.promise)
    const history = activateAiVaultStructuredSession(historyRow)
    await vi.waitFor(() => expect(load).toHaveBeenCalledTimes(2))
    oldRetry()
    if (opens) {
      loading.resolve()
    } else {
      loading.reject(new Error('offline'))
    }
    expect(await history).toBe(opens)
    expect(load).toHaveBeenCalledTimes(2)
    if (!opens) {
      const historyRetry = await failedCard(oldRetry)
      historyRetry()
      await roomInFront()
    }
    await settled()
    expect(asked()).toBe(opens)
  })

  it('keeps the plain Retry for an open that names no pane', async () => {
    load.mockRejectedValueOnce(new Error('offline'))
    click()
    const retry = await failedCard()
    retry()
    await roomInFront()
    await settled()
    expect(asked()).toBe(false)
  })

  it('drops the request when the user leaves during Retry, also after they return', async () => {
    const retry = await failOnce()
    const loading = Promise.withResolvers<void>()
    load.mockReturnValueOnce(loading.promise)
    retry()
    await vi.waitFor(() => expect(load).toHaveBeenCalledTimes(2))
    showWorkspace('repo-3::/another')
    loading.resolve()
    await settled()
    expect(useAppStore.getState().activeWorktreeId).toBe('repo-3::/another')
    showWorkspace(ROOM_HOME)
    await settled()
    expect(asked()).toBe(false)
  })

  it('asks only when an old card’s Retry is pressed, not when the room opens another way', async () => {
    const retry = await failOnce()
    expect(await activateAiVaultStructuredSession(historyRow)).toBe(true)
    await settled()
    expect(asked()).toBe(false)
    expect(retries()).toEqual([retry])

    retry()
    await vi.waitFor(() => expect(asked()).toBe(true))
  })
})
