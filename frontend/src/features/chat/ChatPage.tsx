import { message as toast } from 'antd';
import { useEffect, useRef, useState, type PointerEvent } from 'react';
import { api, type ApiKeyStatus, type User } from '@/api';
import ApiKeyDialog from '@/features/api-key/ApiKeyDialog';
import KnowledgePage from '@/features/knowledge/KnowledgePage';
import SettingsDialog from '@/features/settings/SettingsDialog';
import { useSettings } from '@/features/settings/SettingsProvider';
import { ChatComposer } from './components/ChatComposer';
import { AgentProgressPanel } from './components/AgentProgressPanel';
import { ChatHeader } from './components/ChatHeader';
import { MessageList } from './components/MessageList';
import { SessionDrawer } from './components/SessionDrawer';
import { SessionSidebar } from './components/SessionSidebar';
import { WorkspaceNavigation } from './components/WorkspaceNavigation';
import type { WorkspaceView } from './components/SessionSidebar';
import { TokenUsageBadge } from './components/TokenUsageBadge';
import { ToolLogCard } from './components/ToolLogCard';
import { TypingIndicator } from './components/TypingIndicator';
import { WelcomePanel } from './components/WelcomePanel';
import { useChatController } from './useChatController';

/** 已登录后的聊天主界面：只做布局与弹窗编排，业务状态在 useChatController */
export default function ChatPage({ user, onLogout }: { user: User; onLogout: () => void }) {
  const { t } = useSettings();
  const [view, setView] = useState<WorkspaceView>('chat');
  const [sessionMode, setSessionMode] = useState<'chat' | 'agent'>('chat');
  // A project directory is an explicit per-task choice; never silently reuse the last task's folder.
  const [workspaceRoot, setWorkspaceRoot] = useState('');
  const [allowWorkspaceWrites, setAllowWorkspaceWrites] = useState(false);
  const chat = useChatController(sessionMode, workspaceRoot, allowWorkspaceWrites);

  // 我的 API Key 状态 + 知识库文档数（入口角标）
  const [keyStatus, setKeyStatus] = useState<ApiKeyStatus | null>(null);
  const [docCount, setDocCount] = useState(0);

  const [keyDialogOpen, setKeyDialogOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const agentMode = view === 'agent';
  const [choosingWorkspace, setChoosingWorkspace] = useState(false);
  const [sidebarWidth, setSidebarWidth] = useState(() => {
    const saved = Number(localStorage.getItem('dasheng_sidebar_width'));
    return Number.isFinite(saved) && saved >= 210 && saved <= 460 ? saved : 260;
  });
  const resizeRef = useRef<{ pointerId: number; startX: number; startWidth: number } | null>(null);
  const isDesktop = Boolean(window.desktop);
  const workspaceName = workspaceRoot.split(/[\\/]/).filter(Boolean).at(-1) || '';
  const selectWorkspace = (next: WorkspaceView) => {
    if (next === 'chat' || next === 'agent') setSessionMode(next);
    setView(next);
  };

  const clearTaskWorkspace = () => {
    setWorkspaceRoot('');
    setAllowWorkspaceWrites(false);
    localStorage.removeItem('dasheng_workspace_root');
  };

  const createWorkspaceSession = () => {
    if (sessionMode === 'agent') clearTaskWorkspace();
    chat.newSession();
  };

  const openWorkspaceSession = (id: string) => {
    if (sessionMode === 'agent') clearTaskWorkspace();
    chat.openSession(id);
  };

  const chooseWorkspace = async () => {
    if (!window.desktop?.chooseProjectDirectory) {
      toast.warning('选择本机工作目录需要使用桌面版');
      return;
    }
    setChoosingWorkspace(true);
    try {
      const selected = await window.desktop?.chooseProjectDirectory();
      if (selected) {
        setWorkspaceRoot(selected);
        localStorage.setItem('dasheng_workspace_root', selected);
        setAllowWorkspaceWrites(localStorage.getItem(`dasheng_full_access:${selected}`) === 'true');
      }
    } catch (error) { toast.error((error as Error).message || '选择文件夹失败'); }
    finally { setChoosingWorkspace(false); }
  };

  const startResize = (event: PointerEvent<HTMLDivElement>) => {
    resizeRef.current = { pointerId: event.pointerId, startX: event.clientX, startWidth: sidebarWidth };
    event.currentTarget.setPointerCapture(event.pointerId);
  };
  const moveResize = (event: PointerEvent<HTMLDivElement>) => {
    const start = resizeRef.current;
    if (start?.pointerId === event.pointerId) {
      const width = Math.max(210, Math.min(460, start.startWidth + event.clientX - start.startX));
      setSidebarWidth(width);
      localStorage.setItem('dasheng_sidebar_width', String(width));
    }
  };

  useEffect(() => {
    api
      .getApiKey()
      .then(setKeyStatus)
      .catch(() => setKeyStatus(null));
    api
      .listDocuments()
      .then((list) => setDocCount(list.length))
      .catch(() => setDocCount(0));
  }, []);

  const needKey = keyStatus !== null && keyStatus.required && !keyStatus.hasKey;
  const loadingWorkspace = chat.historyLoading || chat.loadedMode !== sessionMode;
  const sessionTitle = chat.sessions.find((s) => s.id === chat.activeSessionId)?.title;

  return (
    <div className="flex h-screen overflow-hidden bg-night text-ink">
      <WorkspaceNavigation view={view} showAgent={isDesktop} onSelect={selectWorkspace} />
      <SessionSidebar
        sessions={chat.loadedMode === sessionMode ? chat.sessions : []}
        activeSessionId={chat.loadedMode === sessionMode ? chat.activeSessionId : null}
        onSelect={openWorkspaceSession}
        onCreate={createWorkspaceSession}
        onDelete={chat.removeSession}
        view={view}
        width={sidebarWidth}
      />
      <div
        role="separator"
        aria-orientation="vertical"
        aria-label="调整侧边栏宽度"
        onPointerDown={startResize}
        onPointerMove={moveResize}
        onPointerUp={(event) => { if (resizeRef.current?.pointerId === event.pointerId) resizeRef.current = null; }}
        onPointerCancel={() => { resizeRef.current = null; }}
        className="group relative z-10 hidden w-1 shrink-0 cursor-col-resize touch-none bg-transparent hover:bg-gold/40 sm:block"
      ><span className="absolute inset-y-0 -left-1 -right-1" /></div>

      {/* ================= 主聊天区 ================= */}
      <section className="flex min-w-0 flex-1 flex-col">
        <ChatHeader
          user={user}
          sessionTitle={sessionTitle}
          needKey={needKey}
          docCount={docCount}
          onOpenSessions={() => chat.setSessionDrawerOpen(true)}
          onOpenKnowledge={() => setView('knowledge')}
          onOpenKey={() => setKeyDialogOpen(true)}
          onOpenSettings={() => setSettingsOpen(true)}
          onLogout={onLogout}
        />

        {view === 'knowledge' ? (
          <KnowledgePage onCountChange={setDocCount} />
        ) : (
          <>

        {/* 未配置 Key 时的引导条 */}
        {needKey && (
          <div className="flex items-center justify-between gap-3 border-b border-cinnabar/30 bg-cinnabar/10 px-4 py-2.5">
            <p className="text-xs leading-relaxed text-cinnabar-400">{t('chat.needKey')}</p>
            <button
              onClick={() => setKeyDialogOpen(true)}
              className="shrink-0 cursor-pointer rounded-lg border border-cinnabar/50 px-3 py-1.5 text-xs text-cinnabar-400 transition hover:bg-cinnabar/20"
            >
              {t('chat.goFillKey')}
            </button>
          </div>
        )}

        {/* 消息区 */}
        <main className="relative flex-1 overflow-y-auto">
          <div className="mx-auto max-w-4xl space-y-8 px-4 py-8 sm:px-6">
            {loadingWorkspace && !chat.streaming && chat.messages.length === 0 && <div className="flex min-h-48 items-center justify-center text-sm text-ink-faint">正在打开任务…</div>}
            {!loadingWorkspace && chat.messages.length === 0 && !chat.streaming && <WelcomePanel mode={agentMode ? 'agent' : 'chat'} onPick={(text) => {
              chat.send(text, undefined, agentMode ? workspaceRoot.trim() : null);
            }} />}

            <MessageList
              messages={chat.messages}
              streaming={chat.streaming}
              editingIndex={chat.editingIndex}
              editText={chat.editText}
              onEditTextChange={chat.setEditText}
              onStartEdit={(index) => {
                chat.setEditingIndex(index);
                chat.setEditText(chat.messages[index]?.content ?? '');
              }}
              onCancelEdit={() => {
                chat.setEditingIndex(null);
                chat.setEditText('');
              }}
              onSubmitEdit={chat.submitEdit}
              onRegenerate={chat.regenerate}
            />

            {chat.agentStatus && <AgentProgressPanel items={chat.toolLog} status={chat.agentStatus} />}

            {!chat.agentStatus && <ToolLogCard
              items={chat.toolLog}
              open={chat.toolOpen}
              onToggle={() => chat.setToolOpen((v) => !v)}
            />}

            {chat.toolConfirmation && (
              <div className="rounded-2xl border border-gold/50 bg-night-900 p-4">
                <div className="text-sm font-semibold text-gold">
                  {chat.toolConfirmation.name === 'project_write_file' ? 'Agent 请求修改项目文件，需要你的确认' : chat.toolConfirmation.name === 'project_run_command' ? 'Agent 请求运行项目命令，需要你的确认' : '此 MCP 工具需要你的确认'}
                </div>
                <div className="mt-2 font-mono text-xs text-ink">{chat.toolConfirmation.name}</div>
                <pre className="mt-2 max-h-40 overflow-auto whitespace-pre-wrap break-all rounded-lg bg-night-800 p-3 text-xs text-ink-faint">{JSON.stringify(chat.toolConfirmation.args, null, 2)}</pre>
                <div className="mt-3 flex gap-2">
                  <button className="rounded-lg bg-gold px-3 py-2 text-xs font-semibold text-night-950" onClick={() => chat.decideTool(true)}>允许执行</button>
                  <button className="rounded-lg border border-night-600 px-3 py-2 text-xs text-ink" onClick={() => chat.decideTool(false)}>拒绝</button>
                </div>
              </div>
            )}

            <TokenUsageBadge usage={chat.turnUsage} />

            {chat.streaming && chat.lastIsUser && !chat.agentStatus && <TypingIndicator />}

            <div ref={chat.bottomRef} />
          </div>
        </main>

        <ChatComposer
          agentMode={agentMode}
          projectName={workspaceName}
          choosingProject={choosingWorkspace}
          onChooseProject={chooseWorkspace}
          onClearProject={clearTaskWorkspace}
          allowWorkspaceWrites={allowWorkspaceWrites}
          onAllowWorkspaceWritesChange={(allowed) => {
            setAllowWorkspaceWrites(allowed);
            if (workspaceRoot) localStorage.setItem(`dasheng_full_access:${workspaceRoot}`, String(allowed));
          }}
          disabled={loadingWorkspace}
          input={chat.input}
          streaming={chat.streaming}
          onChange={chat.setInput}
          onSend={(image, attachments) => {
            chat.send(undefined, image, agentMode ? workspaceRoot.trim() : null, attachments);
          }}
          onStop={chat.stop}
          onUploaded={() => setDocCount((count) => count + 1)}
        />
          </>
        )}
      </section>

      {/* ================= 移动端会话抽屉 ================= */}
      <SessionDrawer
        open={chat.sessionDrawerOpen}
        sessions={chat.loadedMode === sessionMode ? chat.sessions : []}
        activeSessionId={chat.loadedMode === sessionMode ? chat.activeSessionId : null}
        onClose={() => chat.setSessionDrawerOpen(false)}
        onSelect={openWorkspaceSession}
        onCreate={createWorkspaceSession}
        onDelete={chat.removeSession}
      />

      {/* 「我的 Key」弹窗 */}
      {keyDialogOpen && (
        <ApiKeyDialog
          onClose={() => setKeyDialogOpen(false)}
          onSaved={(status) => {
            setKeyStatus(status);
            setKeyDialogOpen(false);
          }}
        />
      )}

      {/* 设置弹窗（外观 / 语言） */}
      {settingsOpen && <SettingsDialog onClose={() => setSettingsOpen(false)} />}
    </div>
  );
}
