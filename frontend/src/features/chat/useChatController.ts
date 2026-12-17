import { useCallback, useEffect, useRef, useState } from 'react';
import { api, type Session, type SseEvent, type TokenUsage } from '@/api';
import type { ChatAttachment } from '@/api/chat';
import { useSettings } from '@/features/settings/SettingsProvider';
import { useAutoScroll } from '@/shared/hooks/useAutoScroll';
import { useGeolocation } from '@/shared/hooks/useGeolocation';
import { friendlyClientError } from '@/shared/lib/errors';
import { toServerIndex, type ChatMsg, type ToolLogItem } from './types';

function needsCurrentLocation(text: string): boolean {
  return /天气|气温|温度|下雨|下雪|穿什么|冷不冷|热不热|带伞|降温/.test(text);
}

/**
 * 聊天页状态控制器
 *
 * 集中管理：会话列表 / 当前会话 / 消息流 / SSE 事件 / 工具日志 / 编辑态 / 定位。
 * 展示层（ChatPage 与 components/*）只负责渲染，不再散落业务逻辑。
 */
export function useChatController(mode: 'chat' | 'agent' = 'chat', workspaceRoot = '', allowWorkspaceWrites = false) {
  const { t } = useSettings();

  // ===== 会话 =====
  const [sessions, setSessions] = useState<Session[]>([]);
  const [activeSessionId, setActiveSessionId] = useState<string | null>(null);
  const [historyLoading, setHistoryLoading] = useState(true);
  const [loadedMode, setLoadedMode] = useState(mode);
  const [sessionDrawerOpen, setSessionDrawerOpen] = useState(false);

  // ===== 消息与流式状态 =====
  const [messages, setMessages] = useState<ChatMsg[]>([]);
  const [input, setInput] = useState('');
  const [streaming, setStreaming] = useState(false);
  const [toolLog, setToolLog] = useState<ToolLogItem[]>([]);
  const [toolOpen, setToolOpen] = useState(true);
  const [turnUsage, setTurnUsage] = useState<TokenUsage | null>(null);
  const [toolConfirmation, setToolConfirmation] = useState<Extract<SseEvent, { type: 'tool_confirmation' }> | null>(null);
  const [agentStatus, setAgentStatus] = useState<'running' | 'completed' | 'failed' | null>(null);
  const [editingIndex, setEditingIndex] = useState<number | null>(null);
  const [editText, setEditText] = useState('');

  const abortRef = useRef<AbortController | null>(null);
  const modeRef = useRef(mode);
  const openRequestRef = useRef(0);
  modeRef.current = mode;
  const bottomRef = useRef<HTMLDivElement>(null);
  const getLocation = useGeolocation();

  // 有新消息 / 工具日志时自动滚到底部
  useAutoScroll(bottomRef, [messages, toolLog]);

  // 卸载时中止未完成的请求
  useEffect(() => () => abortRef.current?.abort(), []);

  /** 刷新会话列表（新建/删除/对话后调用） */
  const refreshSessions = useCallback(async () => {
    try {
      const list = await api.listSessions(mode);
      if (modeRef.current === mode) setSessions(list);
    } catch (err) {
      console.error('加载会话列表失败:', err);
    }
  }, [mode]);

  /** 进入某个会话（加载历史） */
  const openSession = useCallback(async (id: string) => {
    abortRef.current?.abort();
    const requestId = ++openRequestRef.current;
    const requestedMode = modeRef.current;
    setActiveSessionId(id);
    setMessages([]);
    setHistoryLoading(true);
    setToolLog([]);
    setAgentStatus(null);
    setToolConfirmation(null);
    setTurnUsage(null);
    setEditingIndex(null);
    setStreaming(false);
    try {
      const history = await api.getMessages(id);
      if (openRequestRef.current === requestId && modeRef.current === requestedMode) setMessages(history as ChatMsg[]);
    } catch {
      if (openRequestRef.current === requestId && modeRef.current === requestedMode) setMessages([]);
    } finally {
      if (openRequestRef.current === requestId && modeRef.current === requestedMode) setHistoryLoading(false);
    }
    setSessionDrawerOpen(false);
  }, []);

  /** 新建会话 */
  const newSession = useCallback(async () => {
    abortRef.current?.abort();
    setMessages([]);
    setActiveSessionId(null);
    setHistoryLoading(true);
    setToolLog([]);
    setAgentStatus(null);
    setToolConfirmation(null);
    setTurnUsage(null);
    setEditingIndex(null);
    setStreaming(false);
    setInput('');
    try {
      const s = await api.createSession(mode);
      setActiveSessionId(s.id);
      setSessions((prev) => [s, ...prev]);
    } catch (err) {
      console.error('新建会话失败:', err);
    } finally {
      setHistoryLoading(false);
    }
    setSessionDrawerOpen(false);
  }, [mode]);

  /** 删除会话（删除当前会话时自动切换） */
  const removeSession = useCallback(
    async (id: string) => {
      if (id === activeSessionId) abortRef.current?.abort();
      try {
        await api.deleteSession(id);
      } catch {
        return;
      }
      const next = sessions.filter((s) => s.id !== id);
      setSessions(next);
      if (id === activeSessionId) {
        if (next.length > 0) {
          openSession(next[0].id); // 切到最近活跃的会话
        } else {
          setActiveSessionId(null);
          setMessages([]);
          setToolLog([]);
          setAgentStatus(null);
          setToolConfirmation(null);
          setTurnUsage(null);
          setEditingIndex(null);
          setStreaming(false);
        }
      }
    },
    [activeSessionId, sessions, openSession],
  );

  // 进入页面：加载会话列表，非空则自动进入最近会话
  useEffect(() => {
    abortRef.current?.abort();
    const requestedMode = mode;
    let cancelled = false;
    openRequestRef.current += 1;
    setActiveSessionId(null);
    (async () => {
      try {
        setHistoryLoading(true);
        setSessions([]);
        setMessages([]);
        setActiveSessionId(null);
        setInput('');
        setToolLog([]);
        setToolConfirmation(null);
        setAgentStatus(null);
        setTurnUsage(null);
        setEditingIndex(null);
        setEditText('');
        setStreaming(false);
        const result = await api.listSessionsWithLatest(mode);
        if (cancelled || modeRef.current !== requestedMode) return;
        setSessions(result.sessions);
        setActiveSessionId(result.latestSessionId);
        setMessages(result.latestMessages as ChatMsg[]);
        setLoadedMode(mode);
        setHistoryLoading(false);
      } catch (err) {
        console.error('初始化失败:', err);
        if (!cancelled) { setLoadedMode(mode); setHistoryLoading(false); }
      }
    })();
    return () => { cancelled = true; };
  }, [openSession, mode]);

  /** 处理一轮 SSE 事件（发送 / 重新生成 / 编辑重发共用） */
  const handleEvent = useCallback(
    (e: SseEvent) => {
      if (e.type === 'run_start') {
        setAgentStatus(e.agentMode ? 'running' : null);
      } else if (e.type === 'done') {
        setAgentStatus((status) => status === 'running' ? 'completed' : status);
      } else if (e.type === 'content') {
        // 更新函数必须是纯函数（StrictMode 下会被调用两次），
        // 所以不能改旧对象，要新建「最后一条消息」再替换
        setMessages((prev) => {
          const next = [...prev];
          const last = next[next.length - 1];
          if (last && last.role === 'assistant') {
            next[next.length - 1] = { ...last, content: last.content + e.text };
          } else {
            next.push({ role: 'assistant', content: e.text });
          }
          return next;
        });
      } else if (e.type === 'tool_start') {
        setToolLog((prev) => [...prev, { name: e.name, args: e.args, status: 'running' }]);
      } else if (e.type === 'tool_confirmation') {
        setToolConfirmation(e);
      } else if (e.type === 'tool_end') {
        setToolLog((prev) => {
          const next = [...prev];
          const last = next[next.length - 1];
          if (last) next[next.length - 1] = { ...last, result: e.result, status: 'completed' };
          return next;
        });
      } else if (e.type === 'usage') {
        // 整轮 token 用量（含工具循环的多轮请求），展示在法宝卡片旁
        setTurnUsage(e.usage);
      } else if (e.type === 'error') {
        // 只是某个工具失败：记进法宝日志，对话继续
        if (e.fatal === false) {
          setToolLog((prev) => {
            const next = [...prev];
            const last = next[next.length - 1];
            if (last) next[next.length - 1] = { ...last, error: e.message, status: 'failed' };
            else next.push({ name: t('chat.toolName'), error: e.message });
            return next;
          });
          return;
        }
        setAgentStatus((status) => status === 'running' ? 'failed' : status);
        // 整轮对话失败（如 API Key 无效）：作为一条助手消息展示友好文案
        setMessages((prev) => {
          const next = [...prev];
          const last = next[next.length - 1];
          if (last && last.role === 'assistant') {
            // 已流式输出一半才失败：用完整文案覆盖，避免留在半截内容
            next[next.length - 1] = {
              role: 'assistant',
              content: e.message,
              failed: true,
              local: true,
            };
          } else {
            next.push({ role: 'assistant', content: e.message, failed: true, local: true });
          }
          return next;
        });
      }
    },
    [t],
  );

  /**
   * 统一的「一轮对话」执行器：发送 / 重新生成 / 编辑重发共用
   * @param prepare 本地消息列表变更（截断 + 追加用户消息）
   * @param request 发起 SSE 请求
   */
  const streamTurn = useCallback(
    async (
      prepare: (prev: ChatMsg[]) => ChatMsg[],
      request: (signal: AbortSignal) => Promise<void>,
    ) => {
      setMessages(prepare);
      setStreaming(true);
      setToolLog([]);
      setAgentStatus(null);
      setTurnUsage(null);
      setToolOpen(true);

      const ac = new AbortController();
      abortRef.current = ac;
      try {
        await request(ac.signal);
      } catch (err) {
        if ((err as Error)?.name !== 'AbortError') {
          console.error('对话失败:', err);
          // 连接层异常也用助手消息展示，界面不再出现「系统出错」字样
          setMessages((prev) => [
            ...prev,
            { role: 'assistant', content: friendlyClientError(err, t), failed: true, local: true },
          ]);
        }
      } finally {
        setStreaming(false);
        abortRef.current = null;
        refreshSessions(); // 标题 / 排序可能变化
      }
    },
    [refreshSessions, t],
  );

  const send = async (prefill?: string, image?: { name: string; mime: string; data: string }, workspaceRoot?: string | null, attachments: ChatAttachment[] = []) => {
    let text = (prefill ?? input).trim();
    if (!text || streaming) return;
    if (attachments.length) text += `\n\n附件：${attachments.map((file) => file.name).join('、')}`;

    setInput('');
    await streamTurn(
      (prev) => [...prev, { role: 'user', content: text, ...(image ? { imageUrl: `data:${image.mime};base64,${image.data}` } : {}) }],
      async (signal) => {
        let target = activeSessionId;
        if (!target) {
          const created = await api.createSession(mode);
          if (signal.aborted) return;
          target = created.id;
          setActiveSessionId(created.id);
          setSessions((prev) => [created, ...prev]);
        }
        const location = needsCurrentLocation(text) ? await getLocation() : null;
        return api.chatSSE(target, text, location, image ?? null, attachments, workspaceRoot ?? null, allowWorkspaceWrites, handleEvent, signal);
      },
    );
  };

  /** 重新生成最后一条回答（后端会丢弃该回答及其后记录） */
  const regenerate = async () => {
    const sid = activeSessionId;
    if (!sid || streaming) return;
    // 找到最后一条「后端确有记录」的用户消息，本地先截断到它
    let lastUser = -1;
    messages.forEach((m, i) => {
      if (m.role === 'user' && !m.local) lastUser = i;
    });
    if (lastUser < 0) return;
    setEditingIndex(null);
    setEditText('');
    await streamTurn(
      (prev) => prev.slice(0, lastUser + 1),
      async (signal) => {
        const originalPrompt = messages[lastUser]?.content ?? '';
        const location = needsCurrentLocation(originalPrompt) ? await getLocation() : null;
        return api.regenerateSSE(sid, location, mode === 'agent' ? workspaceRoot : null, allowWorkspaceWrites, handleEvent, signal);
      },
    );
  };

  /** 提交编辑并重发（丢弃该条之后的全部对话） */
  const submitEdit = async (frontIndex: number) => {
    const sid = activeSessionId;
    const text = editText.trim();
    if (!sid || !text || streaming) return;
    const serverIndex = toServerIndex(messages, frontIndex);
    setEditingIndex(null);
    setEditText('');
    await streamTurn(
      (prev) => [...prev.slice(0, frontIndex), { role: 'user', content: text }],
      async (signal) => {
        const location = needsCurrentLocation(text) ? await getLocation() : null;
        return api.editMessageSSE(sid, serverIndex, text, location, mode === 'agent' ? workspaceRoot : null, allowWorkspaceWrites, handleEvent, signal);
      },
    );
  };

  /** 停止生成 */
  const stop = () => {
    abortRef.current?.abort();
    setStreaming(false);
    // 中断的回答未必已落库，标记为本地消息，避免影响后续索引计算
    setMessages((prev) => {
      const next = [...prev];
      const last = next[next.length - 1];
      if (last && last.role === 'assistant') next[next.length - 1] = { ...last, local: true };
      return next;
    });
  };

  const decideTool = async (approved: boolean) => {
    if (!toolConfirmation) return;
    const current = toolConfirmation;
    setToolConfirmation(null);
    try {
      await api.decideToolConfirmation(current.confirmationId, approved);
    } catch (err) {
      console.error('提交工具确认失败:', err);
    }
  };

  const lastIsUser = messages[messages.length - 1]?.role === 'user';

  return {
    // 会话
    sessions,
    activeSessionId,
    historyLoading,
    loadedMode,
    sessionDrawerOpen,
    setSessionDrawerOpen,
    openSession,
    newSession,
    removeSession,
    // 消息
    messages,
    input,
    setInput,
    streaming,
    toolLog,
    toolOpen,
    setToolOpen,
    turnUsage,
    toolConfirmation,
    agentStatus,
    decideTool,
    editingIndex,
    editText,
    setEditText,
    setEditingIndex,
    bottomRef,
    lastIsUser,
    // 动作
    send,
    regenerate,
    submitEdit,
    stop,
  };
}
