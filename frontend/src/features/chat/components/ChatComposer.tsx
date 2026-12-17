import { Input, message } from 'antd';
import { ArrowUpIcon, CloseIcon, FileIcon, FolderIcon, PlusIcon, StopIcon } from '@/components/icons';
import { useEffect, useRef, useState } from 'react';
import { api, type KnowledgeDoc } from '@/api';
import { useSettings } from '@/features/settings/SettingsProvider';
import { readAsBase64 } from '@/features/knowledge/utils';
import type { ChatAttachment } from '@/api/chat';

const MAX_FILE_BYTES = 8 * 1024 * 1024;
const MAX_AGENT_BYTES = 12 * 1024 * 1024;
const ACCEPTED_EXTENSIONS = new Set(['txt','md','markdown','json','csv','tsv','log','yml','yaml','xml','html','htm','js','ts','jsx','tsx','py','java','go','rs','c','cpp','h','cs','rb','php','sh','sql','css','scss','ini','conf','env','toml','pdf','docx']);

function formatBytes(bytes: number): string {
  return bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/** 底部输入区：输入框 + 发送 / 停止 */
export function ChatComposer({
  input,
  streaming,
  onChange,
  onSend,
  onStop,
  onUploaded,
  agentMode = false,
  disabled = false,
  projectName = '',
  choosingProject = false,
  onChooseProject,
  onClearProject,
  allowWorkspaceWrites = false,
  onAllowWorkspaceWritesChange,
}: {
  input: string;
  streaming: boolean;
  onChange: (value: string) => void;
  onSend: (image?: { name: string; mime: string; data: string }, attachments?: ChatAttachment[]) => void;
  onStop: () => void;
  onUploaded?: (doc: KnowledgeDoc) => void;
  agentMode?: boolean;
  disabled?: boolean;
  projectName?: string;
  choosingProject?: boolean;
  onChooseProject?: () => void;
  onClearProject?: () => void;
  allowWorkspaceWrites?: boolean;
  onAllowWorkspaceWritesChange?: (allowed: boolean) => void;
}) {
  const { t } = useSettings();
  const fileRef = useRef<HTMLInputElement>(null);
  const folderRef = useRef<HTMLInputElement | null>(null);
  const [uploading, setUploading] = useState(false);
  const [uploadNotice, setUploadNotice] = useState('');
  const [attachmentMenuOpen, setAttachmentMenuOpen] = useState(false);
  const [parsedFiles, setParsedFiles] = useState<string[]>([]);
  const [imagePreview, setImagePreview] = useState<{ name: string; url: string; file: File } | null>(null);
  const [agentFiles, setAgentFiles] = useState<File[]>([]);
  const busy = streaming || disabled || uploading;
  useEffect(() => () => { if (imagePreview) URL.revokeObjectURL(imagePreview.url); }, [imagePreview]);
  useEffect(() => {
    setAgentFiles([]);
    setImagePreview(null);
    setUploadNotice('');
    setParsedFiles([]);
  }, [agentMode]);

  const uploadFiles = async (files: FileList | null, fromFolder = false) => {
    if (!files?.length) return;
    if (agentMode) {
      const incoming = Array.from(files);
      const folderFiles = fromFolder ? incoming.filter((file) => {
        const relative = file.webkitRelativePath.toLowerCase();
        return ACCEPTED_EXTENSIONS.has(file.name.split('.').pop()?.toLowerCase() ?? '') && !/(^|\/)(node_modules|\.git|dist|build|vendor)(\/|$)/.test(relative);
      }) : incoming;
      if (fromFolder && folderFiles.length === 0) { message.error('所选文件夹中没有可用的代码或文档文件。'); return; }
      const combined = [...agentFiles, ...folderFiles].filter((file, index, all) => all.findIndex((item) => item.name === file.name && item.size === file.size && item.lastModified === file.lastModified) === index);
      if (combined.length > 30) { message.error('一次最多附加 30 个文件。'); return; }
      const totalBytes = combined.reduce((sum, file) => sum + file.size, 0);
      if (combined.some((file) => file.size > MAX_FILE_BYTES)) { message.error('单个附件不能超过 8MB。'); return; }
      if (totalBytes > MAX_AGENT_BYTES) { message.error('Agent 附件总大小不能超过 12MB。'); return; }
      const unsupported = combined.find((file) => !ACCEPTED_EXTENSIONS.has(file.name.split('.').pop()?.toLowerCase() ?? ''));
      if (unsupported) { message.error(`暂不支持 ${unsupported.name}，请上传代码、文本、PDF 或 DOCX 文件。`); return; }
      setAgentFiles(combined);
      setUploadNotice(`已选择 ${combined.length} 个项目文件，可随任务一起发送。`);
      if (fileRef.current) fileRef.current.value = '';
      if (folderRef.current) folderRef.current.value = '';
      return;
    }
    setUploading(true);
    setUploadNotice('');
    try {
      for (const file of Array.from(files)) {
        if (file.type.startsWith('image/')) {
          if (file.size > MAX_FILE_BYTES) throw new Error(`${file.name} 超过 8MB 限制。`);
          const url = URL.createObjectURL(file);
          setImagePreview({ name: file.name, url, file });
          setUploadNotice('图片已添加，可以直接提问。');
          continue;
        }
        const ext = file.name.split('.').pop()?.toLowerCase() ?? '';
        if (!ACCEPTED_EXTENSIONS.has(ext)) throw new Error(`暂不支持 ${file.name}，请上传 PDF、DOCX 或文本类文件。`);
        if (file.size > MAX_FILE_BYTES) throw new Error(`${file.name} 超过 8MB 限制。`);
        const doc = await api.uploadDocument({ filename: file.name, mime: file.type, data: await readAsBase64(file) });
        if (doc.status !== 'ready') throw new Error(doc.error || `${file.name} 解析失败。`);
        onUploaded?.(doc);
        setParsedFiles((current) => [...current, file.name]);
        setUploadNotice(`已解析：${file.name}，现在可以提问。`);
      }
    } catch (err) {
      message.error((err as Error).message || '上传失败');
    } finally {
      setUploading(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  const submit = async () => {
    if (busy) return;
    try {
      const image = imagePreview ? { name: imagePreview.name, mime: imagePreview.file.type, data: await readAsBase64(imagePreview.file) } : undefined;
      const attachments = agentMode ? await Promise.all(agentFiles.map(async (file) => ({
        name: file.webkitRelativePath || file.name,
        mime: file.type || 'application/octet-stream',
        data: await readAsBase64(file),
      }))) : undefined;
      onSend(image, attachments);
      if (imagePreview) setImagePreview(null);
      if (agentMode) setAgentFiles([]);
      setUploadNotice('');
    } catch (err) { message.error((err as Error).message || '读取图片失败'); }
  };

  return (
    <footer className="shrink-0 px-4 pb-5 pt-3 sm:px-6">
      <form
        className="mx-auto w-full max-w-4xl"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <input ref={fileRef} type="file" multiple accept={agentMode ? '.txt,.md,.markdown,.json,.csv,.ts,.tsx,.js,.jsx,.py,.java,.go,.rs,.c,.cpp,.h,.cs,.rb,.php,.sh,.sql,.css,.scss,.yml,.yaml,.xml,.html,.htm,.log,.env,.toml,.pdf,.docx' : 'image/*,.txt,.md,.markdown,.json,.csv,.tsv,.log,.yml,.yaml,.xml,.html,.htm,.js,.ts,.jsx,.tsx,.py,.java,.go,.rs,.c,.cpp,.h,.cs,.rb,.php,.sh,.sql,.css,.scss,.ini,.conf,.env,.toml,.pdf,.docx'} className="hidden" onChange={(e) => uploadFiles(e.target.files)} />
        <input ref={(element) => { folderRef.current = element; element?.setAttribute('webkitdirectory', ''); element?.setAttribute('directory', ''); }} type="file" multiple className="hidden" onChange={(e) => uploadFiles(e.target.files, true)} />
        <div className="relative rounded-[28px] border border-night-600/80 bg-night-900/90 p-3 shadow-panel transition focus-within:border-gold/60 focus-within:shadow-glow-gold-sm sm:p-4">
          {(agentFiles.length > 0 || parsedFiles.length > 0 || imagePreview || (agentMode && projectName)) && <div className="mb-3 flex flex-wrap items-start gap-2">
            {agentMode && projectName && <div className="flex max-w-full items-center gap-2 rounded-xl border border-night-600 bg-night-800/50 p-2.5" title={projectName}>
              <FolderIcon className="h-5 w-5 shrink-0 text-gold" />
              <div className="min-w-0"><div className="max-w-64 truncate text-xs font-medium text-ink">{projectName}</div><div className="text-[10px] text-ink-faint">工作目录</div></div>
              <button type="button" disabled={busy} onClick={onClearProject} aria-label="取消关联工作目录" title="取消关联工作目录" className="ml-1 flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-ink-faint hover:bg-night-700 hover:text-cinnabar-400 disabled:opacity-50"><CloseIcon className="h-3.5 w-3.5" /></button>
            </div>}
            {agentFiles.map((file, index) => <div key={`${file.name}-${file.lastModified}-${index}`} className="flex w-56 max-w-full items-center gap-2.5 rounded-xl border border-night-600 bg-night-800/50 p-2.5" title={file.webkitRelativePath || file.name}>
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-gold/10 text-gold"><FileIcon className="h-5 w-5" /></span>
              <div className="min-w-0 flex-1"><div className="truncate text-xs font-medium text-ink">{file.name}</div><div className="truncate text-[10px] text-ink-faint">{file.webkitRelativePath ? '文件夹中的文件' : '文件'} · {formatBytes(file.size)}</div></div>
              <button type="button" onClick={() => setAgentFiles((current) => current.filter((_, fileIndex) => fileIndex !== index))} aria-label={`移除附件 ${file.name}`} className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-ink-faint hover:bg-night-700 hover:text-cinnabar-400"><CloseIcon className="h-3.5 w-3.5" /></button>
            </div>)}
            {parsedFiles.map((name, index) => <div key={`${name}-${index}`} className="flex w-56 max-w-full items-center gap-2.5 rounded-xl border border-night-600 bg-night-800/50 p-2.5" title={name}>
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-gold/10 text-gold"><FileIcon className="h-5 w-5" /></span>
              <div className="min-w-0 flex-1"><div className="truncate text-xs font-medium text-ink">{name}</div><div className="text-[10px] text-emerald-600">已解析，可提问</div></div>
            </div>)}
            {imagePreview && <div className="group relative h-[72px] w-[72px] overflow-hidden rounded-xl border border-night-600 bg-night-800" title={imagePreview.name}>
              <img src={imagePreview.url} alt={imagePreview.name} className="h-full w-full object-cover" />
              <button type="button" onClick={() => setImagePreview(null)} aria-label="移除图片" className="absolute right-1 top-1 flex h-6 w-6 items-center justify-center rounded-full bg-black/70 text-white opacity-0 transition group-hover:opacity-100 focus:opacity-100"><CloseIcon className="h-3.5 w-3.5" /></button>
            </div>}
          </div>}
          <Input.TextArea
            value={input}
            onChange={(e) => onChange(e.target.value)}
            placeholder={t('chat.inputPlaceholder')}
            disabled={busy}
            autoSize={{ minRows: 2, maxRows: 6 }}
            onPressEnter={(e) => {
              if (!e.shiftKey) {
                e.preventDefault();
                void submit();
              }
            }}
            className="!resize-none !border-0 !bg-transparent !px-1 !py-2 !shadow-none focus:!shadow-none"
          />
          {uploadNotice && <div className="px-2 pb-2 text-xs text-emerald-600">{uploadNotice}</div>}
          <div className="flex items-center justify-between border-t border-night-700/60 pt-2">
            <div className="flex items-center gap-2">
              <div className="relative">
                <button type="button" disabled={busy} onClick={() => setAttachmentMenuOpen((open) => !open)} aria-label="添加附件" title="添加附件" aria-expanded={attachmentMenuOpen} className="flex h-9 w-9 items-center justify-center rounded-full text-ink-muted transition hover:bg-night-800 hover:text-ink disabled:opacity-50"><PlusIcon className="h-5 w-5" /></button>
                {attachmentMenuOpen && <div className="absolute bottom-11 left-0 z-20 w-48 rounded-xl border border-night-600 bg-night-900 p-1.5 shadow-panel">
                  <button type="button" onClick={() => { setAttachmentMenuOpen(false); fileRef.current?.click(); }} className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-xs text-ink-muted hover:bg-night-800 hover:text-ink"><FileIcon className="h-4 w-4" />添加文件</button>
                  <button type="button" onClick={() => { setAttachmentMenuOpen(false); folderRef.current?.click(); }} className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-xs text-ink-muted hover:bg-night-800 hover:text-ink"><FolderIcon className="h-4 w-4" />添加文件夹</button>
                  {agentMode && <button type="button" onClick={() => { setAttachmentMenuOpen(false); onChooseProject?.(); }} disabled={busy || choosingProject} className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-xs text-ink-muted hover:bg-night-800 hover:text-ink disabled:opacity-50"><FolderIcon className="h-4 w-4" />{choosingProject ? '正在选择工作目录…' : projectName ? '更换工作目录' : '选择工作目录'}</button>}
                </div>}
              </div>
              {agentMode && <label title="关闭时，每次修改文件或运行命令前都会询问你" className={`flex cursor-pointer items-center gap-2 rounded-lg px-2 py-2 text-xs transition hover:bg-night-800 ${allowWorkspaceWrites ? 'text-gold' : 'text-ink-muted'} ${!projectName || busy ? 'cursor-not-allowed opacity-50' : ''}`}>
                <input type="checkbox" className="h-4 w-4 accent-amber-500" checked={allowWorkspaceWrites} disabled={!projectName || busy} onChange={(event) => onAllowWorkspaceWritesChange?.(event.target.checked)} />
                <span>允许完全访问</span>
              </label>}
            </div>
            {streaming ? (
              <button type="button" aria-label={t('chat.stop')} title={t('chat.stop')} onClick={onStop} className="flex h-11 w-11 items-center justify-center rounded-full bg-cinnabar text-white shadow-sm transition hover:brightness-110"><StopIcon className="h-4 w-4" /></button>
            ) : (
              <button type="submit" disabled={!input.trim() || disabled} aria-label={t('chat.send')} title={input.trim() ? t('chat.send') : '输入任务后发送'} className="flex h-11 w-11 items-center justify-center rounded-full bg-gold text-white shadow-sm transition hover:brightness-105 disabled:cursor-not-allowed disabled:bg-night-700 disabled:text-ink-faint disabled:shadow-none"><ArrowUpIcon className="h-5 w-5" /></button>
            )}
          </div>
        </div>
      </form>
      {/* <p className="mx-auto mt-2 max-w-3xl text-center text-[11px] text-ink-faint">
        {t('chat.footer')}
      </p> */}
    </footer>
  );
}
