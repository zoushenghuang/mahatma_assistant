import { BoltIcon, BookIcon, HistoryIcon, StaffLogo } from '@/components/icons';
import type { WorkspaceView } from './SessionSidebar';

const items: { id: WorkspaceView; label: string; icon: React.ReactNode }[] = [
  { id: 'chat', label: '对话', icon: <HistoryIcon /> },
  { id: 'agent', label: 'Agent', icon: <BoltIcon className="h-4 w-4" /> },
  { id: 'knowledge', label: '知识库', icon: <BookIcon /> },
];

export function WorkspaceNavigation({
  view,
  showAgent,
  onSelect,
}: {
  view: WorkspaceView;
  showAgent: boolean;
  onSelect: (view: WorkspaceView) => void;
}) {
  return (
    <nav className="flex w-[62px] shrink-0 flex-col items-center gap-2 border-r border-night-700/60 bg-night-900/90 py-3">
      <div className="mb-3 rounded-xl bg-gold/10 p-1.5"><StaffLogo className="h-7 w-7" /></div>
      {items.filter((item) => showAgent || item.id !== 'agent').map((item) => (
        <button
          key={item.id}
          type="button"
          title={item.label}
          aria-label={item.label}
          aria-current={view === item.id ? 'page' : undefined}
          onClick={() => onSelect(item.id)}
          className={`flex h-10 w-10 items-center justify-center rounded-xl transition ${view === item.id ? 'bg-gold/15 text-gold shadow-sm' : 'text-ink-faint hover:bg-night-800 hover:text-ink'}`}
        >
          {item.icon}
        </button>
      ))}
    </nav>
  );
}
