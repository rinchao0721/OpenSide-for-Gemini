import * as Popover from '@radix-ui/react-popover';
import Placeholder from '@tiptap/extension-placeholder';
import { EditorContent, useEditor } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import {
  Camera,
  Check,
  ChevronDown,
  Mic,
  Send,
  Square,
  X
} from 'lucide-react';
import { useImperativeHandle, useState, forwardRef } from 'react';
import { M3Tooltip } from '../../components/M3Tooltip';
import { openExtensionOptionsPage } from '../../lib/chrome';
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
  const [profileOpen, setProfileOpen] = useState(false);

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

  const demoStatus = useSessionStore((s) => s.demoStatus);
  const agentRunning = useSessionStore((s) => s.agentRunning);
  const attachments = useSessionStore((s) => s.attachments);
  const voiceListening = useSessionStore((s) => s.voiceListening);
  const capturePageAttachment = useSessionStore((s) => s.capturePageAttachment);
  const removeAttachment = useSessionStore((s) => s.removeAttachment);
  const toggleVoiceListening = useSessionStore((s) => s.toggleVoiceListening);
  const toggleWorkflowRecording = useSessionStore((s) => s.toggleWorkflowRecording);
  const sendUserPrompt = useSessionStore((s) => s.sendUserPrompt);
  const stopAgentRun = useSessionStore((s) => s.stopAgentRun);
  const stopPageDemo = useSessionStore((s) => s.stopPageDemo);
  const showToast = useSessionStore((s) => s.showToast);

  const activeProfile =
    profiles.find((p) => p.id === activeProfileId) ?? profiles[0];
  const modelOptions = getEnabledModelOptions(providers);
  const currentNavigatorKey = modelRefToKey(activeProfile.roles.navigator);
  const isBusy =
    agentRunning || demoStatus === 'running' || demoStatus === 'waiting_permission';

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
          if (state.agentRunning) return true;
          const currentText = view.state.doc.textContent.trim();
          if (currentText) {
            void state.sendUserPrompt(currentText);
            view.dispatch(
              view.state.tr.delete(0, view.state.doc.content.size)
            );
            setSlashOpen(false);
          }
          return true;
        }
        return false;
      }
    },
    onUpdate: ({ editor: ed }) => {
      const val = ed.getText();
      if (val === '/') {
        setProfileOpen(false);
        setSlashOpen(true);
      } else if (!val.startsWith('/')) {
        setSlashOpen(false);
      }
    }
  });

  useImperativeHandle(ref, () => ({
    focusWithPlaceholder: () => {
      editor?.commands.focus('end');
    }
  }));

  const handleSubmitOrStop = () => {
    if (agentRunning) {
      stopAgentRun('用户已停止当前推理任务');
      return;
    }
    if (demoStatus === 'running' || demoStatus === 'waiting_permission') {
      stopPageDemo('用户已点击停止按钮中止操作');
      return;
    }
    const text = editor?.getText().trim() ?? '';
    if (!text) return;
    void sendUserPrompt(text);
    editor?.commands.clearContent();
    setSlashOpen(false);
  };

  const handleInsertSlashCommand = (commandText: string) => {
    setSlashOpen(false);
    editor?.commands.setContent({
      type: 'doc',
      content: [
        {
          type: 'paragraph',
          content: [{ type: 'text', text: `${commandText} ` }]
        }
      ]
    });
    editor?.commands.focus('end');
  };

  const handleVoiceClick = () => {
    const transcript = toggleVoiceListening();
    if (transcript) {
      editor?.commands.setContent({
        type: 'doc',
        content: [
          {
            type: 'paragraph',
            content: [{ type: 'text', text: transcript }]
          }
        ]
      });
      editor?.commands.focus('end');
    }
  };

  const enabledShortcuts = shortcuts.filter((item) => item.enabled);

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
                  title="Slash 快捷指令"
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
                  {enabledShortcuts.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => handleInsertSlashCommand(item.command)}
                      className="flex w-full cursor-pointer items-center justify-between gap-2 rounded-[9px] border-0 bg-transparent px-2 py-1.5 text-left text-[11.5px] text-[var(--m3-text)] hover:bg-[var(--m3-surface)]"
                    >
                      <span className="truncate">
                        {item.command} {item.title}
                      </span>
                      <span className="shrink-0 text-[10px] text-[var(--m3-text-3)]">
                        Shortcut
                      </span>
                    </button>
                  ))}

                  <div className="mt-1 px-2 py-1 text-[10px] font-semibold text-[var(--m3-text-3)]">
                    自动化与工作流
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setSlashOpen(false);
                      toggleWorkflowRecording();
                    }}
                    className="flex w-full cursor-pointer items-center justify-between gap-2 rounded-[9px] border-0 bg-transparent px-2 py-1.5 text-left text-[11.5px] text-[var(--m3-text)] hover:bg-[var(--m3-surface)]"
                  >
                    <span>Record workflow</span>
                    <span className="text-[10px] text-[var(--m3-primary)]">
                      录制操作
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setSlashOpen(false);
                      openExtensionOptionsPage();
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
                      showToast('正在生成操作回放 GIF 摘要（阶段 5 激活完整导出）');
                    }}
                    className="flex w-full cursor-pointer items-center justify-between gap-2 rounded-[9px] border-0 bg-transparent px-2 py-1.5 text-left text-[11.5px] text-[var(--m3-text)] hover:bg-[var(--m3-surface)]"
                  >
                    <span>导出操作 GIF</span>
                    <span className="text-[10px] text-[var(--m3-text-3)]">
                      回放录制
                    </span>
                  </button>
                </Popover.Content>
              </Popover.Portal>
            </Popover.Root>

            {/* S2 Profile + 活跃模型快切胶囊 */}
            <Popover.Root open={profileOpen} onOpenChange={setProfileOpen}>
              <Popover.Trigger asChild>
                <button
                  type="button"
                  title="切换 Profile 或 Navigator 模型"
                  className="inline-flex h-6 max-w-[144px] min-w-0 shrink cursor-pointer items-center gap-1 rounded-full border-0 px-2 text-[10.5px] font-medium transition-colors hover:bg-[var(--m3-surface-highest)]"
                  style={{
                    backgroundColor: 'var(--m3-surface-high)',
                    color: 'var(--m3-text-2)'
                  }}
                >
                  <span className="truncate">{activeProfile.name}</span>
                  <ChevronDown size={11} className="shrink-0 opacity-70" />
                </button>
              </Popover.Trigger>
              <Popover.Portal>
                <Popover.Content
                  side="top"
                  align="start"
                  sideOffset={8}
                  className="z-50 max-h-72 w-[310px] overflow-y-auto rounded-[14px] p-2 outline-none"
                  style={{
                    backgroundColor: 'var(--m3-bg)',
                    color: 'var(--m3-text)',
                    border: '1px solid var(--m3-outline)',
                    boxShadow: 'var(--m3-shadow-pop)'
                  }}
                >
                  <div className="flex items-center justify-between px-2 py-1">
                    <span className="text-[10px] font-semibold text-[var(--m3-text-3)]">
                      Profile 方案一键切换
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        createProfile();
                        setProfileOpen(false);
                        showToast('已创建并切换至新 Profile');
                      }}
                      className="cursor-pointer border-0 bg-transparent p-0 text-[10.5px] font-semibold text-[var(--m3-primary)]"
                    >
                      + 新建 Profile
                    </button>
                  </div>

                  {profiles.map((p) => {
                    const isActive = p.id === activeProfile.id;
                    return (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => {
                          setActiveProfile(p.id);
                          setProfileOpen(false);
                          showToast(`已切换 Profile：${p.name}`);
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
                        <span className="truncate font-medium">{p.name}</span>
                        <span className="shrink-0 text-[10px] opacity-80">
                          {p.permissionMode === 'auto' ? '自动' : '询问'}
                        </span>
                      </button>
                    );
                  })}

                  <div
                    className="mt-1.5 px-2 pb-1 pt-2 text-[10px] font-semibold text-[var(--m3-text-3)]"
                    style={{ borderTop: '1px solid var(--m3-outline)' }}
                  >
                    已启用模型直选 (Navigator)
                  </div>

                  {modelOptions.length > 0 ? (
                    modelOptions.map((m) => {
                      const isActive = m.key === currentNavigatorKey;
                      return (
                        <button
                          key={m.key}
                          type="button"
                          onClick={() => {
                            updateActiveProfileRole(
                              'navigator',
                              keyToModelRef(m.key)
                            );
                            setProfileOpen(false);
                            showToast(`已切换主模型：${m.label}`);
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
                          <span className="truncate">{m.modelId}</span>
                          <span className="flex shrink-0 items-center gap-1 text-[10px] opacity-75">
                            <span>{m.providerName}</span>
                            {isActive ? <Check size={11} /> : null}
                          </span>
                        </button>
                      );
                    })
                  ) : (
                    <div className="px-2 py-1.5 text-[11px] text-[var(--m3-text-3)]">
                      暂无已启用模型，请在配置中心开启服务商
                    </div>
                  )}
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
              onClick={handleSubmitOrStop}
              aria-label={isBusy ? '停止当前任务' : '发送消息'}
              className="inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-full border-0 transition-transform hover:scale-105"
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
