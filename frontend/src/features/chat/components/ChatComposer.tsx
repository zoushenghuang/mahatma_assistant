import { Input, message } from 'antd';
import { CloseIcon, SendIcon, StopIcon } from '@/components/icons';
import { useEffect, useRef, useState } from 'react';
import { api, type KnowledgeDoc } from '@/api';
import { Button } from '@/components/ui/Button';
import { useSettings } from '@/features/settings/SettingsProvider';
import { readAsBase64 } from '@/features/knowledge/utils';

const MAX_FILE_BYTES = 8 * 1024 * 1024;
const ACCEPTED_EXTENSIONS = new Set(['txt','md','markdown','json','csv','tsv','log','yml','yaml','xml','html','htm','js','ts','jsx','tsx','py','java','go','rs','c','cpp','h','cs','rb','php','sh','sql','css','scss','ini','conf','env','toml','pdf','docx']);

/** 底部输入区：输入框 + 发送 / 停止 */
export function ChatComposer({
  input,
  streaming,
  onChange,
  onSend,
  onStop,
  onUploaded,
}: {
  input: string;
  streaming: boolean;
  onChange: (value: string) => void;
  onSend: (image?: { name: string; mime: string; data: string }) => void;
  onStop: () => void;
  onUploaded?: (doc: KnowledgeDoc) => void;
}) {
  const { t } = useSettings();
  const fileRef = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);
  const [uploadNotice, setUploadNotice] = useState('');
  const [imagePreview, setImagePreview] = useState<{ name: string; url: string; file: File } | null>(null);
  useEffect(() => () => { if (imagePreview) URL.revokeObjectURL(imagePreview.url); }, [imagePreview]);

  const uploadFiles = async (files: FileList | null) => {
    if (!files?.length) return;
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
    if (!imagePreview) { onSend(); return; }
    try {
      const image = { name: imagePreview.name, mime: imagePreview.file.type, data: await readAsBase64(imagePreview.file) };
      onSend(image);
      setImagePreview(null);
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
        <input ref={fileRef} type="file" multiple accept="image/*,.txt,.md,.markdown,.json,.csv,.tsv,.log,.yml,.yaml,.xml,.html,.htm,.js,.ts,.jsx,.tsx,.py,.java,.go,.rs,.c,.cpp,.h,.cs,.rb,.php,.sh,.sql,.css,.scss,.ini,.conf,.env,.toml,.pdf,.docx" className="hidden" onChange={(e) => uploadFiles(e.target.files)} />
        <div className="rounded-3xl border border-night-600/80 bg-night-900/90 px-4 pt-3 shadow-panel transition focus-within:border-gold/60 focus-within:shadow-glow-gold-sm">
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
            disabled={streaming || uploading}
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
            <button type="button" disabled={streaming || uploading} onClick={() => fileRef.current?.click()} aria-label={t('chat.uploadFile')} title={t('chat.uploadFile')} className="flex h-10 w-10 items-center justify-center rounded-xl text-ink-muted transition hover:bg-gold/10 hover:text-gold disabled:opacity-50">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className="h-6 w-6" aria-hidden="true"><path d="m21.4 11.1-8.5 8.5a5.5 5.5 0 0 1-7.8-7.8l9.2-9.2a3.7 3.7 0 0 1 5.2 5.2l-9.2 9.2a1.8 1.8 0 0 1-2.6-2.6l8.5-8.5" /></svg>
            </button>
            {streaming ? (
              <Button variant="danger" size="large" icon={<StopIcon />} aria-label={t('chat.stop')} onClick={onStop} />
            ) : (
              <Button variant="primary" htmlType="submit" size="large" icon={<SendIcon />} disabled={!input.trim()} aria-label={t('chat.send')} />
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
