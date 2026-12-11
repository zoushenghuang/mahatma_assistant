import { post, requestJson } from './client';
import type { DisplayMessage, Session } from './types';

/** 会话列表（按最近活跃排序） */
export function listSessions(mode: 'chat' | 'agent' = 'chat'): Promise<Session[]> {
  return requestJson<Session[]>(`/sessions?mode=${mode}`);
}

/** 加载某种工作区的会话列表，并在同一次请求中返回最近会话消息 */
export function listSessionsWithLatest(mode: 'chat' | 'agent'): Promise<{
  sessions: Session[];
  latestSessionId: string | null;
  latestMessages: DisplayMessage[];
}> {
  return requestJson(`/sessions?mode=${mode}&includeLatest=1`);
}

/** 新建会话 */
export function createSession(mode: 'chat' | 'agent' = 'chat'): Promise<Session> {
  return post<Session>('/sessions', { mode });
}

/** 删除会话（级联删除消息） */
export function deleteSession(id: string): Promise<{ ok: boolean }> {
  return requestJson<{ ok: boolean }>(`/sessions/${id}`, { method: 'DELETE' });
}

/** 加载会话历史（切换会话时展示） */
export function getMessages(id: string): Promise<DisplayMessage[]> {
  return requestJson<DisplayMessage[]>(`/sessions/${id}/messages`);
}
