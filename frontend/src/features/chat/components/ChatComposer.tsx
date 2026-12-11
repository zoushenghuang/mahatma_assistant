import { Input, message } from 'antd';
import { CloseIcon, SendIcon, StopIcon } from '@/components/icons';
import { useEffect, useRef, useState } from 'react';
import { api, type KnowledgeDoc } from '@/api';
import { Button } from '@/components/ui/Button';
import { useSettings } from '@/features/settings/SettingsProvider';
import { readAsBase64 } from '@/features/knowledge/utils';
import type { ChatAttachment } from '@/api/chat';

const MAX_FILE_BYTES = 8 * 1024 * 1024;
const MAX_AGENT_BYTES = 12 * 1024 * 1024;
const ACCEPTED_EXTENSIONS = new Set(['txt','md','markdown','json','csv','tsv','log','yml','yaml','xml','html','htm','js','ts','jsx','tsx','py','java','go','rs','c','cpp','h','cs','rb','php','sh','sql','css','scss','ini','conf','env','toml','pdf','docx']);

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
}: {
  input: string;
  streaming: boolean;
  onChange: (value: string) => void;
  onSend: (image?: { name: string; mime: string; data: string }, attachments?: ChatAttachment[]) => void;
  onStop: () => void;
  onUploaded?: (doc: KnowledgeDoc) => void;
  agentMode?: boolean;
  disabled?: boolean;
}) {
  const { t } = useSettings();
  const fileRef = useRef<HTMLInputElement>(null);
  const folderRef = useRef<HTMLInputElement | null>(null);
  const [uploading, setUploading] = useState(false);
  const [uploadNotice, setUploadNotice] = useState('');
  const [imagePreview, setImagePreview] = useState<{ name: string; url: string; file: File } | null>(null);
  const [agentFiles, setAgentFiles] = useState<File[]>([]);
  const busy = streaming || disabled || uploading;
  useEffect(() => () => { if (imagePreview) URL.revokeObjectURL(imagePreview.url); }, [imagePreview]);
  useEffect(() => {
    setAgentFiles([]);
    setImagePreview(null);
    setUploadNotice('');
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
        {agentMode && <input ref={(element) => { folderRef.current = element; element?.setAttribute('webkitdirectory', ''); element?.setAttribute('directory', ''); }} type="file" multiple className="hidden" onChange={(e) => uploadFiles(e.target.files, true)} />}
        <div className="rounded-3xl border border-night-600/80 bg-night-900/90 px-4 pt-3 shadow-panel transition focus-within:border-gold/60 focus-within:shadow-glow-gold-sm">
          {agentMode && (
            <div className="mb-3 flex flex-wrap items-center gap-2 border-b border-night-700/60 pb-3">
              <button type="button" disabled={busy} onClick={() => fileRef.current?.click()} className="rounded-lg border border-night-600 px-3 py-1.5 text-xs text-ink-muted transition hover:border-gold/50 hover:text-gold disabled:opacity-50">添加文件</button>
              <button type="button" disabled={busy} onClick={() => folderRef.current?.click()} className="rounded-lg border border-night-600 px-3 py-1.5 text-xs text-ink-muted transition hover:border-gold/50 hover:text-gold disabled:opacity-50">添加文件夹</button>
              {agentFiles.length > 0 && <span className="text-[11px] text-ink-faint">已选 {agentFiles.length} 个文件</span>}
              {agentFiles.length > 0 && <button type="button" onClick={() => setAgentFiles([])} className="ml-auto text-[11px] text-ink-faint hover:text-cinnabar-400">清空</button>}
              {agentFiles.length > 0 && <div className="flex w-full flex-wrap gap-1.5">{agentFiles.slice(0, 8).map((file, index) => <span key={`${file.name}-${file.lastModified}-${index}`} className="max-w-48 truncate rounded-md bg-night-800 px-2 py-1 text-[10px] text-ink-muted" title={file.webkitRelativePath || file.name}>{file.webkitRelativePath || file.name}</span>)}{agentFiles.length > 8 && <span className="px-1 py-1 text-[10px] text-ink-faint">+{agentFiles.length - 8}</span>}</div>}
            </div>
          )}
          {imagePreview && (
            <div className="mb-3 flex items-start">
              <div className="group relative h-24 w-24 overflow-hidden rounded-xl border border-night-600 bg-night-900">
                <img src={imagePreview.url} alt={imagePreview.name} className="h-full w-full object-cover" />
                <button type="button" onClick={() => setImagePreview(null)} aria-label="移除图片" className="absolute right-1 top-1 flex h-6 w-6 items-center justify-center rounded-full bg-black/70 text-white opacity-0 transition group-hover:opacity-100 focus:opacity-100">
                  <CloseIcon className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          )}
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
          <div className="flex items-center justify-between border-t border-night-700/60 pb-1 pt-2">
            {!agentMode && <button type="button" disabled={busy} onClick={() => fileRef.current?.click()} aria-label={t('chat.uploadFile')} title={t('chat.uploadFile')} className="flex h-10 w-10 items-center justify-center rounded-xl text-ink-muted transition hover:bg-gold/10 hover:text-gold disabled:opacity-50">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className="h-6 w-6" aria-hidden="true"><path d="m21.4 11.1-8.5 8.5a5.5 5.5 0 0 1-7.8-7.8l9.2-9.2a3.7 3.7 0 0 1 5.2 5.2l-9.2 9.2a1.8 1.8 0 0 1-2.6-2.6l8.5-8.5" /></svg>
            </button>}
            {streaming ? (
              <Button variant="danger" size="large" icon={<StopIcon />} aria-label={t('chat.stop')} onClick={onStop} />
            ) : (
              <Button variant="primary" htmlType="submit" size="large" icon={<SendIcon />} disabled={!input.trim() || disabled} aria-label={t('chat.send')} />
            )}
          </div>
        </div>
      </form>
      {uploadNotice && <p className="mx-auto mt-2 max-w-3xl text-xs text-emerald-600">{uploadNotice}</p>}
      {/* <p className="mx-auto mt-2 max-w-3xl text-center text-[11px] text-ink-faint">
        {t('chat.footer')}
      </p> */}
    </footer>
  );
}
