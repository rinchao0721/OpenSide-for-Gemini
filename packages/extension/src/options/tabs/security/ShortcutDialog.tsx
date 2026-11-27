import type { RecordedWorkflowStep } from '@gemini-chrome/shared';
import { M3Dialog } from '../../../components/M3Dialog';
import type { TFunction } from '../../../i18n';
import { summarizeRecordedStep } from './securityUtils';

interface ShortcutDialogProps {
  t: TFunction;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  editingShortcutId: string | null;
  command: string;
  onCommandChange: (val: string) => void;
  title: string;
  onTitleChange: (val: string) => void;
  boundDomain: string;
  onBoundDomainChange: (val: string) => void;
  prompt: string;
  onPromptChange: (val: string) => void;
  steps: RecordedWorkflowStep[];
  onClearSteps: () => void;
  onSave: () => void;
}

export function ShortcutDialog({
  t,
  open,
  onOpenChange,
  editingShortcutId,
  command,
  onCommandChange,
  title,
  onTitleChange,
  boundDomain,
  onBoundDomainChange,
  prompt,
  onPromptChange,
  steps,
  onClearSteps,
  onSave
}: ShortcutDialogProps) {
  return (
    <M3Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={
        editingShortcutId
          ? t('optionsMore.security.shortcutDialog.editTitle')
          : t('optionsMore.security.shortcutDialog.createTitle')
      }
      description={t('optionsMore.security.shortcutDialog.description')}
    >
      <div className="flex max-h-[70vh] flex-col gap-3 overflow-y-auto pr-0.5">
        <div>
          <label className="mb-1 block text-[11.5px] font-medium text-[var(--m3-text-2)]">
            {t('optionsMore.security.shortcutDialog.commandLabel')}
          </label>
          <input
            type="text"
            value={command}
            onChange={(e) => onCommandChange(e.target.value)}
            placeholder={t('optionsMore.security.shortcutDialog.commandPlaceholder')}
            className="h-9 w-full rounded-[10px] border border-transparent px-3 font-mono text-[12.5px] outline-none focus:border-[var(--m3-primary)]"
            style={{
              backgroundColor: 'var(--m3-surface)',
              color: 'var(--m3-text)'
            }}
          />
        </div>

        <div>
          <label className="mb-1 block text-[11.5px] font-medium text-[var(--m3-text-2)]">
            {t('optionsMore.security.shortcutDialog.titleLabel')}
          </label>
          <input
            type="text"
            value={title}
            onChange={(e) => onTitleChange(e.target.value)}
            placeholder={t('optionsMore.security.shortcutDialog.titlePlaceholder')}
            className="h-9 w-full rounded-[10px] border border-transparent px-3 text-[12.5px] outline-none focus:border-[var(--m3-primary)]"
            style={{
              backgroundColor: 'var(--m3-surface)',
              color: 'var(--m3-text)'
            }}
          />
        </div>

        <div>
          <label className="mb-1 block text-[11.5px] font-medium text-[var(--m3-text-2)]">
            {t('optionsMore.security.shortcutDialog.domainLabel')}
          </label>
          <input
            type="text"
            value={boundDomain}
            onChange={(e) => onBoundDomainChange(e.target.value)}
            placeholder={t('optionsMore.security.shortcutDialog.domainPlaceholder')}
            className="h-9 w-full rounded-[10px] border border-transparent px-3 font-mono text-[12.5px] outline-none focus:border-[var(--m3-primary)]"
            style={{
              backgroundColor: 'var(--m3-surface)',
              color: 'var(--m3-text)'
            }}
          />
        </div>

        <div>
          <label className="mb-1 block text-[11.5px] font-medium text-[var(--m3-text-2)]">
            {t('optionsMore.security.shortcutDialog.promptLabel')}
          </label>
          <textarea
            rows={4}
            value={prompt}
            onChange={(e) => onPromptChange(e.target.value)}
            placeholder={t('optionsMore.security.shortcutDialog.promptPlaceholder')}
            className="w-full resize-y rounded-[10px] border border-transparent p-3 text-[12.5px] outline-none focus:border-[var(--m3-primary)]"
            style={{
              backgroundColor: 'var(--m3-surface)',
              color: 'var(--m3-text)'
            }}
          />
        </div>

        {steps.length > 0 ? (
          <div
            className="flex flex-col gap-1.5 rounded-[10px] p-3"
            style={{ backgroundColor: 'var(--m3-surface)' }}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11.5px] font-semibold text-[var(--m3-text)]">
                {t('optionsMore.security.shortcutDialog.recordedStepsTitle', {
                  count: steps.length
                })}
              </span>
              <button
                type="button"
                onClick={onClearSteps}
                className="cursor-pointer border-0 bg-transparent p-0 text-[11px] font-medium text-[var(--m3-err)]"
              >
                {t('optionsMore.security.shortcutDialog.clearSteps')}
              </button>
            </div>
            <div className="flex max-h-28 flex-col gap-1 overflow-y-auto text-[11px] text-[var(--m3-text-2)]">
              {steps.map((step, idx) => (
                <div key={`${step.timestamp}-${idx}`} className="truncate font-mono">
                  {idx + 1}. {summarizeRecordedStep(step, t)}
                </div>
              ))}
            </div>
          </div>
        ) : null}

        <div className="mt-1 flex justify-end gap-2">
          <button
            type="button"
            onClick={() => onOpenChange(false)}
            className="h-9 cursor-pointer rounded-full border-0 px-4 text-[12.5px] font-medium"
            style={{
              backgroundColor: 'var(--m3-surface-high)',
              color: 'var(--m3-text)'
            }}
          >
            {t('common.action.cancel')}
          </button>
          <button
            type="button"
            onClick={onSave}
            className="h-9 cursor-pointer rounded-full border-0 px-5 text-[12.5px] font-medium"
            style={{
              backgroundColor: 'var(--m3-primary)',
              color: 'var(--m3-on-primary)'
            }}
          >
            {t('common.action.save')}
          </button>
        </div>
      </div>
    </M3Dialog>
  );
}
