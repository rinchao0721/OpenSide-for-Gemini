import { useEffect, useRef, useState } from 'react';
import {
  Check,
  ChevronDown,
  Copy,
  Settings,
  ShieldAlert,
  Sparkles,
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

const EMPTY_STATE_SUGGESTIONS = [
  {
    label: '总结当前网页重点',
    prompt: '请读取当前网页主体内容，并提炼 3-5 条核心结论。'
  },
  {
    label: '提取结构化数据表',
    prompt: '请提取当前页面中的核心列表或表格字段，并以 Markdown 表格输出。'
  },
  {
    label: '检查页面报错与异常',
    prompt: '请读取当前标签页的控制台日志与异常请求，分析可能原因。'
  }
];

interface MessageTimelineProps {
  messages: ChatMessage[];
  credentialGuideMessageIds?: string[];
  activeModelLabel?: string;
  activeProviderName?: string;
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
      className="shrink-0 whitespace-nowrap rounded-full px-2 py-0.5 text-[10px] font-medium"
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
  const [open, setOpen] = useState(false);

  return (
    <div
      className="overflow-hidden rounded-xl"
      style={{ backgroundColor: 'var(--m3-surface)' }}
    >
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="flex w-full cursor-pointer items-center justify-between gap-2 border-0 bg-transparent px-2.5 py-2 text-left text-[11.5px] transition-colors hover:bg-[var(--m3-surface-high)]"
      >
        <span className="flex min-w-0 items-center gap-1.5">
          <Sparkles size={13} className="shrink-0 text-[var(--m3-primary)]" />
          <span className="truncate font-medium text-[var(--m3-text)]">
            Thinking · 内部推理过程
          </span>
          <StatusTag tone="neutral">{durationLabel}</StatusTag>
        </span>
        <ChevronDown
          size={13}
          className="shrink-0 text-[var(--m3-text-2)] transition-transform duration-200"
          style={{ transform: open ? 'rotate(180deg)' : 'rotate(0deg)' }}
        />
      </button>
      <div className="tl-body-wrap" data-open={open}>
        <div className="tl-body-inner">
          <div
            className="space-y-1 px-2.5 py-2 text-[11px] leading-relaxed text-[var(--m3-text-2)]"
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

function getToolStatusMeta(status: ToolCallRecord['status']): {
  tone: 'primary' | 'ok' | 'warn' | 'err' | 'neutral';
  label: string;
} {
  switch (status) {
    case 'success':
      return { tone: 'ok', label: '已完成' };
    case 'running':
      return { tone: 'primary', label: '执行中' };
    case 'waiting_permission':
      return { tone: 'warn', label: '等待授权' };
    case 'denied':
    case 'error':
      return { tone: 'err', label: status === 'denied' ? '已中止' : '失败' };
    default:
      return { tone: 'neutral', label: '排队中' };
  }
}

function ToolTimelineBlock({ toolCalls }: { toolCalls: ToolCallRecord[] }) {
  const hasActive = toolCalls.some(
    (t) => t.status === 'running' || t.status === 'waiting_permission'
  );
  const [open, setOpen] = useState(hasActive);

  useEffect(() => {
    if (hasActive) {
      setOpen(true);
    }
  }, [hasActive]);

  const anyDenied = toolCalls.some((t) => t.status === 'denied' || t.status === 'error');
  const summaryTone = hasActive ? 'primary' : anyDenied ? 'err' : 'ok';
  const summaryLabel = hasActive
    ? '执行中'
    : anyDenied
      ? '已中止'
      : '全部完成';

  return (
    <div
      className="overflow-hidden rounded-xl"
      style={{ backgroundColor: 'var(--m3-surface)' }}
    >
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="flex w-full cursor-pointer items-center justify-between gap-2 border-0 bg-transparent px-2.5 py-2 text-left text-[11.5px] transition-colors hover:bg-[var(--m3-surface-high)]"
      >
        <span className="flex min-w-0 items-center gap-1.5">
          <Wrench size={13} className="shrink-0 text-[var(--m3-primary)]" />
          <span className="truncate font-medium text-[var(--m3-text)]">
            工具时间线 · {toolCalls.length} 项调用
          </span>
          <StatusTag tone={summaryTone}>{summaryLabel}</StatusTag>
        </span>
        <ChevronDown
          size={13}
          className="shrink-0 text-[var(--m3-text-2)] transition-transform duration-200"
          style={{ transform: open ? 'rotate(180deg)' : 'rotate(0deg)' }}
        />
      </button>

      <div className="tl-body-wrap" data-open={open}>
        <div className="tl-body-inner">
          <div
            className="divide-y px-2.5 py-2"
            style={{
              borderTop: '1px solid var(--m3-outline)',
              borderColor: 'var(--m3-outline)'
            }}
          >
            {toolCalls.map((tc) => {
              const meta = getToolStatusMeta(tc.status);
              return (
                <div
                  key={tc.id}
                  className="flex flex-col gap-1.5 py-1.5 first:pt-0 last:pb-0"
                >
                  <div className="flex items-center justify-between gap-2 font-mono text-[10.5px] text-[var(--m3-text)]">
                    <span className="truncate font-medium">
                      {tc.label}
                      {tc.modelTag ? ` · ${tc.modelTag}` : ''}
                    </span>
                    <StatusTag tone={meta.tone}>
                      {tc.durationMs ? `${tc.durationMs}ms` : meta.label}
                    </StatusTag>
                  </div>
                  <div className="text-[11px] text-[var(--m3-text-2)]">
                    {tc.summary}
                  </div>
                  {tc.inputPreview ? (
                    <div
                      className="rounded-lg px-2 py-1 font-mono text-[10px] break-words text-[var(--m3-text-3)]"
                      style={{ backgroundColor: 'var(--m3-surface-low)' }}
                    >
                      参数：{tc.inputPreview}
                    </div>
                  ) : null}
                  {tc.outputPreview ? (
                    <div
                      className="rounded-lg px-2 py-1.5 font-mono text-[10.5px] break-words text-[var(--m3-text-2)]"
                      style={{ backgroundColor: 'var(--m3-bg)' }}
                    >
                      {tc.outputPreview}
                    </div>
                  ) : null}
                  {tc.batchSteps && tc.batchSteps.length > 0 ? (
                    <div
                      className="rounded-lg px-2 py-1.5 font-mono text-[10.5px] text-[var(--m3-text-2)]"
                      style={{ backgroundColor: 'var(--m3-bg)' }}
                    >
                      {tc.batchSteps.join(' → ')}
                    </div>
                  ) : null}
                  {tc.screenshotDataUrl ? (
                    <div
                      className="overflow-hidden rounded-lg p-1"
                      style={{ backgroundColor: 'var(--m3-bg)' }}
                    >
                      <img
                        src={tc.screenshotDataUrl}
                        alt="页面采样缩略图"
                        className="block max-h-28 w-full rounded object-contain"
                      />
                    </div>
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
  const [copied, setCopied] = useState(false);

  const handleCopy = () => {
    navigator.clipboard?.writeText(code).catch(() => {});
    setCopied(true);
    setTimeout(() => setCopied(false), 1400);
  };

  return (
    <div
      className="overflow-hidden rounded-[10px]"
      style={{ backgroundColor: 'var(--m3-surface-low)' }}
    >
      <div
        className="flex items-center justify-between px-2.5 py-1.5 font-mono text-[10px] text-[var(--m3-text-3)]"
        style={{ backgroundColor: 'var(--m3-surface)' }}
      >
        <span>{lang}</span>
        <button
          type="button"
          onClick={handleCopy}
          className="inline-flex cursor-pointer items-center gap-1 border-0 bg-transparent p-0 text-[10.5px] font-medium text-[var(--m3-primary)]"
        >
          {copied ? <Check size={11} /> : <Copy size={11} />}
          <span>{copied ? '已复制' : '复制'}</span>
        </button>
      </div>
      <pre className="m-0 overflow-x-auto px-2.5 py-2 font-mono text-[10.5px] leading-relaxed text-[var(--m3-text)]">
        <code>{code}</code>
      </pre>
    </div>
  );
}

function PermissionRequestCard({
  actorLabel,
  permissionRequest,
  allowDomainLabel = '本站始终允许',
  onDecision
}: {
  actorLabel: string;
  permissionRequest: PermissionRequest;
  allowDomainLabel?: string;
  onDecision: (decision: PermissionDecision) => void;
}) {
  return (
    <div
      className="flex flex-col gap-2 rounded-xl p-2.5"
      style={{ backgroundColor: 'var(--m3-warn-bg)' }}
    >
      <div
        className="flex items-center gap-1.5 text-[11.5px] font-semibold"
        style={{ color: 'var(--m3-warn)' }}
      >
        <ShieldAlert size={14} />
        <span>
          {permissionRequest.actionLabel}：{permissionRequest.domain}
        </span>
      </div>
      <div className="text-[11px] leading-relaxed text-[var(--m3-text)]">
        {actorLabel} 申请操作{' '}
        <span
          className="rounded px-1.5 py-0.5 font-mono text-[10.5px]"
          style={{
            backgroundColor: 'var(--m3-bg)',
            color: 'var(--m3-primary)'
          }}
        >
          {permissionRequest.targetLabel}
        </span>
        ，请确认是否放行。
      </div>
      {permissionRequest.status === 'pending' ? (
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => onDecision('allow_once')}
            className="inline-flex h-7 cursor-pointer items-center rounded-full border-0 px-3 text-[11px] font-medium"
            style={{
              backgroundColor: 'var(--m3-primary)',
              color: 'var(--m3-on-primary)'
            }}
          >
            允许一次
          </button>
          <button
            type="button"
            onClick={() => onDecision('allow_domain')}
            className="inline-flex h-7 cursor-pointer items-center rounded-full border-0 px-3 text-[11px] font-medium"
            style={{
              backgroundColor: 'var(--m3-primary-container)',
              color: 'var(--m3-on-primary-container)'
            }}
          >
            {allowDomainLabel}
          </button>
          <button
            type="button"
            onClick={() => onDecision('deny')}
            className="inline-flex h-7 cursor-pointer items-center rounded-full border-0 px-3 text-[11px] font-medium"
            style={{
              backgroundColor: 'var(--m3-err-bg)',
              color: 'var(--m3-err)'
            }}
          >
            拒绝
          </button>
        </div>
      ) : (
        <div>
          <StatusTag
            tone={permissionRequest.status === 'deny' ? 'err' : 'ok'}
          >
            {permissionRequest.status === 'allow_once'
              ? '已允许本次操作'
              : permissionRequest.status === 'allow_domain'
                ? '已写入本站白名单并放行'
                : '已拒绝该操作'}
          </StatusTag>
        </div>
      )}
    </div>
  );
}

export function MessageTimeline({
  messages,
  credentialGuideMessageIds = [],
  activeModelLabel,
  activeProviderName,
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
  const endRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [messages, externalPermissions]);

  if (messages.length === 0 && externalPermissions.length === 0) {
    return (
      <div className="flex min-h-0 flex-1 flex-col items-center justify-center overflow-y-auto px-4 py-6">
        <div className="flex w-full max-w-[340px] flex-col items-center gap-3 text-center">
          <div
            className="flex h-12 w-12 items-center justify-center rounded-2xl"
            style={{ backgroundColor: 'var(--m3-surface)' }}
          >
            <GeminiLogo size={26} />
          </div>

          <div>
            <h2 className="m-0 text-[15px] font-semibold text-[var(--m3-text)]">
              OpenSide 浏览器助手
            </h2>
            <p className="mt-1 mb-0 text-[11.5px] leading-relaxed text-[var(--m3-text-2)]">
              结合当前网页上下文直接问答、提取数据或分步协作操作。
            </p>
          </div>

          {activeModelLabel ? (
            <div
              className="inline-flex max-w-full items-center gap-1.5 rounded-full px-3 py-1 text-[11px]"
              style={{
                backgroundColor: 'var(--m3-surface)',
                color: 'var(--m3-text-2)'
              }}
            >
              <span
                className="h-1.5 w-1.5 shrink-0 rounded-full"
                style={{
                  backgroundColor: needsModelSetup
                    ? 'var(--m3-warn)'
                    : 'var(--m3-ok)'
                }}
              />
              <span className="truncate">
                {activeProviderName ? `${activeProviderName} · ` : ''}
                <span className="font-mono font-medium text-[var(--m3-text)]">
                  {activeModelLabel}
                </span>
              </span>
            </div>
          ) : null}

          {needsModelSetup && onOpenOptions ? (
            <div
              className="flex w-full items-center justify-between gap-2.5 rounded-2xl px-3.5 py-2.5 text-left"
              style={{
                backgroundColor: 'var(--m3-warn-bg)',
                color: 'var(--m3-warn)'
              }}
            >
              <span className="min-w-0 flex-1 text-[11px] leading-relaxed">
                {setupHint || '当前主模型尚未完成密钥或本地权限配置'}
              </span>
              <button
                type="button"
                onClick={onOpenOptions}
                className="inline-flex h-7 shrink-0 cursor-pointer items-center gap-1 rounded-full border-0 px-3 text-[11px] font-medium"
                style={{
                  backgroundColor: 'var(--m3-primary)',
                  color: 'var(--m3-on-primary)'
                }}
              >
                <Settings size={11} />
                <span>前往配置模型</span>
              </button>
            </div>
          ) : null}

          {onApplySuggestion ? (
            <div className="mt-1 flex w-full flex-col gap-1.5 text-left">
              {EMPTY_STATE_SUGGESTIONS.map((item) => (
                <button
                  key={item.label}
                  type="button"
                  onClick={() => onApplySuggestion(item.prompt)}
                  className="flex w-full cursor-pointer items-center justify-between gap-2 rounded-xl border-0 px-3 py-2.5 text-left transition-colors hover:bg-[var(--m3-surface-high)]"
                  style={{
                    backgroundColor: 'var(--m3-surface)',
                    color: 'var(--m3-text)'
                  }}
                >
                  <span className="text-[11.5px] font-medium">{item.label}</span>
                  <span className="shrink-0 text-[10.5px] text-[var(--m3-primary)]">
                    填入
                  </span>
                </button>
              ))}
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
                      className="rounded-full px-2 py-0.5 text-[10px] text-[var(--m3-text-2)]"
                      style={{ backgroundColor: 'var(--m3-surface-high)' }}
                    >
                      {att.name}
                    </span>
                  ))}
                </div>
              ) : null}
              <div
                className="max-w-[88%] break-words rounded-2xl rounded-br-sm px-3 py-2 text-[12px] leading-relaxed text-[var(--m3-text)]"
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
                className="flex flex-col gap-2 rounded-xl p-2.5"
                style={{ backgroundColor: 'var(--m3-surface-low)' }}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11.5px] font-semibold text-[var(--m3-text)]">
                    执行计划 (Plan)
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
                      ? '已批准执行'
                      : msg.plan.state === 'rejected'
                        ? '待补充调整'
                        : '待确认'}
                  </StatusTag>
                </div>
                <ol className="m-0 list-decimal space-y-1 pl-4 text-[11px] leading-relaxed text-[var(--m3-text-2)]">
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
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => onPlanDecision(msg.id, 'approved')}
                      className="inline-flex h-7 cursor-pointer items-center rounded-full border-0 px-3 text-[11px] font-medium transition-opacity hover:opacity-90"
                      style={{
                        backgroundColor: 'var(--m3-primary)',
                        color: 'var(--m3-on-primary)'
                      }}
                    >
                      批准执行
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        onPlanDecision(msg.id, 'rejected');
                        onFocusComposerForAdjust();
                      }}
                      className="inline-flex h-7 cursor-pointer items-center rounded-full border-0 px-3 text-[11px] font-medium transition-colors hover:bg-[var(--m3-surface-highest)]"
                      style={{
                        backgroundColor: 'var(--m3-surface-high)',
                        color: 'var(--m3-text)'
                      }}
                    >
                      调整计划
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
                actorLabel="Gemini"
                permissionRequest={msg.permissionRequest}
                onDecision={(decision) => onPermissionDecision(msg.id, decision)}
              />
            ) : null}

            {lines.length > 0 ? (
              <div className="flex flex-col gap-1.5 text-[12px] leading-relaxed text-[var(--m3-text)]">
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
                  className="inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-full border-0 px-3 text-[11px] font-medium transition-opacity hover:opacity-90"
                  style={{
                    backgroundColor: 'var(--m3-primary-container)',
                    color: 'var(--m3-on-primary-container)'
                  }}
                >
                  <Settings size={12} />
                  <span>打开配置中心</span>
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
            actorLabel={`外部客户端「${item.clientName}」`}
            permissionRequest={{
              ...item.permissionRequest,
              status: item.status
            }}
            allowDomainLabel="允许该站点"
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
