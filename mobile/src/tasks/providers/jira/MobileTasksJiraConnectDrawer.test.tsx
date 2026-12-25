import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { createElement, useRef, type ReactNode } from 'react'
import { act, create, type ReactTestRenderer } from 'react-test-renderer'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { MOBILE_DESKTOP_RELAY_RUNTIME_CAPABILITY } from '../../../../../src/shared/remote-runtime/relay/mobile-desktop-relay-contract'
import type { RpcClient } from '../../../transport/rpc/rpc-client-contract'
import type { RpcResponse } from '../../../transport/rpc/rpc-wire-types'
import {
  bindTrackerAccount,
  trackerAccountWriteClient,
  type TrackerAccountBinding
} from '../../task-list/tracker-account-host'
import { useMobileTasksProviderLoadActions } from '../../task-list/use-mobile-tasks-provider-load-actions'
import { renderMobileTasksJiraConnectDrawer } from './MobileTasksJiraConnectDrawer'
import { readJiraConnection, saveJiraAccount } from './jira-mobile-connection'

vi.mock('../../../components/sheets/ConfirmModal', () => ({
  ConfirmModal: (props: Record<string, unknown>) => createElement('ConfirmModal', props)
}))

const spoken = vi.hoisted((): string[] => [])
vi.mock('react-native', () => ({
  AccessibilityInfo: { announceForAccessibility: (message: string) => spoken.push(message) },
  StyleSheet: { create: (styles: unknown) => styles, hairlineWidth: 1 },
  Platform: { OS: 'ios', select: (o: Record<string, unknown>) => o.ios },
  useColorScheme: () => 'dark',
  Appearance: { getColorScheme: () => 'dark', addChangeListener: () => ({ remove: () => {} }) }
}))
vi.mock('../../../components/bottom-drawer/BottomDrawer', () => ({
  BottomDrawer: ({ visible, children }: { visible: boolean; children: ReactNode }) =>
    createElement('BottomDrawer', { visible }, visible ? children : null)
}))
vi.mock('../../../components/composer-input/TextField', () => ({
  TextField: (props: Record<string, unknown>) => createElement('TextField', props)
}))
vi.mock('../../../components/list/ListGroup', () => ({
  ListGroup: ({ children }: { children: ReactNode }) => createElement('ListGroup', null, children),
  ListRow: (props: Record<string, unknown>) => createElement('ListRow', props)
}))
vi.mock('../../../components/nav-bar/SheetHeader', () => ({
  SheetHeader: (props: Record<string, unknown>) => createElement('SheetHeader', props)
}))
vi.mock('../../../settings/settings-screen-frame', () => ({
  SettingsNote: ({ children, error }: { children: ReactNode; error?: boolean }) =>
    createElement('SettingsNote', { error }, children),
  SettingsSection: ({ children }: { children: ReactNode }) =>
    createElement('SettingsSection', null, children)
}))
vi.mock('../../../platform/external-links/external-link', () => ({
  openExternalLink: vi.fn()
}))

const CAPS = [MOBILE_DESKTOP_RELAY_RUNTIME_CAPABILITY]

function syntheticDesktop(state: { trackerAccountHost: string; offline?: boolean }) {
  const sent: { method: string; executionHost: unknown }[] = []
  const client: RpcClient = {
    sendRequest: vi.fn(async (method: string, _params?: unknown, options?: unknown) => {
      const envelope =
        typeof options === 'object' && options !== null && 'envelope' in options
          ? options.envelope
          : null
      const executionHost =
        typeof envelope === 'object' && envelope !== null && 'executionHost' in envelope
          ? envelope.executionHost
          : undefined
      sent.push({ method, executionHost })
      const reply = (result: unknown): RpcResponse => ({
        id: 'rpc-1',
        ok: true,
        result,
        _meta: { runtimeId: 'runtime-1' }
      })
      if (method === 'settings.get') {
        return reply({ settings: { trackerAccountHost: state.trackerAccountHost } })
      }
      if (method === 'jira.status') {
        if (state.offline) {
          throw new Error('Offline')
        }
        return reply({ connected: true, sites: [] })
      }
      return reply({ ok: true })
    }),
    subscribe: vi.fn(() => () => {}),
    updateTerminalSubscriptionViewport: vi.fn(),
    getState: () => 'connected',
    getReconnectAttempt: () => 0,
    getLastConnectedAt: () => 1,
    onStateChange: () => () => {},
    notifyForeground: vi.fn(),
    close: vi.fn()
  }
  return { client, sent }
}

let tree: ReactTestRenderer | null = null
afterEach(() => {
  const shown = tree
  tree = null
  if (shown) {
    act(() => shown.unmount())
  }
})

type DrawerHarness = {
  hostId: string
  client: RpcClient
  showJiraConnect: boolean
  taskUiReady: boolean
  jiraConnectSupported: boolean
  screenError: string
  bindingRef: { current: TrackerAccountBinding | null }
}

type Save = ReturnType<typeof saveJiraAccount>

function makeModel(state: DrawerHarness, onConnect?: (pending: Save) => void) {
  const refreshJiraConnection = async (target = state.client) => {
    await readJiraConnection(target)
    return 'refreshed' as const
  }
  const connectJiraAccount = (args: { siteUrl: string; email: string; apiToken: string }): Save => {
    const pending = (async () => {
      const target = await trackerAccountWriteClient(state.bindingRef, state.client, {
        pairedHostId: state.hostId,
        hostCapabilities: CAPS
      })
      return saveJiraAccount(target, args, async () => {
        await refreshJiraConnection(target)
      })
    })()
    onConnect?.(pending)
    return pending
  }
  return {
    client: state.client,
    hostId: state.hostId,
    jiraAccountBindingRef: state.bindingRef,
    jiraConnectSupported: state.jiraConnectSupported,
    showJiraConnect: state.showJiraConnect,
    taskUiReady: state.taskUiReady,
    connectJiraAccount,
    refreshJiraConnection,
    setShowJiraConnect: (next: boolean | ((current: boolean) => boolean)) => {
      state.showJiraConnect = typeof next === 'function' ? next(state.showJiraConnect) : next
    },
    setError: (next: string | ((current: string) => string)) => {
      state.screenError = typeof next === 'function' ? next(state.screenError) : next
    }
  }
}

type LiveSetup = {
  client: RpcClient
  shown: { open: boolean }
  binding: { current: TrackerAccountBinding | null }
}

/** The drawer on the real Tasks refresh, so a moved or failed check comes from the hook itself. */
function LiveDrawer({ client, shown, binding }: LiveSetup) {
  const actions = useMobileTasksProviderLoadActions({
    appliedQuery: '',
    client,
    clientRef: useRef<RpcClient | null>(client),
    connState: 'connected',
    defaultLinearTeamSelectionRef: useRef(null),
    githubKind: 'issues',
    hostCapabilities: CAPS,
    hostId: 'desktop-a',
    keepSettings: () => {},
    jiraAccountBindingRef: binding,
    setJiraConnection: () => {},
    jiraStatusRequestIdRef: useRef(0),
    setLinearConnected: () => {},
    setLinearTeams: () => {},
    setLinearWorkspaces: () => {},
    setSelectedLinearTeamIds: () => {},
    setSelectedLinearWorkspaceId: () => {},
    taskUiReady: true,
    tasksSupported: true
  })
  return renderMobileTasksJiraConnectDrawer({
    ...actions,
    jiraConnectSupported: true,
    showJiraConnect: shown.open,
    setShowJiraConnect: () => {
      shown.open = false
    },
    setError: () => {}
  })
}

async function saveWithFailedRefresh() {
  spoken.length = 0
  const desktop = { trackerAccountHost: 'runtime:server-a', offline: true }
  const { client, sent } = syntheticDesktop(desktop)
  const binding: LiveSetup['binding'] = { current: bindTrackerAccount(client, CAPS, 'desktop-a') }
  const drawer = { client, shown: { open: true }, binding }
  const queries = { client: new QueryClient() }
  const draw = () => createElement(QueryClientProvider, queries, createElement(LiveDrawer, drawer))
  act(() => {
    tree = create(draw())
  })
  fillDraft(tree!)
  await act(async () => sheetHeader(tree!).props.trailing.onPress())
  expect(draftValues(tree!)).toEqual(['', '', ''])
  act(() => tree!.update(draw()))
  return { desktop, sent, binding }
}

function savedNotice() {
  return tree!.root.findAll((node) => String(node.type) === 'ConfirmModal')[0]?.props
}

function textFields(renderer: ReactTestRenderer) {
  return renderer.root.findAll((node) => String(node.type) === 'TextField')
}

function sheetHeader(renderer: ReactTestRenderer) {
  return renderer.root.find((node) => String(node.type) === 'SheetHeader')
}

function fillDraft(renderer: ReactTestRenderer): void {
  const fields = textFields(renderer)
  act(() => {
    fields[0]!.props.onChangeText('acme.atlassian.net')
    fields[1]!.props.onChangeText('dev@acme.com')
    fields[2]!.props.onChangeText('jira-secret-token')
  })
}

function draftValues(renderer: ReactTestRenderer): string[] {
  return textFields(renderer).map((node) => String(node.props.value))
}

describe('MobileTasksJiraConnectDrawer paired-host setup guard', () => {
  it('sends the token once, then says every failed check until one succeeds', async () => {
    const setup = await saveWithFailedRefresh()
    expect(setup.binding.current).toBeNull()
    expect(savedNotice()?.message).toBe("Couldn't refresh Jira yet.")
    for (const times of [1, 2]) {
      await act(async () => savedNotice()?.onConfirm())
      expect(savedNotice()?.message).toBe("Still couldn't refresh Jira.")
      expect(spoken).toEqual(Array(times).fill("Still couldn't refresh Jira."))
    }
    setup.desktop.offline = false
    await act(async () => savedNotice()?.onConfirm())
    expect(savedNotice()).toBeUndefined()
    const status = { method: 'jira.status', executionHost: 'runtime:server-a' }
    expect(setup.sent.filter((call) => call.method !== 'settings.get')).toEqual([
      { method: 'jira.connect', executionHost: 'runtime:server-a' },
      status,
      status,
      status,
      status
    ])
  })

  it.each([true, false])(
    'keeps the notice open when Tasks moved to another computer (saved one offline: %s)',
    async (offline) => {
      const { desktop } = await saveWithFailedRefresh()
      Object.assign(desktop, { trackerAccountHost: 'local', offline })
      await act(async () => savedNotice()?.onConfirm())
      const message = 'Jira is saved, but Tasks now uses another computer.'
      expect(savedNotice()).toMatchObject({ message, confirmLabel: 'Done', cancelLabel: null })
      expect(spoken).toEqual([message])
      act(() => savedNotice()?.onConfirm())
      expect(savedNotice()).toBeUndefined()
    }
  )

  it('does not report a saved account when the connect reply was lost', async () => {
    const { client } = syntheticDesktop({ trackerAccountHost: 'local' })
    client.sendRequest = async () => {
      throw new Error('Lost reply')
    }
    await expect(
      saveJiraAccount(
        client,
        { siteUrl: 'example.invalid', email: '', apiToken: 'dummy' },
        async () => {}
      )
    ).rejects.toThrow('Lost reply')
  })

  it('discards the draft immediately when paired-host context switches even while kept hydration leaves taskUiReady true', () => {
    const hostA = syntheticDesktop({ trackerAccountHost: 'runtime:server-a' })
    const hostB = syntheticDesktop({ trackerAccountHost: 'local' })
    const harness: DrawerHarness = {
      hostId: 'desktop-a',
      client: hostA.client,
      showJiraConnect: true,
      taskUiReady: true,
      jiraConnectSupported: true,
      screenError: '',
      bindingRef: { current: bindTrackerAccount(hostA.client, CAPS, 'desktop-a') }
    }

    act(() => {
      tree = create(renderMobileTasksJiraConnectDrawer(makeModel(harness)))
    })
    fillDraft(tree!)
    expect(draftValues(tree!)).toEqual(['acme.atlassian.net', 'dev@acme.com', 'jira-secret-token'])

    // Paired host switches to desktop-b while kept hydration keeps taskUiReady true.
    harness.hostId = 'desktop-b'
    harness.client = hostB.client
    act(() => {
      tree!.update(renderMobileTasksJiraConnectDrawer(makeModel(harness)))
    })
    expect(draftValues(tree!)).toEqual(['', '', ''])
  })

  it('closes, discards stale draft, and requires reopening setup when the tracker destination changes mid-setup', async () => {
    const desktopState = { trackerAccountHost: 'runtime:server-a' }
    const hostA = syntheticDesktop(desktopState)
    const harness: DrawerHarness = {
      hostId: 'desktop-a',
      client: hostA.client,
      showJiraConnect: true,
      taskUiReady: true,
      jiraConnectSupported: true,
      screenError: '',
      bindingRef: { current: bindTrackerAccount(hostA.client, CAPS, 'desktop-a') }
    }

    let lastConnect: Save | null = null
    act(() => {
      tree = create(
        renderMobileTasksJiraConnectDrawer(
          makeModel(harness, (pending) => {
            lastConnect = pending
          })
        )
      )
    })
    fillDraft(tree!)

    // Desktop switches its tracker host while the user had the Jira form filled in.
    desktopState.trackerAccountHost = 'local'
    await act(async () => {
      sheetHeader(tree!).props.trailing.onPress()
      await lastConnect?.catch(() => {})
    })

    expect(hostA.sent.some((call) => call.method === 'jira.connect')).toBe(false)
    expect(harness.showJiraConnect).toBe(false)
    expect(harness.bindingRef.current).toBeNull()
    expect(harness.screenError).toContain('Reopen setup')

    // Reopening starts clean and only then accepts the newly confirmed destination.
    harness.bindingRef.current = bindTrackerAccount(hostA.client, CAPS, 'desktop-a')
    harness.showJiraConnect = true
    act(() => {
      tree!.update(
        renderMobileTasksJiraConnectDrawer(
          makeModel(harness, (pending) => {
            lastConnect = pending
          })
        )
      )
    })
    expect(draftValues(tree!)).toEqual(['', '', ''])
    fillDraft(tree!)
    await act(async () => {
      sheetHeader(tree!).props.trailing.onPress()
      await lastConnect
    })
    expect(hostA.sent.slice(-2)).toEqual([
      { method: 'jira.connect', executionHost: 'local' },
      { method: 'jira.status', executionHost: 'local' }
    ])
    expect(harness.showJiraConnect).toBe(false)
  })

  it('ignores a late in-flight connect failure after the paired-host context changes', async () => {
    let rejectConnect!: (error: Error) => void
    let inFlight!: Promise<void>
    const hostA = syntheticDesktop({ trackerAccountHost: 'runtime:server-a' })
    const hostB = syntheticDesktop({ trackerAccountHost: 'local' })
    const harness: DrawerHarness = {
      hostId: 'desktop-a',
      client: hostA.client,
      showJiraConnect: true,
      taskUiReady: true,
      jiraConnectSupported: true,
      screenError: '',
      bindingRef: { current: bindTrackerAccount(hostA.client, CAPS, 'desktop-a') }
    }
    const baseModel = makeModel(harness)
    const pendingModel = {
      ...baseModel,
      connectJiraAccount: () => {
        inFlight = new Promise<void>((_resolve, reject) => {
          rejectConnect = reject
        })
        return inFlight
      }
    }

    act(() => {
      tree = create(renderMobileTasksJiraConnectDrawer(pendingModel))
    })
    fillDraft(tree!)
    act(() => {
      sheetHeader(tree!).props.trailing.onPress()
    })

    // Host switches while Host A's connect call is still in flight; Host B opens its own fresh sheet.
    harness.hostId = 'desktop-b'
    harness.client = hostB.client
    const hostBBinding = bindTrackerAccount(hostB.client, CAPS, 'desktop-b')
    harness.bindingRef.current = hostBBinding
    act(() => {
      tree!.update(renderMobileTasksJiraConnectDrawer(makeModel(harness)))
    })
    expect(draftValues(tree!)).toEqual(['', '', ''])

    await act(async () => {
      rejectConnect(new Error('Host A timed out'))
      await inFlight.catch(() => {})
    })

    // Host A's late failure must not close Host B's sheet, drop its binding, or leak an error into it.
    expect(harness.showJiraConnect).toBe(true)
    expect(harness.bindingRef.current).toBe(hostBBinding)
    expect(harness.screenError).toBe('')
    expect(
      tree!.root.findAll(
        (node) => String(node.type) === 'SettingsNote' && node.props.error === true
      )
    ).toEqual([])
  })
})
