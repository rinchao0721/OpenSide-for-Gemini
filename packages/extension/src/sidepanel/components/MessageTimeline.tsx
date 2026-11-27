import { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  ChevronDown,
  Copy,
  FileText,
  Settings,
  ShieldAlert,
  Sparkles,
  Table,
  Wrench
} from 'lucide-react';
import type {
  ChatMessage,
  ExternalMcpPermissionItem,
  PermissionDecision,
  PermissionRequest,
  PlanApprovalState,
  ToolCallRecord
} from '@gemini-chrome/shared';
import { GeminiLogo } from '../../components/GeminiLogo';
import { useT, type TFunction } from '../../i18n';

interface MessageTimelineProps {
  messages: ChatMessage[];
  credentialGuideMessageIds?: string[];
  needsModelSetup?: boolean;
  setupHint?: string;
  externalPermissions?: ExternalMcpPermissionItem[];
  onPlanDecision: (messageId: string, state: PlanApprovalState) => void;
  onPermissionDecision: (messageId: string, decision: PermissionDecision) => void;
  onExternalPermissionDecision?: (
    requestId: string,
    decision: PermissionDecision
  ) => void;
  onFocusComposerForAdjust: () => void;
  onApplySuggestion?: (prompt: string) => void;
  onOpenOptions?: () => void;
}

function StatusTag({
  tone,
  children
}: {
  tone: 'primary' | 'ok' | 'warn' | 'err' | 'neutral';
  children: string;
}) {
  const styles: Record<typeof tone, { bg: string; color: string }> = {
    primary: {
      bg: 'var(--m3-primary-container)',
      color: 'var(--m3-on-primary-container)'
    },
    ok: { bg: 'var(--m3-ok-bg)', color: 'var(--m3-ok)' },
    warn: { bg: 'var(--m3-warn-bg)', color: 'var(--m3-warn)' },
    err: { bg: 'var(--m3-err-bg)', color: 'var(--m3-err)' },
    neutral: { bg: 'var(--m3-surface-high)', color: 'var(--m3-text-2)' }
  };

  return (
    <span
      className="shrink-0 whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-medium"
      style={{ backgroundColor: styles[tone].bg, color: styles[tone].color }}
    >
      {children}
    </span>
  );
}

function ThinkingBlock({
  durationLabel,
  steps
}: NonNullable<ChatMessage['thinking']>) {
  const { t } = useT();
  const [open, setOpen] = useState(false);

  return (
    <div
      className="overflow-hidden rounded-[16px]"
      style={{ backgroundColor: 'var(--m3-surface)' }}
    >
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="flex w-full cursor-pointer items-center justify-between gap-2 border-0 bg-transparent px-3 py-2.5 text-left text-[12.5px] transition-colors hover:bg-[var(--m3-surface-high)]"
      >
        <span className="flex min-w-0 items-center gap-2">
          <Sparkles size={16} className="shrink-0 text-[var(--m3-primary)]" />
          <span className="truncate font-medium text-[var(--m3-text)]">
            {t('sidepanel.timeline.thinkingTitle')}
          </span>
          <StatusTag tone="neutral">{durationLabel}</StatusTag>
        </span>
        <ChevronDown
          size={16}
          className="shrink-0 text-[var(--m3-text-2)] transition-transform duration-200"
          style={{ transform: open ? 'rotate(180deg)' : 'rotate(0deg)' }}
        />
      </button>
      <div className="tl-body-wrap" data-open={open}>
        <div className="tl-body-inner">
          <div
            className="space-y-1.5 px-3 py-2.5 text-[11.5px] leading-relaxed text-[var(--m3-text-2)]"
            style={{ borderTop: '1px solid var(--m3-outline)' }}
          >
            {steps.map((step, index) => (
              <div key={index}>
                {index + 1}. {step}
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

function getToolStatusMeta(
  status: ToolCallRecord['status'],
  t: TFunction
): {
  tone: 'primary' | 'ok' | 'warn' | 'err' | 'neutral';
  label: string;
} {
  switch (status) {
    case 'success':
      return { tone: 'ok', label: t('sidepanel.timeline.toolStatus.success') };
    case 'running':
      return { tone: 'primary', label: t('sidepanel.timeline.toolStatus.running') };
    case 'waiting_permission':
      return {
        tone: 'warn',
        label: t('sidepanel.timeline.toolStatus.waitingPermission')
      };
    case 'denied':
      return { tone: 'err', label: t('sidepanel.timeline.toolStatus.denied') };
    case 'error':
      return { tone: 'err', label: t('sidepanel.timeline.toolStatus.error') };
    default:
      return { tone: 'neutral', label: t('sidepanel.timeline.toolStatus.pending') };
  }
}

function ToolTimelineBlock({ toolCalls }: { toolCalls: ToolCallRecord[] }) {
  const { t } = useT();
  const hasActive = toolCalls.some(
    (tc) => tc.status === 'running' || tc.status === 'waiting_permission'
  );
  const [open, setOpen] = useState(hasActive);

  useEffect(() => {
    if (hasActive) {
      setOpen(true);
    }
  }, [hasActive]);

  const anyDenied = toolCalls.some(
    (tc) => tc.status === 'denied' || tc.status === 'error'
  );
  const summaryTone = hasActive ? 'primary' : anyDenied ? 'err' : 'ok';
  const summaryLabel = hasActive
    ? t('sidepanel.timeline.toolSummaryRunning')
    : anyDenied
      ? t('sidepanel.timeline.toolSummaryDenied')
      : t('sidepanel.timeline.toolSummaryDone');

  return (
    <div
      className="overflow-hidden rounded-[16px]"
      style={{ backgroundColor: 'var(--m3-surface)' }}
    >
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="flex w-full cursor-pointer items-center justify-between gap-2 border-0 bg-transparent px-3 py-2.5 text-left text-[12.5px] transition-colors hover:bg-[var(--m3-surface-high)]"
      >
        <span className="flex min-w-0 items-center gap-2">
          <Wrench size={16} className="shrink-0 text-[var(--m3-primary)]" />
          <span className="truncate font-medium text-[var(--m3-text)]">
            {t('sidepanel.timeline.toolTimelineTitle', {
              count: toolCalls.length
            })}
          </span>
          <StatusTag tone={summaryTone}>{summaryLabel}</StatusTag>
        </span>
        <ChevronDown
          size={16}
          className="shrink-0 text-[var(--m3-text-2)] transition-transform duration-200"
          style={{ transform: open ? 'rotate(180deg)' : 'rotate(0deg)' }}
        />
      </button>

      <div className="tl-body-wrap" data-open={open}>
        <div className="tl-body-inner">
          <div
            className="divide-y px-3 py-2.5"
            style={{
              borderTop: '1px solid var(--m3-outline)',
              borderColor: 'var(--m3-outline)'
            }}
          >
            {toolCalls.map((tc) => {
              const meta = getToolStatusMeta(tc.status, t);
              return (
                <div
                  key={tc.id}
                  className="flex flex-col gap-1.5 py-2 first:pt-0 last:pb-0"
                >
                  <div className="flex items-center justify-between gap-2 font-mono text-[11.5px] text-[var(--m3-text)]">
                    <span className="truncate font-medium">
                      {tc.label}
                      {tc.modelTag ? ` · ${tc.modelTag}` : ''}
                    </span>
                    <StatusTag tone={meta.tone}>
                      {tc.durationMs ? `${tc.durationMs}ms` : meta.label}
                    </StatusTag>
                  </div>
                  <div className="text-[11.5px] text-[var(--m3-text-2)]">
                    {tc.summary}
                  </div>
                  {tc.inputPreview ? (
                    <div
                      className="rounded-[10px] px-2.5 py-1.5 font-mono text-[11px] break-words text-[var(--m3-text-3)]"
                      style={{ backgroundColor: 'var(--m3-surface-low)' }}
                    >
                      {t('sidepanel.timeline.toolParamsPrefix')}
                      {tc.inputPreview}
                    </div>
                  ) : null}
                  {tc.outputPreview ? (
                    <div
                      className="rounded-[10px] px-2.5 py-1.5 font-mono text-[11px] break-words text-[var(--m3-text-2)]"
                      style={{ backgroundColor: 'var(--m3-bg)' }}
                    >
                      {tc.outputPreview}
                    </div>
                  ) : null}
                  {tc.batchSteps && tc.batchSteps.length > 0 ? (
                    <div
                      className="rounded-[10px] px-2.5 py-1.5 font-mono text-[11px] text-[var(--m3-text-2)]"
                      style={{ backgroundColor: 'var(--m3-bg)' }}
                    >
                      {tc.batchSteps.join(' → ')}
                    </div>
                  ) : null}
                  {tc.screenshotDataUrl ? (
                    tc.screenshotDataUrl.startsWith('data:') ? (
                      <div
                        className="overflow-hidden rounded-[10px] p-1"
                        style={{ backgroundColor: 'var(--m3-bg)' }}
                      >
                        <img
                          src={tc.screenshotDataUrl}
                          alt={t('sidepanel.timeline.screenshotAlt')}
                          className="block max-h-28 w-full rounded object-contain"
                        />
                      </div>
                    ) : (
                      <div className="px-1 text-[11px] text-[var(--m3-text-3)]">
                        {tc.screenshotDataUrl}
                      </div>
                    )
                  ) : null}
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}

function CodeBlockView({ lang, code }: { lang: string; code: string }) {
  const { t } = useT();
  const [copied, setCopied] = useState(false);

  const handleCopy = () => {
    navigator.clipboard?.writeText(code).catch(() => {});
    setCopied(true);
    setTimeout(() => setCopied(false), 1400);
  };

  return (
    <div
      className="overflow-hidden rounded-[12px]"
      style={{ backgroundColor: 'var(--m3-surface-low)' }}
    >
      <div
        className="flex items-center justify-between px-3 py-1.5 font-mono text-[11px] text-[var(--m3-text-3)]"
        style={{ backgroundColor: 'var(--m3-surface)' }}
      >
        <span>{lang}</span>
        <button
          type="button"
          onClick={handleCopy}
          className="inline-flex cursor-pointer items-center gap-1 border-0 bg-transparent p-0 text-[11px] font-medium text-[var(--m3-primary)]"
        >
          {copied ? <Check size={12} /> : <Copy size={12} />}
          <span>{copied ? t('common.action.copied') : t('common.action.copy')}</span>
        </button>
      </div>
      <pre className="m-0 overflow-x-auto px-3 py-2 font-mono text-[11.5px] leading-relaxed text-[var(--m3-text)]">
        <code>{code}</code>
      </pre>
    </div>
  );
}

function PermissionRequestCard({
  actorLabel,
  permissionRequest,
  onDecision
}: {
  actorLabel: string;
  permissionRequest: PermissionRequest;
  onDecision: (decision: PermissionDecision) => void;
}) {
  const { t } = useT();
  return (
    <div
      className="flex flex-col gap-2.5 rounded-[16px] p-3"
      style={{ backgroundColor: 'var(--m3-warn-bg)' }}
    >
      <div
        className="flex items-center gap-1.5 text-[12.5px] font-semibold"
        style={{ color: 'var(--m3-warn)' }}
      >
        <ShieldAlert size={16} className="shrink-0" />
        <span>
          {permissionRequest.actionLabel}：{permissionRequest.domain}
        </span>
      </div>
      <div className="text-[12px] leading-relaxed text-[var(--m3-text)]">
        {actorLabel} {t('sidepanel.timeline.permissionPromptPrefix')}
        <span
          className="rounded px-1.5 py-0.5 font-mono text-[11.5px]"
          style={{
            backgroundColor: 'var(--m3-bg)',
            color: 'var(--m3-primary)'
          }}
        >
          {permissionRequest.targetLabel}
        </span>
        {t('sidepanel.timeline.permissionPromptSuffix')}
      </div>
      {permissionRequest.status === 'pending' ? (
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => onDecision('allow_once')}
            className="inline-flex h-9 cursor-pointer items-center rounded-full border-0 px-3.5 text-[12px] font-medium"
            style={{
              backgroundColor: 'var(--m3-primary)',
              color: 'var(--m3-on-primary)'
            }}
          >
            {t('sidepanel.timeline.permissionAllowOnce')}
          </button>
          <button
            type="button"
            onClick={() => onDecision('allow_domain')}
            className="inline-flex h-9 cursor-pointer items-center rounded-full border-0 px-3.5 text-[12px] font-medium"
            style={{
              backgroundColor: 'var(--m3-primary-container)',
              color: 'var(--m3-on-primary-container)'
            }}
          >
            {t('sidepanel.timeline.permissionAllowDomain')}
          </button>
          <button
            type="button"
            onClick={() => onDecision('deny')}
            className="inline-flex h-9 cursor-pointer items-center rounded-full border-0 px-3.5 text-[12px] font-medium"
            style={{
              backgroundColor: 'var(--m3-err-bg)',
              color: 'var(--m3-err)'
            }}
          >
            {t('sidepanel.timeline.permissionDeny')}
          </button>
        </div>
      ) : (
        <div>
          <StatusTag tone={permissionRequest.status === 'deny' ? 'err' : 'ok'}>
            {permissionRequest.status === 'allow_once'
              ? t('sidepanel.timeline.permissionDoneOnce')
              : permissionRequest.status === 'allow_domain'
                ? t('sidepanel.timeline.permissionDoneDomain')
                : t('sidepanel.timeline.permissionDoneDeny')}
          </StatusTag>
        </div>
      )}
    </div>
  );
}

export function MessageTimeline({
  messages,
  credentialGuideMessageIds = [],
  needsModelSetup = false,
  setupHint,
  externalPermissions = [],
  onPlanDecision,
  onPermissionDecision,
  onExternalPermissionDecision,
  onFocusComposerForAdjust,
  onApplySuggestion,
  onOpenOptions
}: MessageTimelineProps) {
  const { t } = useT();
  const endRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [messages, externalPermissions]);

  const emptySuggestions = [
    {
      key: 'summarize',
      icon: FileText,
      label: t('sidepanel.empty.suggestions.summarizeLabel'),
      prompt: t('sidepanel.empty.suggestions.summarizePrompt')
    },
    {
      key: 'extract',
      icon: Table,
      label: t('sidepanel.empty.suggestions.extractLabel'),
      prompt: t('sidepanel.empty.suggestions.extractPrompt')
    },
    {
      key: 'errors',
      icon: AlertTriangle,
      label: t('sidepanel.empty.suggestions.errorsLabel'),
      prompt: t('sidepanel.empty.suggestions.errorsPrompt')
    }
  ];

  if (messages.length === 0 && externalPermissions.length === 0) {
    return (
      <div className="flex min-h-0 flex-1 flex-col items-center justify-center overflow-y-auto px-4 py-6">
        <div className="flex w-full max-w-[340px] flex-col items-center gap-2.5 text-center">
          <GeminiLogo variant="tile" size={48} />

          <div className="mt-0.5">
            <h2 className="m-0 text-[16px] font-semibold text-[var(--m3-text)]">
              {t('sidepanel.empty.title')}
            </h2>
            <p className="mt-1 mb-0 text-[12.5px] leading-relaxed text-[var(--m3-text-2)]">
              {t('sidepanel.empty.subtitle')}
            </p>
          </div>

          {needsModelSetup && onOpenOptions ? (
            <div
              className="mt-1 flex w-full items-center justify-between gap-2.5 rounded-[16px] px-3.5 py-2.5 text-left"
              style={{
                backgroundColor: 'var(--m3-warn-bg)',
                color: 'var(--m3-warn)'
              }}
            >
              <span className="min-w-0 flex-1 text-[11.5px] leading-relaxed">
                {setupHint || t('sidepanel.empty.setupHintFallback')}
              </span>
              <button
                type="button"
                onClick={onOpenOptions}
                className="inline-flex h-9 shrink-0 cursor-pointer items-center gap-1.5 rounded-full border-0 px-3.5 text-[12px] font-medium"
                style={{
                  backgroundColor: 'var(--m3-primary)',
                  color: 'var(--m3-on-primary)'
                }}
              >
                <Settings size={14} />
                <span>{t('sidepanel.empty.goToSetup')}</span>
              </button>
            </div>
          ) : null}

          {onApplySuggestion ? (
            <div className="mt-1.5 flex w-full flex-col gap-1.5 text-left">
              {emptySuggestions.map((item) => {
                const Icon = item.icon;
                return (
                  <button
                    key={item.key}
                    type="button"
                    onClick={() => onApplySuggestion(item.prompt)}
                    className="flex w-full cursor-pointer items-center gap-2.5 rounded-[14px] border-0 px-3 py-2.5 text-left transition-colors hover:bg-[var(--m3-surface)]"
                    style={{
                      backgroundColor: 'var(--m3-surface-low)',
                      color: 'var(--m3-text)'
                    }}
                  >
                    <Icon
                      size={18}
                      className="shrink-0 text-[var(--m3-primary)]"
                    />
                    <span className="text-[12.5px] font-medium">{item.label}</span>
                  </button>
                );
              })}
            </div>
          ) : null}
        </div>
      </div>
    );
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2.5 overflow-y-auto px-3 py-2.5">
      {messages.map((msg) => {
        if (msg.role === 'user') {
          return (
            <div key={msg.id} className="msg-enter flex flex-col items-end gap-1">
              {msg.attachments && msg.attachments.length > 0 ? (
                <div className="flex flex-wrap justify-end gap-1">
                  {msg.attachments.map((att) => (
                    <span
                      key={att.id}
                      className="rounded-full px-2.5 py-0.5 text-[11px] text-[var(--m3-text-2)]"
                      style={{ backgroundColor: 'var(--m3-surface-high)' }}
                    >
                      {att.name}
                    </span>
                  ))}
                </div>
              ) : null}
              <div
                className="max-w-[88%] break-words rounded-[18px] rounded-br-sm px-3.5 py-2 text-[12.5px] leading-relaxed text-[var(--m3-text)]"
                style={{ backgroundColor: 'var(--m3-surface)' }}
              >
                {msg.text}
              </div>
            </div>
          );
        }

        const lines = msg.text
          ? msg.text.split('\n').filter((line) => line.trim().length > 0)
          : [];
        const showOpenOptions = credentialGuideMessageIds.includes(msg.id);

        return (
          <div key={msg.id} className="msg-enter flex flex-col gap-2">
            {msg.thinking ? (
              <ThinkingBlock
                durationLabel={msg.thinking.durationLabel}
                steps={msg.thinking.steps}
              />
            ) : null}

            {msg.plan ? (
              <div
                className="flex flex-col gap-2.5 rounded-[16px] p-3"
                style={{ backgroundColor: 'var(--m3-surface-low)' }}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[12.5px] font-semibold text-[var(--m3-text)]">
                    {t('sidepanel.timeline.planTitle')}
                  </span>
                  <StatusTag
                    tone={
                      msg.plan.state === 'approved'
                        ? 'ok'
                        : msg.plan.state === 'rejected'
                          ? 'warn'
                          : 'neutral'
                    }
                  >
                    {msg.plan.state === 'approved'
                      ? t('sidepanel.timeline.planApproved')
                      : msg.plan.state === 'rejected'
                        ? t('sidepanel.timeline.planRejected')
                        : t('sidepanel.timeline.planPending')}
                  </StatusTag>
                </div>
                <ol className="m-0 list-decimal space-y-1 pl-4 text-[12px] leading-relaxed text-[var(--m3-text-2)]">
                  {msg.plan.steps.map((step) => (
                    <li
                      key={step.id}
                      style={{
                        color:
                          step.status === 'active'
                            ? 'var(--m3-primary)'
                            : undefined,
                        fontWeight: step.status === 'active' ? 500 : undefined
                      }}
                    >
                      {step.title}
                    </li>
                  ))}
                </ol>
                {msg.plan.state === 'pending' ? (
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => onPlanDecision(msg.id, 'approved')}
                      className="inline-flex h-9 cursor-pointer items-center rounded-full border-0 px-4 text-[12px] font-medium transition-opacity hover:opacity-90"
                      style={{
                        backgroundColor: 'var(--m3-primary)',
                        color: 'var(--m3-on-primary)'
                      }}
                    >
                      {t('sidepanel.timeline.planApproveBtn')}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        onPlanDecision(msg.id, 'rejected');
                        onFocusComposerForAdjust();
                      }}
                      className="inline-flex h-9 cursor-pointer items-center rounded-full border-0 px-4 text-[12px] font-medium transition-colors hover:bg-[var(--m3-surface-highest)]"
                      style={{
                        backgroundColor: 'var(--m3-surface-high)',
                        color: 'var(--m3-text)'
                      }}
                    >
                      {t('sidepanel.timeline.planAdjustBtn')}
                    </button>
                  </div>
                ) : null}
              </div>
            ) : null}

            {msg.toolCalls && msg.toolCalls.length > 0 ? (
              <ToolTimelineBlock toolCalls={msg.toolCalls} />
            ) : null}

            {msg.permissionRequest ? (
              <PermissionRequestCard
                actorLabel={t('common.appName')}
                permissionRequest={msg.permissionRequest}
                onDecision={(decision) => onPermissionDecision(msg.id, decision)}
              />
            ) : null}

            {lines.length > 0 ? (
              <div className="flex flex-col gap-1.5 text-[12.5px] leading-relaxed text-[var(--m3-text)]">
                {lines.map((line, idx) =>
                  line.startsWith('- ') ? (
                    <div key={idx} className="flex gap-1.5 pl-1">
                      <span className="text-[var(--m3-primary)]">•</span>
                      <span>{line.slice(2)}</span>
                    </div>
                  ) : (
                    <p key={idx} className="m-0 break-words">
                      {line}
                    </p>
                  )
                )}
              </div>
            ) : null}

            {showOpenOptions && onOpenOptions ? (
              <div>
                <button
                  type="button"
                  onClick={onOpenOptions}
                  className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-full border-0 px-4 text-[12px] font-medium transition-opacity hover:opacity-90"
                  style={{
                    backgroundColor: 'var(--m3-primary-container)',
                    color: 'var(--m3-on-primary-container)'
                  }}
                >
                  <Settings size={14} />
                  <span>{t('sidepanel.timeline.openOptions')}</span>
                </button>
              </div>
            ) : null}

            {msg.codeBlock ? (
              <CodeBlockView lang={msg.codeBlock.lang} code={msg.codeBlock.code} />
            ) : null}
          </div>
        );
      })}
      {externalPermissions.map((item) => (
        <div
          key={item.requestId}
          className="flex flex-col gap-1.5 rounded-2xl px-3.5 py-2.5"
          style={{ backgroundColor: 'var(--m3-surface-low)' }}
        >
          <PermissionRequestCard
            actorLabel={t('sidepanel.timeline.externalClientActor', {
              name: item.clientName
            })}
            permissionRequest={{
              ...item.permissionRequest,
              status: item.status
            }}
            onDecision={(decision) =>
              onExternalPermissionDecision?.(item.requestId, decision)
            }
          />
        </div>
      ))}
      <div ref={endRef} />
    </div>
  );
}
