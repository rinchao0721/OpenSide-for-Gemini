import * as Popover from '@radix-ui/react-popover';
import Placeholder from '@tiptap/extension-placeholder';
import { EditorContent, useEditor } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import {
  Camera,
  Check,
  ChevronDown,
  Mic,
  Search,
  X
} from 'lucide-react';
import {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState
} from 'react';
import { M3Dialog } from '../../components/M3Dialog';
import { M3Tooltip } from '../../components/M3Tooltip';
import { getT, useT } from '../../i18n';
import { openExtensionOptionsPage } from '../../lib/chrome';
import {
  checkShortcutDomainMatch,
  filterShortcutsByQuery
} from '../../lib/shortcutWorkflow';
import {
  createSpeechDictationController,
  isSpeechRecognitionSupported,
  type SpeechDictationController
} from '../../lib/speechRecognition';
import type { PermissionMode } from '@gemini-chrome/shared';
import { useSessionStore } from '../../stores/sessionStore';
import {
  getEnabledModelOptions,
  keyToModelRef,
  modelRefToKey,
  useSettingsStore
} from '../../stores/settingsStore';

export interface ComposerHandle {
  focusWithPlaceholder: (text?: string) => void;
}

export const ComposerBar = forwardRef<ComposerHandle>(function ComposerBar(
  _props,
  ref
) {
  const { t, locale } = useT();
  const [slashOpen, setSlashOpen] = useState(false);
  const [slashQuery, setSlashQuery] = useState('');
  const [modelPopoverOpen, setModelPopoverOpen] = useState(false);
  const [fullAccessConfirmOpen, setFullAccessConfirmOpen] = useState(false);
  const [permissionMenuOpen, setPermissionMenuOpen] = useState(false);
  const [modelSearch, setModelSearch] = useState('');

  const dictationRef = useRef<SpeechDictationController | null>(null);
  const voiceBaseTextRef = useRef('');

  const providers = useSettingsStore((s) => s.providers);
  const agentConfig = useSettingsStore((s) => s.agentConfig);
  const shortcuts = useSettingsStore((s) => s.shortcuts);
  const setAgentPermissionMode = useSettingsStore(
    (s) => s.setAgentPermissionMode
  );
  const updateAgentRole = useSettingsStore((s) => s.updateAgentRole);
  const setNavigatorThinkingLevel = useSettingsStore(
    (s) => s.setNavigatorThinkingLevel
  );

  const agentRunning = useSessionStore((s) => s.agentRunning);
  const activeSessionId = useSessionStore((s) => s.activeSessionId);
  const runningSessionId = useSessionStore((s) => s.runningSessionId);
  const activeTabInfo = useSessionStore((s) => s.activeTabInfo);
  const attachments = useSessionStore((s) => s.attachments);
  const voiceListening = useSessionStore((s) => s.voiceListening);
  const recordingWorkflow = useSessionStore((s) => s.recordingWorkflow);
  const workflowRecordingState = useSessionStore((s) => s.workflowRecordingState);
  const pendingComposerPrefill = useSessionStore((s) => s.pendingComposerPrefill);
  const capturePageAttachment = useSessionStore((s) => s.capturePageAttachment);
  const removeAttachment = useSessionStore((s) => s.removeAttachment);
  const setVoiceListening = useSessionStore((s) => s.setVoiceListening);
  const startWorkflowRecording = useSessionStore((s) => s.startWorkflowRecording);
  const stopWorkflowRecording = useSessionStore((s) => s.stopWorkflowRecording);
  const exportRecordedGif = useSessionStore((s) => s.exportRecordedGif);
  const setPendingComposerPrefill = useSessionStore(
    (s) => s.setPendingComposerPrefill
  );
  const sendUserPrompt = useSessionStore((s) => s.sendUserPrompt);
  const stopAgentRun = useSessionStore((s) => s.stopAgentRun);
  const showToast = useSessionStore((s) => s.showToast);
  const permissionLabel = (mode: PermissionMode) =>
    mode === 'full'
      ? t('sidepanel.composer.permissionFull')
      : mode === 'auto'
        ? t('sidepanel.composer.permissionAuto')
        : t('sidepanel.composer.permissionAsk');

  const modelOptions = useMemo(() => getEnabledModelOptions(providers), [providers]);
  const filteredModels = useMemo(() => {
    const q = modelSearch.trim().toLowerCase();
    if (!q) return modelOptions;
    return modelOptions.filter(
      (m) =>
        m.modelId.toLowerCase().includes(q) ||
        m.providerName.toLowerCase().includes(q)
    );
  }, [modelOptions, modelSearch]);

  const currentModelKey = modelRefToKey(agentConfig.roles.navigator);
  const currentModelOption = modelOptions.find((m) => m.key === currentModelKey);
  const currentModelSupportsThinking = Boolean(
    currentModelOption?.capabilities.includes('thinking')
  );
  const currentThinkingLevel = agentConfig.roles.navigatorThinking ?? 'medium';
  const currentProviderName =
    currentModelOption?.providerName ??
    providers.find((p) => p.id === agentConfig.roles.navigator.providerId)?.name ??
    t('sidepanel.composer.unconfiguredProvider');
  const currentModelDisplay =
    agentConfig.roles.navigator.modelId || t('sidepanel.composer.selectModel');

  const isCurrentSessionRunning =
    agentRunning && runningSessionId === activeSessionId;
  const isOtherSessionRunning =
    agentRunning && runningSessionId !== null && runningSessionId !== activeSessionId;
  const isBusy = isCurrentSessionRunning;

  const editor = useEditor({
    extensions: [
      StarterKit.configure({
        heading: false,
        codeBlock: false,
        blockquote: false,
        bulletList: false,
        orderedList: false
      }),
      Placeholder.configure({
        placeholder: () => getT()('sidepanel.composer.placeholder')
      })
    ],
    content: '',
    editorProps: {
      handleKeyDown: (view, event) => {
        if (event.key === 'Enter' && !event.shiftKey) {
          event.preventDefault();
          const state = useSessionStore.getState();
          if (state.agentRunning || state.runningSessionId !== null) {
            if (state.runningSessionId !== state.activeSessionId) {
              state.showToast(getT()('runtime.session.otherGroupRunning'));
            }
            return true;
          }
          const currentText = view.state.doc.textContent.trim();
          if (currentText) {
            setSlashOpen(false);
            setSlashQuery('');
            void state.sendUserPrompt(currentText, {
              onAccepted: () => {
                if (!view.isDestroyed) {
                  view.dispatch(
                    view.state.tr.delete(0, view.state.doc.content.size)
                  );
                }
              }
            });
          }
          return true;
        }
        return false;
      }
    },
    onUpdate: ({ editor: ed }) => {
      const val = ed.getText();
      setSlashQuery(val);
      if (val.startsWith('/') && !val.includes('\n') && !/\s/.test(val)) {
        setModelPopoverOpen(false);
        setSlashOpen(true);
      } else {
        setSlashOpen(false);
      }
    }
  });

  // 语言切换时触发 ProseMirror 重新计算占位符文本
  useEffect(() => {
    if (editor && !editor.isDestroyed) {
      editor.view.dispatch(editor.state.tr);
    }
  }, [editor, locale]);

  useEffect(() => {
    return () => {
      dictationRef.current?.abort();
      dictationRef.current = null;
      useSessionStore.getState().setVoiceListening(false);
    };
  }, []);

  useEffect(() => {
    if (!pendingComposerPrefill || !editor) return;
    editor.commands.setContent({
      type: 'doc',
      content: [
        {
          type: 'paragraph',
          content: [{ type: 'text', text: pendingComposerPrefill }]
        }
      ]
    });
    setSlashQuery(pendingComposerPrefill);
    editor.commands.focus('end');
    setPendingComposerPrefill(null);
  }, [pendingComposerPrefill, editor, setPendingComposerPrefill]);

  useImperativeHandle(ref, () => ({
    focusWithPlaceholder: (text?: string) => {
      if (text && editor) {
        editor.commands.setContent({
          type: 'doc',
          content: [
            {
              type: 'paragraph',
              content: [{ type: 'text', text }]
            }
          ]
        });
      }
      editor?.commands.focus('end');
    }
  }));

  const handleSubmitOrStop = () => {
    if (isCurrentSessionRunning) {
      stopAgentRun(t('sidepanel.composer.stopReasonUser'));
      return;
    }
    if (isOtherSessionRunning) {
      return;
    }
    const text = editor?.getText().trim() ?? '';
    if (!text) return;
    setSlashOpen(false);
    setSlashQuery('');
    void sendUserPrompt(text, {
      onAccepted: () => {
        editor?.commands.clearContent();
      }
    });
  };

  const handleInsertSlashCommand = (commandText: string, shortcutDomain?: string) => {
    setSlashOpen(false);
    const nextText = `${commandText} `;
    setSlashQuery(nextText);
    editor?.commands.setContent({
      type: 'doc',
      content: [
        {
          type: 'paragraph',
          content: [{ type: 'text', text: nextText }]
        }
      ]
    });
    editor?.commands.focus('end');

    if (shortcutDomain) {
      const check = checkShortcutDomainMatch(
        {
          id: 'preview',
          command: commandText,
          title: commandText,
          prompt: '',
          boundDomain: shortcutDomain,
          enabled: true,
          runCount: 0
        },
        activeTabInfo?.domain
      );
      if (!check.ok && check.reason) {
        showToast(check.reason);
      }
    }
  };

  const handleVoiceClick = () => {
    if (voiceListening) {
      dictationRef.current?.stop();
      setVoiceListening(false);
      editor?.commands.focus('end');
      return;
    }

    if (!isSpeechRecognitionSupported()) {
      setVoiceListening(false);
      showToast(t('sidepanel.composer.voiceUnsupported'));
      return;
    }

    voiceBaseTextRef.current = editor?.getText().trim() ?? '';
    const controller = createSpeechDictationController(
      {
        onStateChange: (active) => {
          setVoiceListening(active);
        },
        onTranscript: (spoken) => {
          const base = voiceBaseTextRef.current;
          const merged = [base, spoken].filter(Boolean).join(base ? ' ' : '').trim();
          if (merged && editor) {
            editor.commands.setContent({
              type: 'doc',
              content: [
                {
                  type: 'paragraph',
                  content: [{ type: 'text', text: merged }]
                }
              ]
            });
            editor.commands.focus('end');
          }
        },
        onError: (msg) => {
          setVoiceListening(false);
          if (msg) showToast(msg);
        },
        onEnd: () => {
          setVoiceListening(false);
          dictationRef.current = null;
        }
      },
      {
        lang: locale === 'en' ? 'en-US' : 'zh-CN',
        interimResults: true,
        continuous: true
      }
    );

    dictationRef.current = controller;
    controller.start();
  };

  const filteredShortcuts = useMemo(
    () => filterShortcutsByQuery(shortcuts, slashQuery),
    [shortcuts, slashQuery]
  );

  return (
    <div
      className="relative shrink-0 px-2.5 pb-2.5 pt-1.5"
      style={{ backgroundColor: 'var(--m3-bg)' }}
    >
      {attachments.length > 0 ? (
        <div className="mb-1.5 flex flex-wrap items-center gap-1.5">
          {attachments.map((att) => (
            <span
              key={att.id}
              className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11px] text-[var(--m3-text-2)]"
              style={{ backgroundColor: 'var(--m3-surface-high)' }}
            >
              <span>{att.name}</span>
              <button
                type="button"
                onClick={() => removeAttachment(att.id)}
                aria-label={t('sidepanel.composer.removeAttachment')}
                className="inline-flex cursor-pointer items-center border-0 bg-transparent p-0 text-[var(--m3-text-3)] hover:text-[var(--m3-err)]"
              >
                <X size={12} />
              </button>
            </span>
          ))}
        </div>
      ) : null}

      {isOtherSessionRunning ? (
        <div
          className="mb-1.5 flex items-center justify-between gap-2 rounded-[12px] px-3 py-2 text-[12px]"
          style={{
            backgroundColor: 'var(--m3-surface-high)',
            color: 'var(--m3-text-2)'
          }}
        >
          <span className="truncate">{t('sidepanel.composer.otherGroupRunning')}</span>
          <button
            type="button"
            onClick={() => stopAgentRun(t('sidepanel.composer.stopReasonUser'))}
            className="shrink-0 cursor-pointer rounded-full border-0 px-2.5 py-1 text-[11.5px] font-medium"
            style={{
              backgroundColor: 'var(--m3-err-bg)',
              color: 'var(--m3-err)'
            }}
          >
            {t('sidepanel.composer.otherGroupStop')}
          </button>
        </div>
      ) : null}

      {/* 输入 / 呼出快捷命令的锚点 Popover */}
      <Popover.Root open={slashOpen} onOpenChange={setSlashOpen}>
        <Popover.Anchor asChild>
          <div
            className="flex flex-col gap-2.5 rounded-[24px] pb-2 pl-4 pr-3 pt-3 transition-shadow focus-within:shadow-[inset_0_0_0_1.5px_var(--m3-primary)]"
            style={{ backgroundColor: 'var(--m3-surface)' }}
          >
            <div className="tiptap-editor-host [&_.ProseMirror]:!text-[13px]">
              <EditorContent editor={editor} />
            </div>

            <div className="flex items-center justify-between gap-1">
              <div className="flex min-w-0 flex-1 items-center gap-1.5">
                {/* 单模型直选胶囊 */}
                <Popover.Root
                  open={modelPopoverOpen}
                  onOpenChange={(nextOpen) => {
                    setModelPopoverOpen(nextOpen);
                    if (!nextOpen) setModelSearch('');
                  }}
                >
                  <Popover.Trigger asChild>
                    <button
                      type="button"
                      title={currentProviderName}
                      className="inline-flex h-8 max-w-[144px] min-w-0 shrink cursor-pointer items-center gap-1 rounded-full border-0 px-2.5 text-[11.5px] font-medium transition-colors hover:bg-[var(--m3-surface-high)]"
                      style={{
                        backgroundColor: 'var(--m3-bg)',
                        color: 'var(--m3-text-2)'
                      }}
                    >
                      <span className="truncate">{currentModelDisplay}</span>
                      <ChevronDown size={14} className="shrink-0 opacity-70" />
                    </button>
                  </Popover.Trigger>
                  <Popover.Portal>
                    <Popover.Content
                      side="top"
                      align="start"
                      sideOffset={8}
                      className="z-50 flex max-h-[340px] w-[min(420px,calc(100vw-20px))] flex-col gap-2 rounded-[16px] p-2 outline-none min-[420px]:flex-row"
                      style={{
                        backgroundColor: 'var(--m3-bg)',
                        color: 'var(--m3-text)',
                        boxShadow: 'var(--m3-shadow-pop)'
                      }}
                    >
                      {/* 左栏：模型搜索与列表 */}
                      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
                        <div className="relative mb-1.5 shrink-0">
                          <Search
                            size={14}
                            className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--m3-text-3)]"
                          />
                          <input
                            type="text"
                            value={modelSearch}
                            onChange={(e) => setModelSearch(e.target.value)}
                            placeholder={t('sidepanel.composer.searchModelPlaceholder')}
                            className="h-8 w-full rounded-full border border-transparent pl-8 pr-3 text-[11.5px] outline-none focus:border-[var(--m3-primary)]"
                            style={{
                              backgroundColor: 'var(--m3-surface)',
                              color: 'var(--m3-text)'
                            }}
                          />
                        </div>

                        <div className="flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto">
                          {filteredModels.length > 0 ? (
                            filteredModels.map((m) => {
                              const isActive = m.key === currentModelKey;
                              return (
                                <button
                                  key={m.key}
                                  type="button"
                                  onClick={() => {
                                    updateAgentRole(
                                      'navigator',
                                      keyToModelRef(m.key)
                                    );
                                    setModelPopoverOpen(false);
                                    showToast(
                                      t('sidepanel.composer.toastModelSwitched', {
                                        label: m.label
                                      })
                                    );
                                  }}
                                  className="flex w-full cursor-pointer items-center justify-between gap-2 rounded-[10px] border-0 px-2.5 py-2 text-left text-[12px] hover:bg-[var(--m3-surface)]"
                                  style={{
                                    backgroundColor: isActive
                                      ? 'var(--m3-primary-container)'
                                      : 'transparent',
                                    color: isActive
                                      ? 'var(--m3-on-primary-container)'
                                      : 'var(--m3-text)'
                                  }}
                                >
                                  <span className="min-w-0 truncate font-mono text-[11.5px] font-medium">
                                    {m.modelId}
                                  </span>
                                  <span className="flex shrink-0 items-center gap-1.5 text-[11px]">
                                    <span className="max-w-[78px] truncate opacity-75">
                                      {m.providerName}
                                    </span>
                                    {isActive ? <Check size={14} /> : null}
                                  </span>
                                </button>
                              );
                            })
                          ) : (
                            <div className="px-2 py-3 text-center text-[11.5px] text-[var(--m3-text-3)]">
                              {modelOptions.length === 0
                                ? t('sidepanel.composer.noEnabledModels')
                                : t('sidepanel.composer.noMatchedModels')}
                            </div>
                          )}
                        </div>
                      </div>

                      {/* 右栏：思考强度选择（Surface 明度差区分，空间不足时落到下方） */}
                      <div
                        className="flex shrink-0 flex-col gap-1.5 rounded-[12px] p-2 min-[420px]:w-[140px]"
                        style={{ backgroundColor: 'var(--m3-surface)' }}
                      >
                        <div className="flex items-center justify-between gap-1.5 px-1">
                          <span className="shrink-0 text-[11px] font-semibold text-[var(--m3-text-2)]">
                            {t('sidepanel.composer.thinkingLevelTitle')}
                          </span>
                          <span
                            className="min-w-0 truncate font-mono text-[10.5px] text-[var(--m3-text-3)]"
                            title={currentModelDisplay}
                          >
                            {currentModelDisplay}
                          </span>
                        </div>

                        {currentModelSupportsThinking ? (
                          <div
                            role="group"
                            aria-label={t('sidepanel.composer.thinkingLevelAria')}
                            className="grid grid-cols-4 gap-1 min-[420px]:flex min-[420px]:flex-col min-[420px]:gap-0.5"
                          >
                            {(['off', 'low', 'medium', 'high'] as const).map(
                              (level) => {
                                const isActive = currentThinkingLevel === level;
                                return (
                                  <button
                                    key={level}
                                    type="button"
                                    aria-pressed={isActive}
                                    onClick={() => setNavigatorThinkingLevel(level)}
                                    className="flex h-7 w-full cursor-pointer items-center justify-between gap-1.5 rounded-[8px] border-0 px-2 text-left text-[11.5px] font-medium transition-colors hover:bg-[var(--m3-surface-high)] focus-visible:outline-2 focus-visible:outline-[var(--m3-primary)]"
                                    style={{
                                      backgroundColor: isActive
                                        ? 'var(--m3-primary-container)'
                                        : 'transparent',
                                      color: isActive
                                        ? 'var(--m3-on-primary-container)'
                                        : 'var(--m3-text-2)'
                                    }}
                                  >
                                    <span>
                                      {t(`sidepanel.composer.thinkingLevels.${level}`)}
                                    </span>
                                    {isActive ? (
                                      <Check size={13} className="shrink-0" />
                                    ) : null}
                                  </button>
                                );
                              }
                            )}
                          </div>
                        ) : (
                          <div className="px-1 py-2 text-[11px] leading-relaxed text-[var(--m3-text-3)]">
                            {t('sidepanel.composer.thinkingUnsupported')}
                          </div>
                        )}
                      </div>
                    </Popover.Content>
                  </Popover.Portal>
                </Popover.Root>

                {/* 权限模式菜单：完全访问需二次确认 */}
                <Popover.Root open={permissionMenuOpen} onOpenChange={setPermissionMenuOpen}>
                  <Popover.Trigger asChild>
                    <button
                      type="button"
                      className="inline-flex h-8 shrink-0 cursor-pointer items-center gap-1 rounded-full border-0 px-2.5 text-[11.5px] font-medium whitespace-nowrap transition-colors"
                      style={{
                        backgroundColor:
                          agentConfig.permissionMode === 'full'
                            ? 'var(--m3-warn-bg)'
                            : agentConfig.permissionMode === 'auto'
                              ? 'var(--m3-ok-bg)'
                              : 'var(--m3-bg)',
                        color:
                          agentConfig.permissionMode === 'full'
                            ? 'var(--m3-warn)'
                            : agentConfig.permissionMode === 'auto'
                              ? 'var(--m3-ok)'
                              : 'var(--m3-text-2)'
                      }}
                      title={t('sidepanel.composer.permissionTitle')}
                    >
                      {permissionLabel(agentConfig.permissionMode)}
                      <ChevronDown size={12} className="shrink-0 opacity-70" />
                    </button>
                  </Popover.Trigger>
                  <Popover.Portal>
                    <Popover.Content
                      side="top"
                      align="start"
                      sideOffset={6}
                      className="z-50 w-40 rounded-[14px] p-1.5 outline-none"
                      style={{
                        backgroundColor: 'var(--m3-bg)',
                        color: 'var(--m3-text)',
                        boxShadow: 'var(--m3-shadow-pop)'
                      }}
                    >
                      {(['ask', 'auto', 'full'] as const).map((mode) => {
                        const active = agentConfig.permissionMode === mode;
                        return (
                          <button
                            key={mode}
                            type="button"
                            onClick={() => {
                              setPermissionMenuOpen(false);
                              if (active) return;
                              if (mode === 'full') {
                                setFullAccessConfirmOpen(true);
                                return;
                              }
                              void setAgentPermissionMode(mode);
                              showToast(
                                mode === 'auto'
                                  ? t('sidepanel.composer.toastPermissionAuto')
                                  : t('sidepanel.composer.toastPermissionAsk')
                              );
                            }}
                            className="flex w-full cursor-pointer items-center justify-between gap-2 rounded-[10px] border-0 bg-transparent px-2.5 py-2 text-left text-[12.5px] hover:bg-[var(--m3-surface)]"
                            style={{
                              color:
                                mode === 'full'
                                  ? 'var(--m3-warn)'
                                  : active
                                    ? 'var(--m3-primary)'
                                    : 'var(--m3-text)',
                              fontWeight: active ? 600 : 400
                            }}
                          >
                            <span>{permissionLabel(mode)}</span>
                            {active ? <Check size={14} className="shrink-0" /> : null}
                          </button>
                        );
                      })}
                    </Popover.Content>
                  </Popover.Portal>
                </Popover.Root>
              </div>

              <div className="flex shrink-0 items-center gap-0.5">
                <M3Tooltip label={t('sidepanel.composer.captureTooltip')}>
                  <button
                    type="button"
                    onClick={() => void capturePageAttachment()}
                    aria-label={t('sidepanel.composer.captureAria')}
                    className="inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-full border-0 bg-transparent text-[var(--m3-text-2)] transition-colors hover:bg-[var(--m3-surface-high)] hover:text-[var(--m3-text)]"
                  >
                    <Camera size={18} />
                  </button>
                </M3Tooltip>

                <M3Tooltip
                  label={
                    voiceListening
                      ? t('sidepanel.composer.voiceTooltipActive')
                      : t('sidepanel.composer.voiceTooltipIdle')
                  }
                >
                  <button
                    type="button"
                    onClick={handleVoiceClick}
                    aria-label={t('sidepanel.composer.voiceAria')}
                    className="inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-full border-0 bg-transparent text-[var(--m3-text-2)] transition-colors hover:bg-[var(--m3-surface-high)] hover:text-[var(--m3-text)]"
                  >
                    {voiceListening ? (
                      <span className="inline-flex h-3.5 items-center gap-0.5">
                        <span className="voice-bar" />
                        <span className="voice-bar" />
                        <span className="voice-bar" />
                      </span>
                    ) : (
                      <Mic size={18} />
                    )}
                  </button>
                </M3Tooltip>

                <button
                  type="button"
                  disabled={isOtherSessionRunning}
                  onClick={handleSubmitOrStop}
                  aria-label={
                    isBusy
                      ? t('sidepanel.composer.stopAria')
                      : t('sidepanel.composer.sendAria')
                  }
                  className="ml-0.5 grid h-9 w-9 shrink-0 cursor-pointer place-items-center rounded-full border-0 transition-transform duration-150 active:scale-[0.92] disabled:cursor-not-allowed disabled:opacity-45 disabled:active:scale-100"
                  style={{
                    backgroundColor: isBusy ? 'var(--m3-err)' : 'var(--m3-primary)',
                    color: isBusy ? '#FFFFFF' : 'var(--m3-on-primary)'
                  }}
                >
                  {isBusy ? (
                    <svg
                      width={14}
                      height={14}
                      viewBox="0 0 24 24"
                      aria-hidden="true"
                    >
                      <rect
                        x="6"
                        y="6"
                        width="12"
                        height="12"
                        rx="2.5"
                        fill="currentColor"
                      />
                    </svg>
                  ) : (
                    <svg
                      width={18}
                      height={18}
                      viewBox="0 0 24 24"
                      aria-hidden="true"
                      style={{ transform: 'rotate(-45deg) translate(1px, 0px)' }}
                    >
                      <path
                        d="M4 19.2V14.4L11 12 4 9.6V4.8L20.4 12Z"
                        fill="currentColor"
                        stroke="currentColor"
                        strokeWidth={1.6}
                        strokeLinejoin="round"
                      />
                    </svg>
                  )}
                </button>
              </div>
            </div>
          </div>
        </Popover.Anchor>

        <Popover.Portal>
          <Popover.Content
            side="top"
            align="start"
            sideOffset={8}
            onOpenAutoFocus={(e) => e.preventDefault()}
            className="z-50 max-h-64 w-[300px] max-w-[calc(100vw-20px)] overflow-y-auto rounded-[16px] p-2 outline-none"
            style={{
              backgroundColor: 'var(--m3-bg)',
              color: 'var(--m3-text)',
              boxShadow: 'var(--m3-shadow-pop)'
            }}
          >
            <div className="px-2 py-1 text-[11px] font-semibold text-[var(--m3-text-3)]">
              {t('sidepanel.composer.slashTitle')}
            </div>
            {filteredShortcuts.length > 0 ? (
              filteredShortcuts.map((item) => {
                const domainStatus = checkShortcutDomainMatch(
                  item,
                  activeTabInfo?.domain
                );
                const stepCount = item.recordedSteps?.length ?? 0;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() =>
                      handleInsertSlashCommand(item.command, item.boundDomain)
                    }
                    className="flex w-full cursor-pointer items-center justify-between gap-2 rounded-[10px] border-0 bg-transparent px-2.5 py-2 text-left text-[12px] text-[var(--m3-text)] hover:bg-[var(--m3-surface)]"
                  >
                    <span className="min-w-0 truncate">
                      <span className="font-mono font-medium text-[var(--m3-primary)]">
                        {item.command}
                      </span>{' '}
                      {item.title}
                    </span>
                    <span className="flex shrink-0 items-center gap-1">
                      {stepCount > 0 ? (
                        <span
                          className="rounded-full px-1.5 py-0.5 text-[11px] font-medium"
                          style={{
                            backgroundColor: 'var(--m3-primary-container)',
                            color: 'var(--m3-on-primary-container)'
                          }}
                        >
                          {t('sidepanel.composer.slashSteps', {
                            count: stepCount
                          })}
                        </span>
                      ) : null}
                      {item.boundDomain ? (
                        <span
                          className="max-w-[92px] truncate rounded-full px-1.5 py-0.5 font-mono text-[11px]"
                          style={{
                            backgroundColor: domainStatus.ok
                              ? 'var(--m3-ok-bg)'
                              : 'var(--m3-surface-high)',
                            color: domainStatus.ok
                              ? 'var(--m3-ok)'
                              : 'var(--m3-text-3)'
                          }}
                        >
                          {item.boundDomain}
                        </span>
                      ) : null}
                    </span>
                  </button>
                );
              })
            ) : (
              <div className="px-2 py-1.5 text-[11.5px] text-[var(--m3-text-3)]">
                {t('sidepanel.composer.slashEmpty')}
              </div>
            )}

            <div className="mt-1 px-2 py-1 text-[11px] font-semibold text-[var(--m3-text-3)]">
              {t('sidepanel.composer.slashAutomationTitle')}
            </div>
            <button
              type="button"
              onClick={() => {
                setSlashOpen(false);
                if (recordingWorkflow) {
                  void stopWorkflowRecording();
                } else {
                  void startWorkflowRecording();
                }
              }}
              className="flex w-full cursor-pointer items-center justify-between gap-2 rounded-[10px] border-0 bg-transparent px-2.5 py-2 text-left text-[12px] text-[var(--m3-text)] hover:bg-[var(--m3-surface)]"
            >
              <span>{t('sidepanel.composer.slashRecordLabel')}</span>
              <span
                className="text-[11px] font-medium"
                style={{
                  color: recordingWorkflow ? 'var(--m3-err)' : 'var(--m3-primary)'
                }}
              >
                {recordingWorkflow
                  ? t('sidepanel.composer.slashRecordActive', {
                      count: workflowRecordingState?.stepCount ?? 0
                    })
                  : t('sidepanel.composer.slashRecordIdle')}
              </span>
            </button>
            <button
              type="button"
              onClick={() => {
                setSlashOpen(false);
                openExtensionOptionsPage('security');
              }}
              className="flex w-full cursor-pointer items-center justify-between gap-2 rounded-[10px] border-0 bg-transparent px-2.5 py-2 text-left text-[12px] text-[var(--m3-text)] hover:bg-[var(--m3-surface)]"
            >
              <span>{t('sidepanel.composer.slashScheduleLabel')}</span>
              <span className="text-[11px] text-[var(--m3-primary)]">
                {t('sidepanel.composer.slashScheduleAction')}
              </span>
            </button>
            <button
              type="button"
              onClick={() => {
                setSlashOpen(false);
                void exportRecordedGif();
              }}
              className="flex w-full cursor-pointer items-center justify-between gap-2 rounded-[10px] border-0 bg-transparent px-2.5 py-2 text-left text-[12px] text-[var(--m3-text)] hover:bg-[var(--m3-surface)]"
            >
              <span>{t('sidepanel.composer.slashGifLabel')}</span>
              <span className="text-[11px] text-[var(--m3-text-3)]">
                {t('sidepanel.composer.slashGifAction')}
              </span>
            </button>
          </Popover.Content>
        </Popover.Portal>
      </Popover.Root>

      <M3Dialog
        open={fullAccessConfirmOpen}
        onOpenChange={setFullAccessConfirmOpen}
        title={t('sidepanel.composer.fullConfirmTitle')}
        description={t('sidepanel.composer.fullConfirmBody')}
      >
        <div className="mt-1 flex justify-end gap-2">
          <button
            type="button"
            onClick={() => setFullAccessConfirmOpen(false)}
            className="h-9 cursor-pointer rounded-full border-0 px-4 text-[12.5px] font-medium"
            style={{ backgroundColor: 'var(--m3-surface-high)', color: 'var(--m3-text)' }}
          >
            {t('common.action.cancel')}
          </button>
          <button
            type="button"
            onClick={() => {
              setFullAccessConfirmOpen(false);
              void setAgentPermissionMode('full');
              showToast(t('sidepanel.composer.toastPermissionFull'));
            }}
            className="h-9 cursor-pointer rounded-full border-0 px-5 text-[12.5px] font-medium"
            style={{ backgroundColor: 'var(--m3-primary)', color: 'var(--m3-on-primary)' }}
          >
            {t('sidepanel.composer.fullConfirmOk')}
          </button>
        </div>
      </M3Dialog>
    </div>
  );
});
