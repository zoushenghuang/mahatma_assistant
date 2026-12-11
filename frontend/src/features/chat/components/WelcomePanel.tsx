import { StaffLogo } from '@/components/icons';
import { useSettings } from '@/features/settings/SettingsProvider';

/** 空会话欢迎页：品牌 + 示例问题（点击直接发送） */
export function WelcomePanel({ onPick, mode = 'chat' }: { onPick: (text: string) => void; mode?: 'chat' | 'agent' }) {
  const { t } = useSettings();

  const chatExamples = [
    { label: t('chat.exampleWeatherLabel'), text: t('chat.exampleWeatherText') },
    { label: t('knowledge.entry'), text: t('knowledge.exampleText') },
    { label: t('chat.exampleEchoLabel'), text: t('chat.exampleEchoText') },
  ];
  const agentExamples = [
    { label: '从零做一个网站', text: '我想从零构建一个网站。请先了解我的目标、页面和风格要求；如果需要生成项目文件，请提醒我为这项任务选择保存目录。' },
    { label: '修改已有项目', text: '我想修复或扩展一个已有项目。我会为这项任务选择工作目录或上传相关文件，请先确认你实际能访问到的内容。' },
    { label: '分析上传资料', text: '我会上传资料，请先阅读我实际附上的文件，再按我的要求进行总结或分析。' },
    { label: '其他任务', text: '我有一个任务想请你完成。请先确认目标和交付形式；如果当前没有对应能力，请直接告诉我。' },
  ];
  const examples = mode === 'agent' ? agentExamples : chatExamples;

  return (
    <div className="animate-fade-up pt-16 text-center">
      <div className="relative mx-auto flex h-20 w-20 items-center justify-center">
        <span className="absolute inset-0 animate-pulse-ring rounded-3xl border border-gold/40" />
        <StaffLogo className="h-20 w-20 drop-shadow-glow-gold-sm" />
      </div>
      <h2 className="mt-6 font-display text-2xl font-bold text-gold-100">{mode === 'agent' ? '你想完成什么任务？' : t('chat.heroTitle')}</h2>
      <p className="mx-auto mt-2 max-w-md text-sm leading-relaxed text-ink-muted">
        {mode === 'agent' ? '任务独立进行，不会默认关联项目。需要访问本机文件时，再为当前任务选择工作目录或上传资料。' : t('chat.heroSub')}
      </p>
      <div className={`mx-auto mt-8 grid max-w-2xl gap-3 ${mode === 'agent' ? 'sm:grid-cols-2' : 'sm:grid-cols-2'}`}>
        {examples.map((ex) => (
          <button
            key={ex.text}
            onClick={() => onPick(ex.text)}
            className="group cursor-pointer rounded-2xl border border-night-600 bg-night-800/60 p-4 text-left transition hover:border-gold/50 hover:bg-night-700/50 hover:shadow-glow-gold-sm"
          >
            <span className="text-xs font-medium text-gold">{ex.label}</span>
            <span className="mt-1.5 block text-sm leading-relaxed text-ink transition group-hover:text-gold-100">
              {ex.text}
            </span>
          </button>
        ))}
      </div>
    </div>
  );
}
