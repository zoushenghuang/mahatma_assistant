import { BaseListChatMessageHistory } from '@langchain/core/chat_history';
import {
  AIMessage,
  AIMessageChunk,
  BaseMessage,
  HumanMessage,
  SystemMessage,
  ToolMessage,
} from '@langchain/core/messages';
import { deleteMessagesBySession, getMessagesBySession, insertMessage, type MessageRow } from './db';

/**
 * 注意（关键坑）：
 * @langchain/core 0.3.x 中 AIMessageChunk 直接继承 BaseMessageChunk，
 * 并不是 AIMessage 的子类！因此判断消息类型不能只用 instanceof AIMessage，
 * 且 chunk 的 tool_calls 需要从 tool_call_chunks 组装（args 是 JSON 字符串片段）。
 */

/**
 * MySQL 持久化的消息历史（LangChain RunnableWithMessageHistory 的记忆载体）
 *
 * 继承 BaseListChatMessageHistory，把 LangChain 的 BaseMessage
 * 序列化进 messages 表：
 * - 每个会话（sessionId）对应一个 MysqlChatHistory 实例
 * - getMessages()   —— 从 MySQL 还原完整上下文（含 tool_calls / tool 消息）
 * - addMessage()    —— 每次 Agent 运行结束后自动持久化
 *
 * 关键节点：RunnableWithMessageHistory —— getMessageHistory 工厂函数
 * 返回的就是这个类的实例，session_id 区分不同会话。
 */

/** 前端展示用：只保留 user / assistant 的纯文本消息 */
export interface DisplayMessage {
  role: 'user' | 'assistant';
  content: string;
  imageUrl?: string;
}

export async function getDisplayMessages(sessionId: string): Promise<DisplayMessage[]> {
  const rows = await getMessagesBySession(sessionId);
  return rows
    .filter((m) => (m.role === 'human' || m.role === 'ai') && m.content)
    .map((m) => {
      const raw = m.content as string;
      const parts = parseParts(raw);
      const image = m.role === 'human' ? parts?.find((part: any) => part?.type === 'image_url')?.image_url : undefined;
      return {
        role: m.role === 'human' ? ('user' as const) : ('assistant' as const),
        content: textContent(raw),
        ...(typeof image === 'string' ? { imageUrl: image } : typeof image?.url === 'string' ? { imageUrl: image.url } : {}),
      };
    });
}

function parseParts(content: string): any[] | undefined {
  try { const parsed = JSON.parse(content); return Array.isArray(parsed) ? parsed : undefined; }
  catch { return undefined; }
}

function textContent(content: string): string {
  try {
    const parts = JSON.parse(content);
    if (Array.isArray(parts)) return hideAgentAttachmentContext(parts.filter((part) => part?.type === 'text').map((part) => part.text).join('\n'));
  } catch { /* ordinary text message */ }
  return hideAgentAttachmentContext(content);
}

function hideAgentAttachmentContext(content: string): string {
  return content.split('\n\n[Agent附件内容开始]')[0];
}

export class MysqlChatHistory extends BaseListChatMessageHistory {
  lc_namespace = ['dashasheng', 'history'];

  constructor(public sessionId: string) {
    super({ sessionId });
  }

  /** 还原该会话的全部消息（顺序 = 写入顺序） */
  async getMessages(): Promise<BaseMessage[]> {
    const rows = await getMessagesBySession(this.sessionId);
    return repairToolCallHistory(rows.map(rowToMessage));
  }

  /** 写入一条消息（HumanMessage / AIMessage(含 tool_calls) / ToolMessage / SystemMessage） */
  async addMessage(message: BaseMessage): Promise<void> {
    await insertMessage(messageToRow(this.sessionId, message));
  }

  /** 批量写入 */
  async addMessages(messages: BaseMessage[]): Promise<void> {
    for (const message of messages) {
      await this.addMessage(message);
    }
  }

  /** 清空该会话消息（会话本身保留） */
  async clear(): Promise<void> {
    await deleteMessagesBySession(this.sessionId);
  }
}

/**
 * A run can be interrupted after an AI tool call is persisted but before every
 * ToolMessage is written. Rebuild that transcript with explicit interrupted
 * results so OpenAI-compatible APIs never receive an invalid tool-call chain.
 */
function repairToolCallHistory(messages: BaseMessage[]): BaseMessage[] {
  const repaired: BaseMessage[] = [];
  for (let index = 0; index < messages.length; index += 1) {
    const current = messages[index];
    if (current instanceof ToolMessage) continue; // Ignore orphaned tool results.
    if (!(current instanceof AIMessage) || !current.tool_calls?.length) {
      repaired.push(current);
      continue;
    }

    const originalCalls = current.tool_calls;
    const calls = originalCalls.map((call, callIndex) => ({
      ...call,
      id: call.id || `recovered-history-${index}-${callIndex}`,
    }));
    const assistantCall = calls.every((call, callIndex) => call.id === originalCalls[callIndex]?.id)
      ? current
      : new AIMessage({ content: current.content, tool_calls: calls });
    repaired.push(assistantCall);
    const expected = new Map(calls.map((call) => [call.id, call]));
    const results = new Map<string, ToolMessage>();
    let nextIndex = index + 1;
    while (nextIndex < messages.length && messages[nextIndex] instanceof ToolMessage) {
      const result = messages[nextIndex] as ToolMessage;
      if (expected.has(result.tool_call_id) && !results.has(result.tool_call_id)) {
        results.set(result.tool_call_id, result);
      }
      nextIndex += 1;
    }

    for (const call of calls) {
      repaired.push(results.get(call.id) ?? new ToolMessage({
        content: '此工具调用在之前的运行中被中断，没有执行结果。请先重新检查项目当前状态，再决定是否重试。',
        tool_call_id: call.id,
      }));
    }
    index = nextIndex - 1;
  }
  return repaired;
}

// ============ 序列化 / 反序列化 ============

function rowToMessage(row: MessageRow): BaseMessage {
  switch (row.role) {
    case 'system':
      return new SystemMessage(row.content ?? '');
    case 'ai': {
      const toolCalls = row.toolCalls ? JSON.parse(row.toolCalls) : undefined;
      return new AIMessage({ content: row.content ?? '', tool_calls: toolCalls });
    }
    case 'tool':
      return new ToolMessage({ content: row.content ?? '', tool_call_id: row.toolCallId ?? '' });
    case 'human':
    default:
      {
        const raw = row.content ?? '';
        try {
          const parsed = JSON.parse(raw);
          return new HumanMessage({ content: Array.isArray(parsed) ? parsed : raw });
        } catch { return new HumanMessage(raw); }
      }
  }
}

function messageToRow(
  sessionId: string,
  message: BaseMessage,
): Omit<MessageRow, 'id' | 'createdAt'> {
  const content = typeof message.content === 'string' ? message.content : JSON.stringify(message.content);

  // AIMessage 与 AIMessageChunk 都要识别为 ai 角色（0.3.x 中两者非继承关系）
  if (message instanceof AIMessage || message instanceof AIMessageChunk) {
    const toolCalls = extractToolCalls(message as AIMessage | AIMessageChunk);
    return {
      sessionId,
      role: 'ai',
      content,
      toolCalls: toolCalls?.length ? JSON.stringify(toolCalls) : null,
    };
  }
  if (message instanceof ToolMessage) {
    return { sessionId, role: 'tool', content, toolCallId: message.tool_call_id };
  }
  if (message instanceof SystemMessage) {
    return { sessionId, role: 'system', content };
  }
  // HumanMessage（及其他未知类型兜底）
  return { sessionId, role: 'human', content };
}

/**
 * 提取工具调用列表（统一 AIMessage / AIMessageChunk）：
 * 优先用 tool_calls；chunk 场景下 tool_calls 可能为空，
 * 需从 tool_call_chunks 手动组装（args 是 JSON 字符串片段，逐段拼接）。
 */
function extractToolCalls(message: AIMessage | AIMessageChunk): { id: string; name: string; args: unknown }[] {
  const direct = message.tool_calls;
  if (direct && direct.length > 0) {
    return direct as { id: string; name: string; args: unknown }[];
  }
  const chunks = (message as AIMessageChunk).tool_call_chunks;
  if (!chunks || chunks.length === 0) return [];

  const acc = new Map<number, { id?: string; name?: string; args: string }>();
  for (const c of chunks) {
    if (c.index === undefined) continue;
    const cur = acc.get(c.index) ?? { id: c.id, name: c.name, args: '' };
    if (c.id) cur.id = c.id;
    if (c.name) cur.name = c.name;
    cur.args += c.args ?? '';
    acc.set(c.index, cur);
  }
  return [...acc.values()].map((v) => {
    let args: unknown = {};
    try {
      args = JSON.parse(v.args || '{}');
    } catch {
      args = { raw: v.args };
    }
    return { id: v.id ?? '', name: v.name ?? '', args };
  });
}
