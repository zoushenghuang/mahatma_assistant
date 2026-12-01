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

export function AgentProgressPanel({ items, status }: { items: ToolLogItem[]; status: 'running' | 'completed' | 'failed' | null }) {
  const projectItems = items.filter((item) => item.name.startsWith('project_'));
  const hasRunning = projectItems.some((item) => item.status === 'running');

  return (
    <section className="animate-fade-in rounded-2xl border border-night-600/80 bg-night-900/75 px-4 py-3.5 shadow-sm">
      <div className="flex items-center gap-2.5">
        <span className={`flex h-2 w-2 rounded-full ${status === 'running' && hasRunning ? 'animate-pulse bg-gold' : status === 'failed' ? 'bg-cinnabar' : 'bg-emerald-500'}`} />
        <h3 className="text-sm font-semibold text-ink">{status === 'completed' ? '任务已完成' : status === 'failed' ? '任务未完成' : 'Agent 正在处理任务'}</h3>
      </div>
      <ol className="mt-3 space-y-2.5 border-l border-night-600 pl-4">
        {projectItems.map((item, index) => (
          <li key={`${item.name}-${index}`} className="relative text-xs">
            <span className={`absolute -left-[21px] top-1 h-2 w-2 rounded-full ${item.status === 'failed' ? 'bg-cinnabar' : item.status === 'completed' ? 'bg-emerald-500' : 'bg-gold'}`} />
            <p className={item.status === 'running' ? 'text-gold' : 'text-ink-muted'}>
              {item.status === 'completed' ? completionLabel(item) : item.status === 'failed' ? `${actionLabel(item)} · 失败` : actionLabel(item)}
            </p>
            {(item.error || item.result) && (
              <pre className="mt-1 max-h-24 overflow-auto whitespace-pre-wrap break-words rounded-lg bg-night-800/80 px-2.5 py-2 font-mono text-[11px] leading-relaxed text-ink-faint">
                {(item.error ?? item.result ?? '').slice(0, 1200)}
              </pre>
            )}
          </li>
        ))}
        {projectItems.length === 0 && <li className="text-xs text-ink-muted">正在分析任务并检查项目结构…</li>}
      </ol>
      {status === 'completed' && <p className="mt-3 text-xs text-emerald-600">Agent 已完成本次任务，结果与修改说明见上方回复。</p>}
      {status === 'failed' && <p className="mt-3 text-xs text-cinnabar-400">执行遇到错误，请查看上方错误信息和 Agent 回复。</p>}
    </section>
  );
}
