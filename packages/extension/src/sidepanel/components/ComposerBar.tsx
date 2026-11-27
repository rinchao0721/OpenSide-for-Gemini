import * as Popover from '@radix-ui/react-popover';
import Placeholder from '@tiptap/extension-placeholder';
import { EditorContent, useEditor } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import {
  Camera,
  Check,
  ChevronDown,
  Image as ImageIcon,
  Mic,
  Search,
  Send,
  Square,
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
import { M3Tooltip } from '../../components/M3Tooltip';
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
  const [slashOpen, setSlashOpen] = useState(false);
  const [slashQuery, setSlashQuery] = useState('');
  const [modelPopoverOpen, setModelPopoverOpen] = useState(false);
  const [modelSearch, setModelSearch] = useState('');

  const dictationRef = useRef<SpeechDictationController | null>(null);
  const voiceBaseTextRef = useRef('');

  const providers = useSettingsStore((s) => s.providers);
  const profiles = useSettingsStore((s) => s.profiles);
  const activeProfileId = useSettingsStore((s) => s.activeProfileId);
  const shortcuts = useSettingsStore((s) => s.shortcuts);
  const setActiveProfile = useSettingsStore((s) => s.setActiveProfile);
  const createProfile = useSettingsStore((s) => s.createProfile);
  const setActiveProfilePermissionMode = useSettingsStore(
    (s) => s.setActiveProfilePermissionMode
  );
  const updateActiveProfileRole = useSettingsStore((s) => s.updateActiveProfileRole);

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

  const activeProfile =
    profiles.find((p) => p.id === activeProfileId) ?? profiles[0];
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

  const currentModelKey = modelRefToKey(activeProfile.roles.navigator);
  const currentModelOption = modelOptions.find((m) => m.key === currentModelKey);
  const currentProviderName =
    currentModelOption?.providerName ??
    providers.find((p) => p.id === activeProfile.roles.navigator.providerId)?.name ??
    '未配置服务商';
  const currentModelDisplay =
    activeProfile.roles.navigator.modelId || '选择模型';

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
        placeholder: '输入指令，或输入 / 呼出快捷命令...'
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
              state.showToast('另一个标签组的任务正在运行，可先停止后再发起');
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
      stopAgentRun('用户已停止当前推理任务');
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
      showToast('当前环境不支持 Web Speech API 语音听写，请直接输入指令。');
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
      { lang: 'zh-CN', interimResults: true, continuous: true }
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
      className="relative shrink-0 px-2.5 pb-2.5 pt-2"
      style={{
        backgroundColor: 'var(--m3-bg)',
        borderTop: '1px solid var(--m3-outline)'
      }}
    >
      {attachments.length > 0 ? (
        <div className="mb-1.5 flex flex-wrap items-center gap-1.5">
          {attachments.map((att) => (
            <span
              key={att.id}
              className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[10.5px] text-[var(--m3-text-2)]"
              style={{ backgroundColor: 'var(--m3-surface-high)' }}
            >
              <span>{att.name}</span>
              <button
                type="button"
                onClick={() => removeAttachment(att.id)}
                aria-label="移除附件"
                className="inline-flex cursor-pointer items-center border-0 bg-transparent p-0 text-[var(--m3-text-3)] hover:text-[var(--m3-err)]"
              >
                <X size={11} />
              </button>
            </span>
          ))}
        </div>
      ) : null}

      {isOtherSessionRunning ? (
        <div
          className="mb-1.5 flex items-center justify-between gap-2 rounded-[10px] px-2.5 py-1.5 text-[11px]"
          style={{
            backgroundColor: 'var(--m3-surface-high)',
            color: 'var(--m3-text-2)'
          }}
        >
          <span className="truncate">另一个标签组的任务正在运行，可先停止后再发起</span>
          <button
            type="button"
            onClick={() => stopAgentRun('用户已停止推理任务')}
            className="shrink-0 cursor-pointer rounded-full border-0 px-2 py-0.5 text-[10.5px] font-medium"
            style={{
              backgroundColor: 'var(--m3-err-bg)',
              color: 'var(--m3-err)'
            }}
          >
            停止
          </button>
        </div>
      ) : null}

      <div
        className="flex flex-col gap-1.5 rounded-[18px] px-2.5 pb-2 pt-2 transition-shadow focus-within:shadow-[inset_0_0_0_1.5px_var(--m3-primary)]"
        style={{ backgroundColor: 'var(--m3-surface)' }}
      >
        <div className="tiptap-editor-host px-0.5">
          <EditorContent editor={editor} />
        </div>

        <div className="flex items-center justify-between gap-1">
          <div className="flex min-w-0 flex-1 items-center gap-1">
            {/* Slash 快捷菜单 Popover */}
            <Popover.Root open={slashOpen} onOpenChange={setSlashOpen}>
              <Popover.Trigger asChild>
                <button
                  type="button"
                  title="快捷指令"
                  className="inline-flex h-6 shrink-0 cursor-pointer items-center rounded-full border-0 px-2 text-[11px] font-medium transition-colors hover:bg-[var(--m3-surface-highest)]"
                  style={{
                    backgroundColor: 'var(--m3-surface-high)',
                    color: 'var(--m3-text-2)'
                  }}
                >
                  /
                </button>
              </Popover.Trigger>
              <Popover.Portal>
                <Popover.Content
                  side="top"
                  align="start"
                  sideOffset={8}
                  className="z-50 max-h-64 w-[310px] overflow-y-auto rounded-[14px] p-2 outline-none"
                  style={{
                    backgroundColor: 'var(--m3-bg)',
                    color: 'var(--m3-text)',
                    border: '1px solid var(--m3-outline)',
                    boxShadow: 'var(--m3-shadow-pop)'
                  }}
                >
                  <div className="px-2 py-1 text-[10px] font-semibold text-[var(--m3-text-3)]">
                    常用快捷指令 Shortcuts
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
                          className="flex w-full cursor-pointer items-center justify-between gap-2 rounded-[9px] border-0 bg-transparent px-2 py-1.5 text-left text-[11.5px] text-[var(--m3-text)] hover:bg-[var(--m3-surface)]"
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
                                className="rounded-full px-1.5 py-0.5 text-[9.5px] font-medium"
                                style={{
                                  backgroundColor: 'var(--m3-primary-container)',
                                  color: 'var(--m3-on-primary-container)'
                                }}
                              >
                                {stepCount} 步
                              </span>
                            ) : null}
                            {item.boundDomain ? (
                              <span
                                className="max-w-[92px] truncate rounded-full px-1.5 py-0.5 font-mono text-[9.5px]"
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
                    <div className="px-2 py-1.5 text-[11px] text-[var(--m3-text-3)]">
                      未匹配到可用快捷指令
                    </div>
                  )}

                  <div className="mt-1 px-2 py-1 text-[10px] font-semibold text-[var(--m3-text-3)]">
                    自动化与工作流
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
                    className="flex w-full cursor-pointer items-center justify-between gap-2 rounded-[9px] border-0 bg-transparent px-2 py-1.5 text-left text-[11.5px] text-[var(--m3-text)] hover:bg-[var(--m3-surface)]"
                  >
                    <span>Record workflow</span>
                    <span
                      className="text-[10px] font-medium"
                      style={{
                        color: recordingWorkflow
                          ? 'var(--m3-err)'
                          : 'var(--m3-primary)'
                      }}
                    >
                      {recordingWorkflow
                        ? `停止录制 (${workflowRecordingState?.stepCount ?? 0} 步)`
                        : '录制操作'}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setSlashOpen(false);
                      openExtensionOptionsPage('security');
                    }}
                    className="flex w-full cursor-pointer items-center justify-between gap-2 rounded-[9px] border-0 bg-transparent px-2 py-1.5 text-left text-[11.5px] text-[var(--m3-text)] hover:bg-[var(--m3-surface)]"
                  >
                    <span>Schedule task</span>
                    <span className="text-[10px] text-[var(--m3-primary)]">
                      定时任务
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setSlashOpen(false);
                      void exportRecordedGif();
                    }}
                    className="flex w-full cursor-pointer items-center justify-between gap-2 rounded-[9px] border-0 bg-transparent px-2 py-1.5 text-left text-[11.5px] text-[var(--m3-text)] hover:bg-[var(--m3-surface)]"
                  >
                    <span>导出操作 GIF</span>
                    <span className="text-[10px] text-[var(--m3-text-3)]">
                      回放导出
                    </span>
                  </button>
                </Popover.Content>
              </Popover.Portal>
            </Popover.Root>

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
                  title={`${activeProfile.name} · ${currentProviderName}`}
                  className="inline-flex h-6 max-w-[156px] min-w-0 shrink cursor-pointer items-center gap-1 rounded-full border-0 px-2 text-[10.5px] font-medium transition-colors hover:bg-[var(--m3-surface-highest)]"
                  style={{
                    backgroundColor: 'var(--m3-surface-high)',
                    color: 'var(--m3-text-2)'
                  }}
                >
                  <span className="truncate">{currentModelDisplay}</span>
                  <ChevronDown size={11} className="shrink-0 opacity-70" />
                </button>
              </Popover.Trigger>
              <Popover.Portal>
                <Popover.Content
                  side="top"
                  align="start"
                  sideOffset={8}
                  className="z-50 flex max-h-80 w-[320px] flex-col rounded-[14px] p-2 outline-none"
                  style={{
                    backgroundColor: 'var(--m3-bg)',
                    color: 'var(--m3-text)',
                    border: '1px solid var(--m3-outline)',
                    boxShadow: 'var(--m3-shadow-pop)'
                  }}
                >
                  {/* 顶部模型搜索栏 */}
                  <div className="relative mb-1.5 shrink-0">
                    <Search
                      size={12}
                      className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--m3-text-3)]"
                    />
                    <input
                      type="text"
                      value={modelSearch}
                      onChange={(e) => setModelSearch(e.target.value)}
                      placeholder="搜索已启用模型或服务商..."
                      className="h-7.5 w-full rounded-full border border-transparent pl-7 pr-3 text-[11px] outline-none focus:border-[var(--m3-primary)]"
                      style={{
                        backgroundColor: 'var(--m3-surface)',
                        color: 'var(--m3-text)'
                      }}
                    />
                  </div>

                  {/* 已启用模型列表 */}
                  <div className="flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto">
                    {filteredModels.length > 0 ? (
                      filteredModels.map((m) => {
                        const isActive = m.key === currentModelKey;
                        return (
                          <button
                            key={m.key}
                            type="button"
                            onClick={() => {
                              updateActiveProfileRole(
                                'navigator',
                                keyToModelRef(m.key)
                              );
                              setModelPopoverOpen(false);
                              showToast(`已切换模型：${m.label}`);
                            }}
                            className="flex w-full cursor-pointer items-center justify-between gap-2 rounded-[9px] border-0 px-2 py-1.5 text-left text-[11.5px] hover:bg-[var(--m3-surface)]"
                            style={{
                              backgroundColor: isActive
                                ? 'var(--m3-primary-container)'
                                : 'transparent',
                              color: isActive
                                ? 'var(--m3-on-primary-container)'
                                : 'var(--m3-text)'
                            }}
                          >
                            <span className="min-w-0 truncate font-mono text-[11px] font-medium">
                              {m.modelId}
                            </span>
                            <span className="flex shrink-0 items-center gap-1.5 text-[10px]">
                              <span className="max-w-[84px] truncate opacity-75">
                                {m.providerName}
                              </span>
                              {m.supportsVision ? (
                                <span
                                  title="支持图片读取"
                                  className="inline-flex items-center"
                                  style={{ color: 'var(--m3-primary)' }}
                                >
                                  <ImageIcon size={12} />
                                </span>
                              ) : (
                                <span
                                  className="rounded px-1 py-0.5 text-[9.5px]"
                                  style={{
                                    backgroundColor: 'var(--m3-surface-high)',
                                    color: 'var(--m3-text-3)'
                                  }}
                                >
                                  仅文本
                                </span>
                              )}
                              {isActive ? <Check size={11} /> : null}
                            </span>
                          </button>
                        );
                      })
                    ) : (
                      <div className="px-2 py-2 text-center text-[11px] text-[var(--m3-text-3)]">
                        {modelOptions.length === 0
                          ? '暂无已启用模型，请在配置中心开启服务商'
                          : '未找到匹配的已启用模型'}
                      </div>
                    )}
                  </div>

                  {/* 底部紧凑场景方案单行胶囊切换 */}
                  <div
                    className="mt-1.5 shrink-0 pt-2"
                    style={{ borderTop: '1px solid var(--m3-outline)' }}
                  >
                    <div className="mb-1 flex items-center justify-between px-1">
                      <span className="text-[10px] font-semibold text-[var(--m3-text-3)]">
                        场景方案
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          createProfile();
                          setModelPopoverOpen(false);
                          showToast('已创建并切换至新方案');
                        }}
                        className="cursor-pointer border-0 bg-transparent p-0 text-[10px] font-semibold text-[var(--m3-primary)]"
                      >
                        + 新建
                      </button>
                    </div>
                    <div className="flex items-center gap-1 overflow-x-auto pb-0.5">
                      {profiles.map((p) => {
                        const isActive = p.id === activeProfile.id;
                        return (
                          <button
                            key={p.id}
                            type="button"
                            onClick={() => {
                              setActiveProfile(p.id);
                              showToast(`已切换方案：${p.name}`);
                            }}
                            className="inline-flex h-6 shrink-0 cursor-pointer items-center rounded-full border-0 px-2.5 text-[10.5px] font-medium whitespace-nowrap"
                            style={{
                              backgroundColor: isActive
                                ? 'var(--m3-primary-container)'
                                : 'var(--m3-surface)',
                              color: isActive
                                ? 'var(--m3-on-primary-container)'
                                : 'var(--m3-text-2)'
                            }}
                          >
                            {p.name}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </Popover.Content>
              </Popover.Portal>
            </Popover.Root>

            {/* 权限模式快切胶囊 */}
            <button
              type="button"
              onClick={() => {
                const next =
                  activeProfile.permissionMode === 'ask' ? 'auto' : 'ask';
                setActiveProfilePermissionMode(next);
                showToast(
                  next === 'auto' ? '已切换为自动托管' : '已切换为执行前询问'
                );
              }}
              className="inline-flex h-6 shrink-0 cursor-pointer items-center rounded-full border-0 px-2 text-[10.5px] font-medium transition-colors"
              style={{
                backgroundColor:
                  activeProfile.permissionMode === 'auto'
                    ? 'var(--m3-ok-bg)'
                    : 'var(--m3-surface-high)',
                color:
                  activeProfile.permissionMode === 'auto'
                    ? 'var(--m3-ok)'
                    : 'var(--m3-text-2)'
              }}
              title="切换执行权限模式"
            >
              {activeProfile.permissionMode === 'auto'
                ? '自动托管'
                : '执行前询问'}
            </button>
          </div>

          <div className="flex shrink-0 items-center gap-1">
            <M3Tooltip label="附加当前页截屏">
              <button
                type="button"
                onClick={() => void capturePageAttachment()}
                aria-label="附加截屏"
                className="inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-full border-0 bg-transparent text-[var(--m3-text-2)] hover:bg-[var(--m3-surface-high)] hover:text-[var(--m3-text)]"
              >
                <Camera size={14} />
              </button>
            </M3Tooltip>

            <M3Tooltip label={voiceListening ? '点击完成转写' : '语音听写'}>
              <button
                type="button"
                onClick={handleVoiceClick}
                aria-label="语音听写"
                className="inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-full border-0 bg-transparent text-[var(--m3-text-2)] hover:bg-[var(--m3-surface-high)] hover:text-[var(--m3-text)]"
              >
                {voiceListening ? (
                  <span className="inline-flex h-3 items-center gap-0.5">
                    <span className="voice-bar" />
                    <span className="voice-bar" />
                    <span className="voice-bar" />
                  </span>
                ) : (
                  <Mic size={14} />
                )}
              </button>
            </M3Tooltip>

            <button
              type="button"
              disabled={isOtherSessionRunning}
              onClick={handleSubmitOrStop}
              aria-label={isBusy ? '停止当前任务' : '发送消息'}
              className="inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-full border-0 transition-transform hover:scale-105 disabled:cursor-not-allowed disabled:opacity-45 disabled:hover:scale-100"
              style={{
                backgroundColor: isBusy
                  ? 'var(--m3-err)'
                  : 'var(--m3-primary)',
                color: isBusy ? '#FFFFFF' : 'var(--m3-on-primary)'
              }}
            >
              {isBusy ? <Square size={11} fill="currentColor" /> : <Send size={13} />}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
});
