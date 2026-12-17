import type { ToolLogItem } from '../types';

function actionLabel(item: ToolLogItem): string {
  const path = String(item.args?.path ?? '');
  if (item.name === 'project_list_files') return `正在检查目录 ${path || '项目根目录'}`;
  if (item.name === 'project_read_file') return `正在读取 ${path}`;
  if (item.name === 'project_write_file') return `正在修改 ${path}`;
  if (item.name === 'project_run_command') return `正在运行：${String(item.args?.command ?? '')}`;
  return item.name;
}

function completionLabel(item: ToolLogItem): string {
  if (item.name === 'project_write_file') return `已写入 ${String(item.args?.path ?? '文件')}`;
  if (item.name === 'project_read_file') return `已读取 ${String(item.args?.path ?? '文件')}`;
  if (item.name === 'project_list_files') return '项目目录检查完成';
  if (item.name === 'project_run_command') return '命令执行完成';
  return item.name;
}

function readableResult(item: ToolLogItem): string {
  const raw = item.error ?? item.result ?? '';
  try {
    const value = JSON.parse(raw);
    if (item.name === 'project_run_command' && value && typeof value === 'object') {
      return [
        value.exitCode !== undefined ? `退出码：${value.exitCode}` : '',
        value.stdout ? `输出：\n${value.stdout}` : '',
        value.stderr ? `错误：\n${value.stderr}` : '',
      ].filter(Boolean).join('\n\n') || '命令已完成（没有输出）';
    }
    if (item.name === 'project_list_files' && Array.isArray(value)) {
      return value.map((entry: any) => `${entry.type === 'directory' ? '📁' : '📄'} ${entry.name}`).join('\n') || '目录为空';
    }
    return JSON.stringify(value, null, 2);
  } catch {
    return raw;
  }
}

function stripTerminalColors(value: string): string {
  return value
    .replace(/\\u001b\[[0-9;]*m/gi, '')
    .replace(/\u001b\[[0-9;]*m/g, '')
    .slice(0, 1200);
}

export function AgentProgressPanel({ items, status }: { items: ToolLogItem[]; status: 'running' | 'completed' | 'failed' | null }) {
  const projectItems = items.filter((item) => item.name.startsWith('project_'));
  const hasRunning = projectItems.some((item) => item.status === 'running');
  const statusLabel = status === 'completed' ? '任务已完成' : status === 'failed' ? '任务未完成' : 'Agent 正在处理任务';

  return (
    <section className="animate-fade-in rounded-2xl border border-night-600/80 bg-night-900/75 px-4 py-3.5 shadow-sm">
      <details className="group">
        <summary className="flex cursor-pointer list-none items-center gap-2.5 [&::-webkit-details-marker]:hidden">
          <span className={`flex h-2 w-2 shrink-0 rounded-full ${status === 'running' && hasRunning ? 'animate-pulse bg-gold' : status === 'failed' ? 'bg-cinnabar' : 'bg-emerald-500'}`} />
          <span className="text-sm font-semibold text-ink">{statusLabel}</span>
          {status === 'running' && projectItems.length === 0 && <span className="truncate text-xs text-ink-faint">正在分析任务…</span>}
          <span className="ml-auto shrink-0 text-xs text-ink-faint">{projectItems.length} 个步骤 · 查看详情</span>
          <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.8" className="h-4 w-4 shrink-0 text-ink-faint transition-transform group-open:rotate-180" aria-hidden="true"><path d="m5 7.5 5 5 5-5" /></svg>
        </summary>
        <div className="mt-3 border-t border-night-700/70 pt-3">
          <ol className="space-y-2.5 border-l border-night-600 pl-4">
            {projectItems.map((item, index) => (
              <li key={`${item.name}-${index}`} className="relative text-xs">
                <span className={`absolute -left-[21px] top-1 h-2 w-2 rounded-full ${item.status === 'failed' ? 'bg-cinnabar' : item.status === 'completed' ? 'bg-emerald-500' : 'bg-gold'}`} />
                <p className={item.status === 'running' ? 'text-gold' : 'text-ink-muted'}>
                  {item.status === 'completed' ? completionLabel(item) : item.status === 'failed' ? `${actionLabel(item)} · 失败` : actionLabel(item)}
                </p>
                {(item.error || item.result) && (
                  <pre className="mt-1 max-h-36 overflow-auto whitespace-pre-wrap break-words rounded-lg bg-night-800/80 px-2.5 py-2 font-mono text-[11px] leading-relaxed text-ink-faint">
                    {stripTerminalColors(readableResult(item))}
                  </pre>
                )}
              </li>
            ))}
            {projectItems.length === 0 && <li className="text-xs text-ink-muted">正在分析任务并检查项目结构…</li>}
          </ol>
          {status === 'completed' && <p className="mt-3 text-xs text-emerald-600">Agent 已完成本次任务，结果与修改说明见上方回复。</p>}
          {status === 'failed' && <p className="mt-3 text-xs text-cinnabar-400">执行遇到错误，请查看上方错误信息和 Agent 回复。</p>}
        </div>
      </details>
    </section>
  );
}
