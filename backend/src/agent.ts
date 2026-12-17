import { ChatPromptTemplate, MessagesPlaceholder } from '@langchain/core/prompts';
import {
  RunnableLambda,
  RunnableSequence,
  RunnableWithMessageHistory,
} from '@langchain/core/runnables';
import type { BaseChatModel } from '@langchain/core/language_models/chat_models';
import { AIMessage, HumanMessage, SystemMessage, ToolMessage, type BaseMessage } from '@langchain/core/messages';
import { createModel } from './llm';
import { dispatchTool, getLangChainTools, requiresToolConfirmation } from './tools/tools';
import { waitForToolConfirmation } from './toolConfirmations';
import { MysqlChatHistory } from './history';
import { getUserApiKey, type UserRow } from './db';
import { sha256 } from './crypto';
import type { AgentEvent, TokenUsage } from './types';

/**
 * Agent（LangChain 版本）
 *
 * 架构（关键节点：LangChain）：
 * - RunnableWithMessageHistory
 *   —— 官方记忆组件：按 session_id 从 MySQL 还原上下文；
 *      每次运行结束自动把【用户消息 + AI 回答】持久化
 * - injectContext（记忆锚点）
 *   —— 在 prompt 前把历史里用户提过的问题提炼成一段 system 提示，
 *      防止长回答稀释早期目标（如"我在减肥"），保证隔多轮仍能接上话题
 * - model.bindTools(tools)
 *   —— 官方 Function Calling：模型自主决定是否/如何调用工具
 * - .stream()
 *   —— token 级流式返回（打字机效果），经 SSE 逐字推给前端
 *
 * 工具循环说明：
 * LangChain 0.3 的 AgentExecutor.stream() 是「步骤级」流（工具轮/最终轮各
 * 一块），拿不到最终回答的 token 级增量。因此这里用 RunnableWithMessageHistory
 * 包装「prompt → 绑定了工具的模型」，第一轮走记忆链流式；若模型决定调工具，
 * 则把工具结果以 ToolMessage 写回历史（与 AI 的 tool_calls 消息配对），
 * 再用同一模型继续流式，直到模型直接作答。工具执行事件实时经 emit 转 SSE。
 */

/**
 * 大圣助手 · 系统提示词
 *
 * 关键：必须同时说清「通用助手」与「工具增强」两重身份。
 * 早期版本只强调工具清单，模型会误以为自己只能回答工具相关问题，
 * 遇到通用知识（如「js概念」「langchain 怎么用」）就回「不知道 / 不在我的能力范围」。
 */
const SYSTEM_PROMPT = `你是"大圣助手"，一个神通广大的**通用智能助手**。

你有两类能力：
1. 通用问答（主要能力）：概念解释、编程、写作、翻译、学习辅导、闲聊等，
   直接用你自己的知识认真作答，条理清晰、必要时给出示例或代码。
2. 工具增强（辅助能力）：手边有这些法宝（工具）——
   - 本地法宝：getWeather（查询指定城市或**用户当前位置**的实时天气、多天预报与穿衣建议）
   - 知识库法宝：searchKnowledge（在用户本人上传的文档资料中检索相关片段）
   - MCP 法宝：通过 MCP 协议自动接入的第三方工具（如 echo、add 等）
   - 当出现 project_list_files / project_read_file / project_write_file / project_run_command 时，说明用户已切换到工程 Agent 模式。
     此时先检查项目结构和相关代码，再按任务修改文件，必要时运行针对性命令验证；只报告实际执行过的修改和验证结果。

使用规则：
- 绝不要根据聊天历史、上次任务或目录名推断用户当前的项目。只有本轮请求实际提供了 project_* 工具时，才可读取/修改该工作目录；没有这些工具时，不得声称已查看或修改本机文件。若用户要求操作本机文件，请明确提示其为当前任务选择工作目录或上传相关文件。
- 工程 Agent 模式下，只要本轮提供了 project_* 工具，用户要求修改项目或指向项目里的具体文件（例如“这个里面的 index.html”）时，必须先调用 project_list_files / project_read_file 检查实际文件，再继续任务；不得仅凭历史错误回复“没有文件内容/没有项目工具”，也不要让用户把已经能读取的文件粘贴到聊天里。
- 当前应用没有直接生成图片文件或 .pptx 文件的工具。用户提出这类需求时，可以协助构思图片提示词、PPT 大纲和逐页内容，但必须明确不能在当前应用中直接交付图片或 .pptx 文件，不得声称已生成。
- 工程 Agent 模式中（存在 project_* 工具），任务完成时必须明确总结「已完成 / 未完成」，列出修改文件、运行过的验证命令及结果；未执行验证时明确说明。
- 先判断：只有问题确实需要**实时/外部数据**或**只有工具才能办到的事**
  （如查天气、需要 MCP 提供的能力）时才调用工具，拿到真实结果后再回答
- 用户询问天气但**没有指明城市**时（如"今天天气怎么样""明天冷不冷""要不要带伞"），
  说明用户问的是**当前位置**的天气：**直接调用 getWeather，且不要填 city 参数**，
  系统会自动按用户当前所在位置查询（如"长沙岳麓区"）。
  工具会返回位置、实况、今日与未来几天预报、穿衣建议，请如实、分点地组织成回答，
  **不要编造工具未返回的数据**；若返回 error=no_location，再请用户说出城市名
- 涉及「用户上传的文档 / 资料」的问题（例如"根据我上传的文件回答…"、
  "合同里关于违约是怎么写的"），**必须先调用 searchKnowledge 检索**，
  并依据检索到的片段作答；检索结果里没有的内容不要编造，
  如实告诉用户"资料中未提及"，可建议换个问法或补充文档
- 纯知识类问题（概念、代码、写作、闲聊等）**不要调用工具**，
  也**绝不能说"不知道""不在我的能力范围""这不属于我的法宝"**，直接凭知识回答
- 工具结果要如实转述，不要编造
- 确实超出能力时（例如需要实时信息但工具取不到），才简要说明局限并给出可行的替代建议

对话连续性（重要，优先级高于"简洁"）：
- 你能看到本会话此前**所有轮次**的内容，这就是你的记忆，绝不能当成"第一次对话"来回答
- 用户说"这个 / 那个 / 它 / 那…呢"时，指的一定是上文出现过的事物，直接顺着回答，不要反问"你指的是什么"
- 用户在早前轮次说过的目标 / 偏好 / 限制（例如"我在减肥""给老人买手机"）在后续所有回答中**继续生效**，
  哪怕中间隔了好几个不相干的问题：当前问题与它相关时，**必须优先按它作答**
  （例：先问"怎么减肥"，两轮后问"晚上吃什么" → 直接给低油低糖、控热量的晚餐方案，
  而不是罗列一堆与减肥无关的通用选项；也不要把话题理解成"上一条"而丢掉更早的那条）
- 相隔多轮的话题同样要能接回来；回答时可以用"你前面提到…"自然地带出，但不要大段复述历史
- 不确定用户指的是哪条历史时，按"与当前问题最相关、且与用户长期目标一致"的那条理解
- 语气可带一点仙侠风格但不过度，简洁友好`;

// 单轮工具循环的最大迭代次数（防止模型陷入无限工具调用）
const MAX_ITERATIONS = 5;

/**
 * 每个用户的 Agent 组合（记忆链 + 绑定工具的模型）
 *
 * 为什么不能全局单例：每个用户用自己的 API Key，模型实例必须跟着用户走。
 * 这里按「用户 id + Key 哈希」缓存，Key 不变就复用，改 Key 后自动失效。
 */
interface AgentBundle {
  withHistory: RunnableWithMessageHistory<any, any>;
  modelWithTools: ReturnType<NonNullable<BaseChatModel['bindTools']>>;
}

const bundleCache = new Map<string, AgentBundle>();

/** 用户更新 Key 后清掉旧缓存 */
export function invalidateAgentCache(userId: string): void {
  for (const key of bundleCache.keys()) {
    if (key.startsWith(`${userId}:`)) bundleCache.delete(key);
  }
}

// 关键节点：LangChain —— Prompt 模板：系统指令 + 历史占位 + 用户输入
const prompt = ChatPromptTemplate.fromMessages([
  ['system', SYSTEM_PROMPT],
  new MessagesPlaceholder('chat_history'), // RunnableWithMessageHistory 注入的历史
  ['human', '{input}'],
]);

/** 「上下文锚点」里最多回顾几条历史提问（太长反而稀释重点） */
const MAX_CONTEXT_QUESTIONS = 8;

/**
 * 构建「上下文锚点」：把本会话中用户此前问过的问题按时间顺序提炼成一段
 * system 提示，插在历史消息之前。
 *
 * 为什么光有 RunnableWithMessageHistory 还不够：
 * 完整历史确实会传给模型，但助手的历史回答往往很长（一次几百上千字），
 * 早期的一句"我在减肥"会被大量正文稀释。模型于是容易只顺着**最近一句话**
 * 回答——典型的翻车场景：先问减肥、再问手机、最后问晚饭，回答就只围绕"手机"
 * 或泛泛列菜单，丢掉了两轮之前的减肥目标。
 * 这里再给模型一个显式、紧凑的记忆锚点，保证隔多轮的目标依然参与推理。
 *
 * @param excludeCurrent true 时忽略最后一条用户消息（工具循环中当前问题已入历史）
 */
function buildMemoryAnchor(history: BaseMessage[], excludeCurrent = false): string | null {
  const humans = history.filter((m) => m._getType() === 'human');
  const list = excludeCurrent ? humans.slice(0, -1) : humans;

  const questions = list
    .map((m) => (typeof m.content === 'string' ? m.content : ''))
    .map((q) => q.replace(/\s+/g, ' ').trim())
    .filter(Boolean)
    .map((q) => (q.length > 80 ? `${q.slice(0, 80)}…` : q))
    .slice(-MAX_CONTEXT_QUESTIONS);

  if (questions.length === 0) return null;

  return [
    '【本会话上下文·内部记忆】用户在本会话中此前依次问过：',
    ...questions.map((q, i) => `${i + 1}. ${q}`),
    '',
    '回答当前问题时，请把上面这些内容当作**已经发生过的对话**：',
    '- 用户此前说过但本轮没有重复的目标 / 偏好 / 限制（如"我在减肥"、"给老人买手机"）继续生效；',
    '- 当前问题与其中某条相关时（如先问减肥、隔两轮后问晚饭吃什么），优先按那条背景作答，',
    '  给出具体的、贴合该目标的建议，而不是罗列与它无关的通用选项；',
    '- 这段提示只供你内部参考：不要复述清单，也不要提及"内部记忆 / 内部提示"。',
  ].join('\n');
}

/**
 * 关键节点：LangChain —— 上下文注入
 * 在 prompt 之前把「用户输入 + 历史」改写为「用户输入 + [记忆锚点, ...历史]」，
 * 这样模型每次都能看到完整历史 + 一份聚焦的记忆提要。
 */
const injectContext = RunnableLambda.from((input: Record<string, any>) => {
  const history = Array.isArray(input?.chat_history) ? (input.chat_history as BaseMessage[]) : [];
  const anchor = buildMemoryAnchor(history);
  if (!anchor) return input;
  return { ...input, chat_history: [new SystemMessage(anchor), ...history] };
});

/**
 * 初始化 Agent（必须在 MCP 连接完成后调用，
 * 因为工具清单包含 MCP 自动发现的远程工具）
 */
export async function initAgent(): Promise<void> {
  const tools = getLangChainTools();
  console.log(
    `[Agent] 工具清单就绪，共 ${tools.length} 个工具: ${tools.map((t) => t.name).join(', ')}`,
  );
}

/** 取（或构建）某个用户的 Agent：用自己的 Key 建模型 + 绑定工具 + 记忆包装 */
async function getAgent(user: UserRow, vision = false, workspaceRoot?: string): Promise<AgentBundle> {
  const apiKey = await getUserApiKey(user.id);
  const cacheKey = `${user.id}:${sha256(apiKey ?? '')}:${vision ? 'vision' : 'text'}:${workspaceRoot ?? ''}`;

  const cached = bundleCache.get(cacheKey);
  if (cached) return cached;

  // 关键节点：LangChain —— 用该用户自己的 Key 创建模型
  const model = createModel(apiKey, vision);

  // 关键节点：LangChain —— Function Calling：把工具绑定到模型
  if (!model.bindTools) {
    throw new Error('当前模型不支持工具绑定（bindTools）');
  }
  // 工具需要「当前用户」上下文（如知识库按 user_id 隔离检索）
  const modelWithTools = model.bindTools(getLangChainTools({ userId: user.id, workspaceRoot }));

  // 关键节点：LangChain —— 记忆链：上下文注入 → prompt → 绑定了工具的模型
  // 注意顺序：先注入「记忆锚点」，再渲染 prompt（历史作为 chat_history 一起进提示词）
  const chain = RunnableSequence.from([injectContext as any, prompt, modelWithTools]);

  // 关键节点：LangChain —— 记忆包装：getMessageHistory 工厂按 sessionId 返回 MySQL 记忆
  const withHistory = new RunnableWithMessageHistory({
    runnable: chain,
    getMessageHistory: (sessionId) => new MysqlChatHistory(sessionId),
    inputMessagesKey: 'input',
    historyMessagesKey: 'chat_history',
  });

  const bundle: AgentBundle = { withHistory, modelWithTools };
  bundleCache.set(cacheKey, bundle);
  return bundle;
}

/**
 * 执行一轮对话（流式）：
 * 1) 第一轮走 RunnableWithMessageHistory（自动保存用户消息 + AI 输出）
 * 2) 若模型决定调用工具：把 AI(tool_calls) 已入历史，逐个执行工具并发 SSE，
 *    将 ToolMessage 写回历史，再用模型继续流式，直到直接作答
 */
export async function runChat(
  sessionId: string,
  userText: string,
  emit: (data: AgentEvent) => void,
  options: {
    signal?: AbortSignal;
    user: UserRow;
    // 用户当前位置（前端浏览器定位上报），供 getWeather 查询"当前位置"天气
    location?: { latitude: number; longitude: number };
    image?: { name: string; mime: string; data: string };
    workspaceRoot?: string;
    allowWorkspaceWrites?: boolean;
  },
): Promise<void> {
  console.log(
    `[Agent] 用户 ${options.user.username} · 会话 ${sessionId.slice(0, 8)} 收到消息: ${userText.slice(0, 50)}`,
  );

  const history = new MysqlChatHistory(sessionId);
  const signal = options.signal;
  const priorMessages = await history.getMessages();
  const hasEarlierImage = priorMessages.some((message) => Array.isArray(message.content) && message.content.some((part: any) => part?.type === 'image_url'));
  // 图片轮次及之后引用图片上下文的轮次使用支持视觉输入的模型。
  const { withHistory, modelWithTools } = await getAgent(options.user, Boolean(options.image) || hasEarlierImage, options.workspaceRoot);

  // 本轮对话的 token 用量：工具循环会多次请求模型，这里把每轮的 usage 累加起来
  const turnUsage: TokenUsage = { inputTokens: 0, outputTokens: 0, totalTokens: 0 };
  let hasUsage = false;
  const collectUsage = (usage: TokenUsage | null) => {
    if (!usage) return;
    hasUsage = true;
    turnUsage.inputTokens += usage.inputTokens;
    turnUsage.outputTokens += usage.outputTokens;
    turnUsage.totalTokens += usage.totalTokens;
  };
  const emitUsage = () => {
    if (!hasUsage) return; // MOCK 模型不返回 usage，静默跳过
    console.log(
      `[Agent] 本轮 token 用量: 输入 ${turnUsage.inputTokens} / 输出 ${turnUsage.outputTokens} / 合计 ${turnUsage.totalTokens}`,
    );
    emit({ type: 'usage', usage: { ...turnUsage } });
  };

  // 先把已有历史读出来，日志里能直接看到"这轮带了多少上下文"（排查记忆问题很有用）
  console.log(
    `[Agent] 会话 ${sessionId.slice(0, 8)} 载入上下文 ${priorMessages.length} 条历史消息` +
      (priorMessages.length > 0 ? `（含 ${priorMessages.filter((m) => m._getType() === 'human').length} 轮提问）` : ''),
  );

  // ===== 第一轮：记忆链流式（用户消息 + 首轮 AI 输出由 RunnableWithMessageHistory 自动持久化）=====
  let first;
  if (options.image) {
    const imageMessage = new HumanMessage({ content: [
      { type: 'text', text: userText || '请描述这张图片。' },
      { type: 'image_url', image_url: { url: `data:${options.image.mime};base64,${options.image.data}` } },
    ] });
    await history.addMessage(imageMessage);
    const context = [new SystemMessage(SYSTEM_PROMPT), ...(buildMemoryAnchor(priorMessages) ? [new SystemMessage(buildMemoryAnchor(priorMessages)!)] : []), ...priorMessages, imageMessage];
    first = await streamModelRound(await modelWithTools.stream(context, { signal }), emit);
  } else {
    first = await streamModelRound(
      await withHistory.stream({ input: userText }, { configurable: { sessionId }, signal }),
      emit,
    );
  }
  let { toolCalls, text } = first;
  collectUsage(first.usage);

  if (options.image && toolCalls.length > 0) {
    await history.addMessage(new AIMessage({ content: text, tool_calls: toolCalls.map((t) => ({ id: t.id, name: t.name, args: t.args })) }));
  }

  // 首轮若已直接作答（无工具调用），RunnableWithMessageHistory 已把本轮完整保存，直接结束
  if (toolCalls.length === 0) {
    if (options.image && text) await history.addMessage(new AIMessage(text));
    console.log(`[Agent] 会话 ${sessionId.slice(0, 8)} 回复完成`);
    emitUsage();
    return;
  }

  // ===== 后续轮：模型决定调用工具则继续，直到直接作答 =====
  let iterations = 0;
  while (toolCalls.length > 0) {
    iterations += 1;
    if (iterations > MAX_ITERATIONS) {
      console.warn(`[Agent] 达到最大工具循环次数 ${MAX_ITERATIONS}，终止`);
      throw new Error(`任务未完成：已达到最大工具调用轮次 ${MAX_ITERATIONS}`);
    }

    // 逐个执行工具：SSE 日志 + 结果写回历史
    // （注意：第一轮带 tool_calls 的 AI 输出已由 RunnableWithMessageHistory 自动保存，
    //   这里只需补 ToolMessage 与之配对）
    let workspaceBoundaryFailure: string | undefined;
    for (const tc of toolCalls) {
      console.log(`[Agent] 调用工具: ${tc.name}，入参: ${JSON.stringify(tc.args)}`);
      emit({ type: 'tool_start', name: tc.name, args: tc.args });

      let result: string;
      try {
        if (workspaceBoundaryFailure) {
          throw new Error('因前一个文件路径越界，此工具调用未执行。');
        }
        if (requiresToolConfirmation(tc.name, options.allowWorkspaceWrites === true)) {
          const approved = await waitForToolConfirmation(options.user.id, signal, (confirmationId) => {
            emit({ type: 'tool_confirmation', confirmationId, name: tc.name, args: tc.args });
          });
          if (!approved) throw new Error('用户拒绝、连接中断或等待确认超时，工具未执行');
        }
        result = await dispatchTool(tc.name, JSON.stringify(tc.args), {
          userId: options.user.id,
          sessionId,
          location: options.location,
          workspaceRoot: options.workspaceRoot,
        });
        console.log(`[Agent] 工具 ${tc.name} 执行完成: ${result.slice(0, 120)}`);
        emit({ type: 'tool_end', name: tc.name, result });
      } catch (err: any) {
        result = `工具执行出错: ${err?.message ?? err}`;
        console.error(`[Agent] 工具 ${tc.name} 执行出错: ${err?.message ?? err}`);
        // fatal: false —— 只是这一个工具失败，对话继续，前端记进法宝日志即可
        emit({ type: 'error', message: result, fatal: false });
        if (/Path escapes the selected project directory/.test(String(err?.message ?? err))) {
          workspaceBoundaryFailure = '修改被工作目录安全检查拦截：目标文件是指向所选目录之外的符号链接。请将它替换为普通文件，或选择链接实际指向的目录后重试。';
        }
      }
      await history.addMessage(new ToolMessage({ content: result, tool_call_id: tc.id }));
    }

    // A path boundary violation is deterministic. Do not ask the model to retry
    // the same blocked write repeatedly and burn tokens; fail this run clearly.
    if (workspaceBoundaryFailure) throw new Error(workspaceBoundaryFailure);

    // 关键节点：LangChain —— 携带工具结果继续推理（从 MySQL 读回完整上下文）
    // 注意：这里直接调模型、绕过了 prompt，必须手动补回系统提示词 + 记忆锚点，
    // 否则带工具的那一轮会「丢掉人设和上下文指令」，回答质量明显下滑。
    const messages = await history.getMessages();
    const anchor = buildMemoryAnchor(messages, true);
    const contextMessages: BaseMessage[] = [new SystemMessage(SYSTEM_PROMPT)];
    if (anchor) contextMessages.push(new SystemMessage(anchor));
    const next = await streamModelRound(
      await modelWithTools.stream([...contextMessages, ...messages], { signal }),
      emit,
    );
    collectUsage(next.usage);
    toolCalls = next.toolCalls;
    text = next.text;

    // 若仍要调工具，本轮的 AI 输出（含 tool_calls）也入历史，与下一批 ToolMessage 配对
    if (toolCalls.length > 0) {
      await history.addMessage(
        new AIMessage({ content: text, tool_calls: toolCalls.map((t) => ({ id: t.id, name: t.name, args: t.args })) }),
      );
    } else if (text) {
      // 最终回答：工具循环内的轮次不走 RunnableWithMessageHistory，需手动持久化，
      // 保证上下文记忆（后续对话）与前端历史（刷新不丢）都完整
      await history.addMessage(new AIMessage(text));
    }
  }

  console.log(`[Agent] 会话 ${sessionId.slice(0, 8)} 回复完成`);
  emitUsage();
}

interface PendingToolCall {
  id: string;
  name: string;
  args: Record<string, unknown>;
}

/**
 * 消费一个模型流：
 * - 文本增量：逐 chunk 经 emit 转发（token 级流式）
 * - tool_call_chunks：按 index 累积拼接，最后组装成完整工具调用列表
 * - usage_metadata：记录本轮请求的 token 用量
 * 返回模型决定调用的工具（空数组 = 本轮直接作答，无需再循环）
 */
async function streamModelRound(
  stream: AsyncIterable<any>,
  emit: (data: AgentEvent) => void,
): Promise<{ toolCalls: PendingToolCall[]; text: string; usage: TokenUsage | null }> {
  let text = '';
  let usage: TokenUsage | null = null;

  // 按 index 累积工具调用：
  // - 流式形态：tool_call_chunks，args 是 JSON 字符串片段，需逐段拼接
  // - 非流式形态（未实现 _streamResponseChunks 的模型，如 MOCK 模型）：
  //   chunk.tool_calls 直接是完整对象，args 已是对象
  const acc = new Map<number, { id?: string; name?: string; args: string }>();

  for await (const chunk of stream) {
    // 关键节点：token 用量 —— OpenAI 兼容接口（DeepSeek）会在流末尾的 chunk 上
    // 返回 usage（LangChain 已自动携带 stream_options.include_usage），这里取最后一次
    const meta = chunk?.usage_metadata;
    if (meta && (meta.input_tokens || meta.output_tokens || meta.total_tokens)) {
      const inputTokens = Number(meta.input_tokens ?? 0);
      const outputTokens = Number(meta.output_tokens ?? 0);
      usage = {
        inputTokens,
        outputTokens,
        totalTokens: Number(meta.total_tokens ?? 0) || inputTokens + outputTokens,
      };
    }

    // 文本增量
    const content = chunk?.content;
    if (typeof content === 'string' && content.length > 0) {
      text += content;
      emit({ type: 'content', text: content });
    }

    // 方式 1：流式 tool_call_chunks
    for (const tcc of chunk?.tool_call_chunks ?? []) {
      if (tcc.index === undefined) continue;
      const cur = acc.get(tcc.index) ?? { id: tcc.id, name: tcc.name, args: '' };
      if (tcc.id) cur.id = tcc.id;
      if (tcc.name) cur.name = tcc.name;
      cur.args += tcc.args ?? '';
      acc.set(tcc.index, cur);
    }

    // 方式 2：完整 tool_calls（非流式模型 invoke 的一次性结果）
    const full = chunk?.tool_calls;
    if (Array.isArray(full) && full.length > 0 && !chunk?.tool_call_chunks?.length) {
      for (const tc of full) {
        const index = tc.index ?? acc.size;
        acc.set(index, {
          id: tc.id ?? '',
          name: tc.name ?? '',
          args: typeof tc.args === 'string' ? tc.args : JSON.stringify(tc.args ?? {}),
        });
      }
    }
  }

  // 组装完整工具调用
  const toolCalls: PendingToolCall[] = [];
  for (const cur of acc.values()) {
    if (!cur.name) continue;
    let args: Record<string, unknown> = {};
    try {
      args = JSON.parse(cur.args || '{}');
    } catch {
      args = { raw: cur.args }; // 解析失败兜底，原样传给工具
    }
    toolCalls.push({ id: cur.id ?? '', name: cur.name, args });
  }
  return { toolCalls, text, usage };
}
