import type { Session } from '@/api';
import { BoltIcon, BookIcon, HistoryIcon, PlusIcon, StaffLogo, TrashIcon } from '@/components/icons';
import { useSettings } from '@/features/settings/SettingsProvider';

export type WorkspaceView = 'chat' | 'agent' | 'knowledge';

export function SessionSidebar({
  sessions, activeSessionId, onSelect, onCreate, onDelete, view, width, projectName, onChooseProject, choosingProject, allowWorkspaceWrites, onAllowWorkspaceWritesChange,
}: {
  sessions: Session[];
  activeSessionId: string | null;
  onSelect: (id: string) => void;
  onCreate: () => void;
  onDelete: (id: string) => void;
  view: WorkspaceView;
  width: number;
  projectName: string;
  onChooseProject: () => void;
  choosingProject: boolean;
  allowWorkspaceWrites: boolean;
  onAllowWorkspaceWritesChange: (allowed: boolean) => void;
}) {
  const { t } = useSettings();
  const title = view === 'chat' ? t('chat.history') : view === 'agent' ? 'Agent 任务' : '知识库';

  return (
    <aside style={{ width }} className="hidden h-full shrink-0 flex-col border-r border-night-700/60 bg-night-900/65 sm:flex">
      <div className="flex items-center gap-3 px-4 py-5">
        <StaffLogo className="h-9 w-9 shrink-0 drop-shadow-glow-gold-sm" />
        <div className="min-w-0">
          <h1 className="truncate font-display text-base font-bold tracking-wide text-gold-100">{t('app.name')}</h1>
          <p className="truncate text-[10px] text-ink-faint">{t('app.tagline')}</p>
        </div>
      </div>

      {(view === 'chat' || view === 'agent') && (
        <>
          <div className="px-3">
            <button onClick={onCreate} className="flex w-full items-center justify-center gap-2 rounded-xl bg-gold-gradient px-3 py-2.5 text-sm font-medium text-accentInk transition hover:brightness-110 hover:shadow-glow-gold">
              <PlusIcon />{view === 'agent' ? '新建 Agent 任务' : t('chat.newSession')}
            </button>
          </div>
          {view === 'agent' && <div className="px-3 pt-4">
            <p className="mb-2 px-1 text-[10px] font-medium uppercase tracking-widest text-ink-faint">工作目录（可选）</p>
            <button type="button" onClick={onChooseProject} disabled={choosingProject} className="flex w-full items-center gap-2 rounded-xl border border-night-600 bg-night-800/70 px-3 py-2.5 text-left text-xs text-ink-muted transition hover:border-gold/40 hover:text-gold disabled:opacity-50">
              <BoltIcon className="h-4 w-4 shrink-0" />
              <span className="min-w-0 flex-1 truncate">{choosingProject ? '正在选择…' : projectName || '选择文件夹（按需）'}</span>
            </button>
            <p className="mt-2 px-1 text-[10px] leading-relaxed text-ink-faint">这是授权本机访问，不会上传整个项目；新任务不会自动沿用上一个目录。</p>
            <label className={`mt-2 flex cursor-pointer items-start gap-2 rounded-xl border px-3 py-2.5 transition ${allowWorkspaceWrites ? 'border-gold/40 bg-gold/10' : 'border-night-700/70 bg-night-900/30'}`}>
              <input type="checkbox" className="mt-0.5 accent-amber-500" checked={allowWorkspaceWrites} disabled={!projectName} onChange={(event) => onAllowWorkspaceWritesChange(event.target.checked)} />
              <span className="min-w-0">
                <span className="block text-xs font-medium text-ink">允许完全访问</span>
                <span className="mt-1 block text-[10px] leading-relaxed text-ink-faint">{allowWorkspaceWrites ? '此项目的文件修改和命令将不再逐次确认。' : '默认每次修改文件或运行命令前询问你。'}</span>
              </span>
            </label>
          </div>}
          <div className="mt-5 flex min-h-0 flex-1 flex-col px-2.5">
            <p className="px-2 pb-2 text-[10px] font-medium uppercase tracking-widest text-ink-faint">{title}</p>
            <div className="min-h-0 flex-1 space-y-1 overflow-y-auto pr-1">
              {sessions.length === 0 && <p className="px-2 py-4 text-center text-xs text-ink-faint">{view === 'agent' ? '还没有 Agent 任务' : t('chat.noSessions')}</p>}
              {sessions.map((session) => (
                <div key={session.id} onClick={() => onSelect(session.id)} className={`group flex cursor-pointer items-center gap-2 rounded-xl border px-2.5 py-2 transition ${session.id === activeSessionId ? 'border-gold/35 bg-gold/10 text-gold-100' : 'border-transparent text-ink-muted hover:border-night-600 hover:bg-night-800/60 hover:text-ink'}`}>
                  <HistoryIcon />
                  <span className="min-w-0 flex-1 truncate text-xs">{session.title}</span>
                  <button onClick={(event) => { event.stopPropagation(); onDelete(session.id); }} aria-label={t('chat.deleteSession', { title: session.title })} className="shrink-0 rounded-md p-1 text-ink-faint opacity-0 transition hover:bg-cinnabar/20 hover:text-cinnabar group-hover:opacity-100"><TrashIcon /></button>
                </div>
              ))}
            </div>
          </div>
        </>
      )}

      {view === 'knowledge' && (
        <div className="px-3">
          <p className="mb-2 px-1 text-[10px] font-medium uppercase tracking-widest text-ink-faint">{title}</p>
          <div className="flex items-center gap-2 rounded-xl border border-night-700/60 bg-night-800/50 px-3 py-2.5 text-xs text-ink-muted"><BookIcon />文档与检索管理</div>
        </div>
      )}
    </aside>
  );
}
