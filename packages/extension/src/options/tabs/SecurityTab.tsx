import { useState } from 'react';
import { X } from 'lucide-react';
import { M3Switch } from '../../components/M3Switch';
import { useSettingsStore } from '../../stores/settingsStore';

export function SecurityTab({ onNotify }: { onNotify: (msg: string) => void }) {
  const security = useSettingsStore((s) => s.security);
  const shortcuts = useSettingsStore((s) => s.shortcuts);
  const scheduledTasks = useSettingsStore((s) => s.scheduledTasks);

  const addBlockedDomain = useSettingsStore((s) => s.addBlockedDomain);
  const removeBlockedDomain = useSettingsStore((s) => s.removeBlockedDomain);
  const removeAllowedDomain = useSettingsStore((s) => s.removeAllowedDomain);
  const setRedactSensitiveFields = useSettingsStore(
    (s) => s.setRedactSensitiveFields
  );
  const toggleShortcut = useSettingsStore((s) => s.toggleShortcut);
  const toggleScheduledTask = useSettingsStore((s) => s.toggleScheduledTask);

  const [newRule, setNewRule] = useState('');
  const [recording, setRecording] = useState(false);

  const handleAddRule = () => {
    const clean = newRule.trim();
    if (!clean) return;
    addBlockedDomain(clean);
    setNewRule('');
    onNotify(`已添加高危拦截规则：${clean}`);
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-4">
      {/* 本地高危域名黑名单 */}
      <div
        className="flex flex-col gap-2.5 rounded-[14px] p-3.5"
        style={{ backgroundColor: 'var(--m3-surface)' }}
      >
        <div className="text-[12.5px] font-semibold text-[var(--m3-text)]">
          高危域名本地硬拦截黑名单
        </div>
        <div className="text-[11px] text-[var(--m3-text-2)]">
          黑名单规则在本地安全网关直接生效，禁止任何 DOM 读取或脚本注入，优先级高于白名单。
        </div>

        <div className="flex flex-wrap gap-1.5">
          {security.blockedDomains.map((domain) => (
            <span
              key={domain}
              className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 font-mono text-[11px]"
              style={{
                backgroundColor: 'var(--m3-bg)',
                color: 'var(--m3-text)'
              }}
            >
              <span>{domain}</span>
              <button
                type="button"
                onClick={() => removeBlockedDomain(domain)}
                aria-label={`移除规则 ${domain}`}
                className="inline-flex cursor-pointer items-center border-0 bg-transparent p-0 text-[var(--m3-text-3)] hover:text-[var(--m3-err)]"
              >
                <X size={12} />
              </button>
            </span>
          ))}
        </div>

        <div className="flex items-center gap-2">
          <input
            type="text"
            value={newRule}
            onChange={(e) => setNewRule(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') handleAddRule();
            }}
            placeholder="添加拦截规则，如 *.corp-sso.*"
            className="h-8 min-w-0 flex-1 rounded-[10px] border border-transparent px-2.5 text-[11.5px] outline-none focus:border-[var(--m3-primary)]"
            style={{
              backgroundColor: 'var(--m3-bg)',
              color: 'var(--m3-text)'
            }}
          />
          <button
            type="button"
            onClick={handleAddRule}
            className="h-8 shrink-0 cursor-pointer rounded-full border-0 px-3.5 text-[11px] font-medium"
            style={{
              backgroundColor: 'var(--m3-primary)',
              color: 'var(--m3-on-primary)'
            }}
          >
            添加规则
          </button>
        </div>
      </div>

      {/* 已授权白名单 */}
      <div
        className="flex flex-col gap-2.5 rounded-[14px] p-3.5"
        style={{ backgroundColor: 'var(--m3-surface)' }}
      >
        <div className="text-[12.5px] font-semibold text-[var(--m3-text)]">
          已授权站点白名单（与侧边栏“本站始终允许”实时同步）
        </div>
        {security.allowedDomains.length === 0 ? (
          <div className="text-[11px] text-[var(--m3-text-2)]">
            当前暂无永久放行站点，可在侧边栏运行演示审批时点击“本站始终允许”写入。
          </div>
        ) : (
          <div className="flex flex-wrap gap-1.5">
            {security.allowedDomains.map((domain) => (
              <span
                key={domain}
                className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 font-mono text-[11px]"
                style={{
                  backgroundColor: 'var(--m3-bg)',
                  color: 'var(--m3-text)'
                }}
              >
                <span>{domain}</span>
                <button
                  type="button"
                  onClick={() => {
                    removeAllowedDomain(domain);
                    onNotify(`已撤销 ${domain} 白名单授权`);
                  }}
                  aria-label={`移除授权 ${domain}`}
                  className="inline-flex cursor-pointer items-center border-0 bg-transparent p-0 text-[var(--m3-text-3)] hover:text-[var(--m3-err)]"
                >
                  <X size={12} />
                </button>
              </span>
            ))}
          </div>
        )}
      </div>

      {/* 敏感输入框脱敏 */}
      <div
        className="flex items-center justify-between gap-3 rounded-[14px] p-3.5"
        style={{ backgroundColor: 'var(--m3-surface)' }}
      >
        <div>
          <div className="text-[12.5px] font-semibold text-[var(--m3-text)]">
            敏感输入框自动脱敏
          </div>
          <div className="mt-0.5 text-[11px] text-[var(--m3-text-2)]">
            在 <span className="font-mono">read_page</span> 与{' '}
            <span className="font-mono">computer (screenshot)</span>{' '}
            采集前自动遮罩密码框及令牌字段。
          </div>
        </div>
        <M3Switch
          ariaLabel="敏感输入框自动脱敏"
          checked={security.redactSensitiveFields}
          onCheckedChange={setRedactSensitiveFields}
        />
      </div>

      {/* Shortcuts、工作流录制与定时任务 */}
      <div
        className="flex flex-col gap-2 rounded-[14px] p-3.5"
        style={{ backgroundColor: 'var(--m3-surface)' }}
      >
        <div className="text-[12.5px] font-semibold text-[var(--m3-text)]">
          Shortcuts 快捷指令、录制器与定时任务
        </div>

        {shortcuts.map((item) => (
          <div
            key={item.id}
            className="flex items-center justify-between gap-3 rounded-[10px] px-3 py-2"
            style={{ backgroundColor: 'var(--m3-bg)' }}
          >
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-1.5 text-[11.5px] font-semibold text-[var(--m3-text)]">
                <span
                  className="rounded px-1.5 py-0.5 font-mono text-[10.5px]"
                  style={{
                    backgroundColor: 'var(--m3-surface-high)',
                    color: 'var(--m3-primary)'
                  }}
                >
                  {item.command}
                </span>
                <span>{item.title}</span>
                <span className="text-[10.5px] font-normal text-[var(--m3-text-3)]">
                  · {item.boundDomain || '全部受控站点'} · {item.runCount} 次
                </span>
              </div>
              <div className="mt-0.5 truncate text-[11px] text-[var(--m3-text-2)]">
                {item.prompt}
              </div>
            </div>
            <M3Switch
              ariaLabel={`启停指令 ${item.command}`}
              checked={item.enabled}
              onCheckedChange={() => toggleShortcut(item.id)}
            />
          </div>
        ))}

        <div
          className="flex items-center justify-between gap-3 rounded-[10px] px-3 py-2"
          style={{ backgroundColor: 'var(--m3-bg)' }}
        >
          <div>
            <div className="text-[11.5px] font-semibold text-[var(--m3-text)]">
              Record workflow 操作录制器
            </div>
            <div className="text-[11px] text-[var(--m3-text-2)]">
              录制当前标签页交互动作并沉淀为可复用的斜杠命令。
            </div>
          </div>
          <button
            type="button"
            onClick={() => {
              const next = !recording;
              setRecording(next);
              onNotify(
                next
                  ? '已启动 Record workflow 操作录制（阶段 5 接入完整录屏导出）'
                  : '录制序列已保存'
              );
            }}
            className="h-7 shrink-0 cursor-pointer rounded-full border-0 px-3 text-[11px] font-medium"
            style={{
              backgroundColor: recording
                ? 'var(--m3-err-bg)'
                : 'var(--m3-primary-container)',
              color: recording
                ? 'var(--m3-err)'
                : 'var(--m3-on-primary-container)'
            }}
          >
            {recording ? '停止录制' : '开始录制'}
          </button>
        </div>

        {scheduledTasks.map((task) => (
          <div
            key={task.id}
            className="flex items-center justify-between gap-3 rounded-[10px] px-3 py-2"
            style={{ backgroundColor: 'var(--m3-bg)' }}
          >
            <div className="min-w-0">
              <div className="text-[11.5px] font-semibold text-[var(--m3-text)]">
                {task.title}
              </div>
              <div className="mt-0.5 text-[11px] text-[var(--m3-text-2)]">
                {task.cronLabel} · 上次运行：{task.lastRunAt || '尚未执行'}
              </div>
            </div>
            <M3Switch
              ariaLabel={`启停定时任务 ${task.title}`}
              checked={task.enabled}
              onCheckedChange={() => toggleScheduledTask(task.id)}
            />
          </div>
        ))}
      </div>
    </div>
  );
}
