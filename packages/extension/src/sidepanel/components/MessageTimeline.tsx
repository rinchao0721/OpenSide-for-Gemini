import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useReducer,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
  type TouchEvent,
  type WheelEvent
} from 'react';
import {
  AlertTriangle,
  ArrowDown,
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
import { MarkdownContent } from './MarkdownContent';
import {
  buildContentSnapshot,
  collectBlockKeys,
  hasNewTimelineContent,
  INITIAL_TIMELINE_SCROLL_STATE,
  isNearBottom,
  isScrollable,
  reduceTimelineScrollState
} from './timelineScrollState';

interface MessageTimelineProps {
  sessionId?: string;
  agentRunning?: boolean;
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
  const [open, setOpen] = useState(false);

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

function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false;
  }
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

export function MessageTimeline({
  sessionId = 'default',
  agentRunning = false,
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
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const endRef = useRef<HTMLDivElement>(null);

  const [scrollState, dispatchScroll] = useReducer(
    reduceTimelineScrollState,
    INITIAL_TIMELINE_SCROLL_STATE
  );
  const isFollowingRef = useRef(scrollState.isFollowing);
  isFollowingRef.current = scrollState.isFollowing;

  const programmaticLockUntilRef = useRef(0);
  const smoothScrollingRef = useRef(false);
  const smoothTimerRef = useRef<number | null>(null);
  const rafIdRef = useRef<number | null>(null);
  const touchStartYRef = useRef<number | null>(null);

  const initializedSessionRef = useRef<string | null>(null);
  const knownBlockKeysRef = useRef<Set<string>>(new Set());
  const prevSnapshotRef = useRef(buildContentSnapshot(messages, externalPermissions));
  const prevAgentRunningRef = useRef(agentRunning);
  const prevSessionForScrollRef = useRef<string | null>(null);

  const isEmpty = messages.length === 0 && externalPermissions.length === 0;

  // 切换会话或首次渲染时记录已有项，避免历史消息和卡片播放入场动画
  if (initializedSessionRef.current !== sessionId) {
    initializedSessionRef.current = sessionId;
    knownBlockKeysRef.current = new Set(
      collectBlockKeys(messages, externalPermissions)
    );
  }

  const getEnterClass = (key: string): string =>
    knownBlockKeysRef.current.has(key) ? '' : 'msg-enter';

  useEffect(() => {
    for (const key of collectBlockKeys(messages, externalPermissions)) {
      knownBlockKeysRef.current.add(key);
    }
  }, [messages, externalPermissions]);

  const cancelProgrammaticLocks = useCallback(() => {
    programmaticLockUntilRef.current = 0;
    smoothScrollingRef.current = false;
    if (smoothTimerRef.current !== null) {
      window.clearTimeout(smoothTimerRef.current);
      smoothTimerRef.current = null;
    }
  }, []);

  const applyInstantScrollToBottom = useCallback(() => {
    const el = scrollContainerRef.current;
    if (!el) return;
    programmaticLockUntilRef.current = performance.now() + 120;
    el.scrollTop = el.scrollHeight;
  }, []);

  const scheduleInstantScrollToBottom = useCallback(() => {
    if (rafIdRef.current !== null) return;
    rafIdRef.current = window.requestAnimationFrame(() => {
      rafIdRef.current = null;
      if (!isFollowingRef.current) return;
      applyInstantScrollToBottom();
    });
  }, [applyInstantScrollToBottom]);

  useEffect(() => {
    return () => {
      if (rafIdRef.current !== null) {
        window.cancelAnimationFrame(rafIdRef.current);
      }
      if (smoothTimerRef.current !== null) {
        window.clearTimeout(smoothTimerRef.current);
      }
    };
  }, []);

  // 会话切换或首次加载直接瞬时定位到底，不播放动画
  useLayoutEffect(() => {
    if (prevSessionForScrollRef.current === sessionId) return;
    prevSessionForScrollRef.current = sessionId;
    prevSnapshotRef.current = buildContentSnapshot(messages, externalPermissions);
    prevAgentRunningRef.current = agentRunning;
    cancelProgrammaticLocks();
    isFollowingRef.current = true;
    dispatchScroll({ type: 'RESET_FOR_SESSION' });
    applyInstantScrollToBottom();
    scheduleInstantScrollToBottom();
  }, [
    sessionId,
    messages,
    externalPermissions,
    agentRunning,
    cancelProgrammaticLocks,
    applyInstantScrollToBottom,
    scheduleInstantScrollToBottom
  ]);

  // 监听内容增长、新消息、新运行与权限卡片出现
  useEffect(() => {
    const nextSnapshot = buildContentSnapshot(messages, externalPermissions);
    const prevSnapshot = prevSnapshotRef.current;
    const prevRunning = prevAgentRunningRef.current;
    prevSnapshotRef.current = nextSnapshot;
    prevAgentRunningRef.current = agentRunning;

    const userSentNewMessage =
      nextSnapshot.messageCount > prevSnapshot.messageCount &&
      nextSnapshot.lastMessageRole === 'user';
    const agentJustStarted = !prevRunning && agentRunning;

    if (userSentNewMessage || agentJustStarted) {
      cancelProgrammaticLocks();
      isFollowingRef.current = true;
      dispatchScroll({ type: 'FORCE_SCROLL_TO_BOTTOM' });
      scheduleInstantScrollToBottom();
      return;
    }

    if (hasNewTimelineContent(prevSnapshot, nextSnapshot)) {
      if (isFollowingRef.current) {
        scheduleInstantScrollToBottom();
      } else {
        dispatchScroll({ type: 'NEW_CONTENT_ARRIVED' });
      }
    }
  }, [
    messages,
    externalPermissions,
    agentRunning,
    cancelProgrammaticLocks,
    scheduleInstantScrollToBottom
  ]);

  // 监听内容区与滚动容器尺寸变化（Markdown 渲染、卡片展开、图片加载等）
  useEffect(() => {
    if (isEmpty) return;
    const container = scrollContainerRef.current;
    const content = contentRef.current;
    if (!container || !content || typeof ResizeObserver === 'undefined') {
      return;
    }
    const observer = new ResizeObserver(() => {
      if (isFollowingRef.current) {
        scheduleInstantScrollToBottom();
      }
    });
    observer.observe(content);
    observer.observe(container);
    return () => observer.disconnect();
  }, [isEmpty, sessionId, scheduleInstantScrollToBottom]);

  const handleScroll = useCallback(() => {
    const el = scrollContainerRef.current;
    if (!el) return;

    if (smoothScrollingRef.current) {
      if (isNearBottom(el, 4)) {
        cancelProgrammaticLocks();
        dispatchScroll({
          type: 'SCROLL_POSITION_CHANGED',
          atBottom: true,
          canScroll: isScrollable(el),
          isProgrammatic: false
        });
      }
      return;
    }

    const isProgrammatic = performance.now() < programmaticLockUntilRef.current;
    if (isProgrammatic) return;

    dispatchScroll({
      type: 'SCROLL_POSITION_CHANGED',
      atBottom: isNearBottom(el),
      canScroll: isScrollable(el),
      isProgrammatic: false
    });
  }, [cancelProgrammaticLocks]);

  // 同步更新 ref，防止同帧内已排队的置底回调把用户拉回
  const markUserScrollUp = useCallback(
    (el: HTMLDivElement) => {
      cancelProgrammaticLocks();
      const canScroll = isScrollable(el);
      if (canScroll) isFollowingRef.current = false;
      dispatchScroll({ type: 'USER_SCROLL_UP', canScroll });
    },
    [cancelProgrammaticLocks]
  );

  const handleWheel = useCallback(
    (e: WheelEvent<HTMLDivElement>) => {
      if (e.deltaY >= 0) return;
      const el = scrollContainerRef.current;
      if (!el) return;
      markUserScrollUp(el);
    },
    [markUserScrollUp]
  );

  const handleTouchStart = useCallback((e: TouchEvent<HTMLDivElement>) => {
    touchStartYRef.current = e.touches[0]?.clientY ?? null;
  }, []);

  const handleTouchMove = useCallback(
    (e: TouchEvent<HTMLDivElement>) => {
      if (touchStartYRef.current === null) return;
      const currentY = e.touches[0]?.clientY;
      if (typeof currentY !== 'number') return;
      if (currentY - touchStartYRef.current > 4) {
        const el = scrollContainerRef.current;
        if (!el) return;
        markUserScrollUp(el);
      }
    },
    [markUserScrollUp]
  );

  const handleKeyDown = useCallback(
    (e: KeyboardEvent<HTMLDivElement>) => {
      if (e.key !== 'PageUp' && e.key !== 'ArrowUp' && e.key !== 'Home') {
        return;
      }
      const el = scrollContainerRef.current;
      if (!el) return;
      markUserScrollUp(el);
    },
    [markUserScrollUp]
  );

  // 按下滚动条时立即解除跟随，否则流式更新会把拖动拉回底部
  const handlePointerDown = useCallback(
    (e: PointerEvent<HTMLDivElement>) => {
      const el = scrollContainerRef.current;
      if (!el) return;
      cancelProgrammaticLocks();
      const rect = el.getBoundingClientRect();
      const onScrollbar = e.target === el && e.clientX >= rect.left + el.clientWidth;
      if (onScrollbar) markUserScrollUp(el);
    },
    [cancelProgrammaticLocks, markUserScrollUp]
  );

  const handleScrollToBottomClick = useCallback(() => {
    const el = scrollContainerRef.current;
    cancelProgrammaticLocks();
    isFollowingRef.current = true;
    dispatchScroll({ type: 'FORCE_SCROLL_TO_BOTTOM' });
    if (!el) return;

    if (prefersReducedMotion() || typeof el.scrollTo !== 'function') {
      applyInstantScrollToBottom();
      return;
    }

    smoothScrollingRef.current = true;
    smoothTimerRef.current = window.setTimeout(() => {
      smoothScrollingRef.current = false;
      smoothTimerRef.current = null;
    }, 700);
    el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
  }, [applyInstantScrollToBottom, cancelProgrammaticLocks]);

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

  if (isEmpty) {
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

  const scrollButtonLabel = scrollState.hasUnreadContent
    ? t('sidepanel.timeline.scrollToBottomUnread')
    : t('sidepanel.timeline.scrollToBottom');

  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      <div
        ref={scrollContainerRef}
        tabIndex={-1}
        onScroll={handleScroll}
        onWheel={handleWheel}
        onTouchStart={handleTouchStart}
        onTouchMove={handleTouchMove}
        onKeyDown={handleKeyDown}
        onPointerDown={handlePointerDown}
        className="flex min-h-0 flex-1 flex-col overflow-y-auto px-3 py-2.5 outline-none"
      >
        <div ref={contentRef} className="flex flex-col gap-2.5">
          {messages.map((msg) => {
            const msgAnimClass = getEnterClass(`msg:${msg.id}`);
            const isNewMsg = Boolean(msgAnimClass);

            if (msg.role === 'user') {
              return (
                <div
                  key={msg.id}
                  className={`${msgAnimClass ? `${msgAnimClass} ` : ''}flex flex-col items-end gap-1`}
                >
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

            const hasAssistantText = Boolean(msg.text && msg.text.trim().length > 0);
            const showOpenOptions = credentialGuideMessageIds.includes(msg.id);
            const blockAnim = (key: string) => (isNewMsg ? '' : getEnterClass(key));

            return (
              <div
                key={msg.id}
                className={`${msgAnimClass ? `${msgAnimClass} ` : ''}flex flex-col gap-2`}
              >
                {msg.thinking ? (
                  <div className={blockAnim(`thinking:${msg.id}`) || undefined}>
                    <ThinkingBlock
                      durationLabel={msg.thinking.durationLabel}
                      steps={msg.thinking.steps}
                    />
                  </div>
                ) : null}

                {msg.plan ? (
                  <div
                    className={`${blockAnim(`plan:${msg.id}`) ? `${blockAnim(`plan:${msg.id}`)} ` : ''}flex flex-col gap-2.5 rounded-[16px] p-3`}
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
                  <div className={blockAnim(`tool:${msg.id}`) || undefined}>
                    <ToolTimelineBlock toolCalls={msg.toolCalls} />
                  </div>
                ) : null}

                {msg.permissionRequest ? (
                  <div className={blockAnim(`perm:${msg.id}`) || undefined}>
                    <PermissionRequestCard
                      actorLabel={t('common.appName')}
                      permissionRequest={msg.permissionRequest}
                      onDecision={(decision) => onPermissionDecision(msg.id, decision)}
                    />
                  </div>
                ) : null}

                {hasAssistantText ? <MarkdownContent content={msg.text} /> : null}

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
                  <div className={blockAnim(`code:${msg.id}`) || undefined}>
                    <CodeBlockView lang={msg.codeBlock.lang} code={msg.codeBlock.code} />
                  </div>
                ) : null}
              </div>
            );
          })}
          {externalPermissions.map((item) => {
            const extAnimClass = getEnterClass(`ext:${item.requestId}`);
            return (
              <div
                key={item.requestId}
                className={`${extAnimClass ? `${extAnimClass} ` : ''}flex flex-col gap-1.5 rounded-2xl px-3.5 py-2.5`}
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
            );
          })}
          <div ref={endRef} />
        </div>
      </div>

      <button
        type="button"
        onClick={handleScrollToBottomClick}
        aria-label={scrollButtonLabel}
        title={scrollButtonLabel}
        aria-hidden={!scrollState.showScrollButton}
        tabIndex={scrollState.showScrollButton ? 0 : -1}
        className={`scroll-bottom-btn absolute right-3 bottom-3 z-10 inline-flex h-9 w-9 cursor-pointer items-center justify-center rounded-full border hover:bg-[var(--m3-surface-highest)] ${
          scrollState.showScrollButton
            ? 'translate-y-0 opacity-100'
            : 'pointer-events-none translate-y-2 opacity-0'
        }`}
        style={{
          backgroundColor: 'var(--m3-surface-high)',
          borderColor: 'var(--m3-outline)',
          color: 'var(--m3-text)',
          boxShadow: 'var(--m3-shadow-pop)'
        }}
      >
        <ArrowDown size={18} />
        {scrollState.hasUnreadContent ? (
          <span
            aria-hidden="true"
            className="absolute -top-0.5 -right-0.5 h-2.5 w-2.5 rounded-full border-2"
            style={{
              backgroundColor: 'var(--m3-primary)',
              borderColor: 'var(--m3-bg)'
            }}
          />
        ) : null}
      </button>
    </div>
  );
}
