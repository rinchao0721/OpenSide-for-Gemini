import { Copy, Plus, Trash2 } from 'lucide-react';
import { M3Select } from '../../components/M3Select';
import { M3Switch } from '../../components/M3Switch';
import {
  getEnabledModelOptions,
  keyToModelRef,
  modelRefToKey,
  useSettingsStore
} from '../../stores/settingsStore';

export function RoutingTab({ onNotify }: { onNotify: (msg: string) => void }) {
  const providers = useSettingsStore((s) => s.providers);
  const profiles = useSettingsStore((s) => s.profiles);
  const activeProfileId = useSettingsStore((s) => s.activeProfileId);

  const setActiveProfile = useSettingsStore((s) => s.setActiveProfile);
  const createProfile = useSettingsStore((s) => s.createProfile);
  const cloneActiveProfile = useSettingsStore((s) => s.cloneActiveProfile);
  const deleteProfile = useSettingsStore((s) => s.deleteProfile);
  const updateActiveProfile = useSettingsStore((s) => s.updateActiveProfile);
  const setActiveProfilePermissionMode = useSettingsStore(
    (s) => s.setActiveProfilePermissionMode
  );
  const updateActiveProfileRole = useSettingsStore((s) => s.updateActiveProfileRole);
  const setPlannerThinking = useSettingsStore((s) => s.setPlannerThinking);
  const updateActiveProfileAutoApprove = useSettingsStore(
    (s) => s.updateActiveProfileAutoApprove
  );

  const activeProfile =
    profiles.find((p) => p.id === activeProfileId) ?? profiles[0];
  const modelOptions = getEnabledModelOptions(providers).map((m) => ({
    value: m.key,
    label: m.label
  }));

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-4">
      {/* Profile 方案管理 */}
      <div
        className="flex flex-col gap-2.5 rounded-[14px] p-3.5"
        style={{ backgroundColor: 'var(--m3-surface)' }}
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="text-[12.5px] font-semibold text-[var(--m3-text)]">
              Profile 方案管理（与侧边栏 S2 抽屉实时同步）
            </div>
            <div className="text-[11px] text-[var(--m3-text-2)]">
              为不同工作流绑定独立的主模型、定位模型与站点审批策略。
            </div>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => {
                createProfile();
                onNotify('已创建新 Profile 方案');
              }}
              className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-full border-0 px-3 text-[11px] font-medium"
              style={{
                backgroundColor: 'var(--m3-primary-container)',
                color: 'var(--m3-on-primary-container)'
              }}
            >
              <Plus size={12} />
              <span>新建</span>
            </button>
            <button
              type="button"
              onClick={() => {
                cloneActiveProfile();
                onNotify('已复制当前 Profile');
              }}
              className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-full border-0 px-3 text-[11px] font-medium"
              style={{
                backgroundColor: 'var(--m3-surface-high)',
                color: 'var(--m3-text)'
              }}
            >
              <Copy size={11} />
              <span>复制</span>
            </button>
            <button
              type="button"
              disabled={profiles.length <= 1}
              onClick={() => {
                deleteProfile(activeProfile.id);
                onNotify('已删除该 Profile');
              }}
              className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-full border-0 px-3 text-[11px] font-medium disabled:cursor-not-allowed disabled:opacity-45"
              style={{
                backgroundColor: 'var(--m3-err-bg)',
                color: 'var(--m3-err)'
              }}
            >
              <Trash2 size={11} />
              <span>删除</span>
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {profiles.map((p) => {
            const isActive = p.id === activeProfile.id;
            return (
              <button
                key={p.id}
                type="button"
                onClick={() => setActiveProfile(p.id)}
                className="inline-flex h-7 cursor-pointer items-center rounded-full border-0 px-3 text-[11px] font-medium transition-colors"
                style={{
                  backgroundColor: isActive
                    ? 'var(--m3-primary)'
                    : 'var(--m3-surface-high)',
                  color: isActive ? 'var(--m3-on-primary)' : 'var(--m3-text)'
                }}
              >
                {p.name}
              </button>
            );
          })}
        </div>

        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          <div>
            <label className="mb-1 block text-[10.5px] font-semibold text-[var(--m3-text-2)]">
              方案名称
            </label>
            <input
              type="text"
              value={activeProfile.name}
              onChange={(e) => updateActiveProfile({ name: e.target.value })}
              className="h-8 w-full rounded-[10px] border border-transparent px-2.5 text-[11.5px] outline-none focus:border-[var(--m3-primary)]"
              style={{
                backgroundColor: 'var(--m3-bg)',
                color: 'var(--m3-text)'
              }}
            />
          </div>
          <div>
            <label className="mb-1 block text-[10.5px] font-semibold text-[var(--m3-text-2)]">
              场景说明
            </label>
            <input
              type="text"
              value={activeProfile.description ?? ''}
              onChange={(e) =>
                updateActiveProfile({ description: e.target.value })
              }
              className="h-8 w-full rounded-[10px] border border-transparent px-2.5 text-[11.5px] outline-none focus:border-[var(--m3-primary)]"
              style={{
                backgroundColor: 'var(--m3-bg)',
                color: 'var(--m3-text)'
              }}
            />
          </div>
        </div>
      </div>

      {/* 多角色独立路由 */}
      <div
        className="flex flex-col gap-2.5 rounded-[14px] p-3.5"
        style={{ backgroundColor: 'var(--m3-surface)' }}
      >
        <div className="text-[12.5px] font-semibold text-[var(--m3-text)]">
          多角色独立路由
        </div>

        <div>
          <label className="mb-1 block text-[10.5px] font-semibold text-[var(--m3-text-2)]">
            主对话与执行器（Navigator）
          </label>
          <M3Select
            ariaLabel="Navigator 模型"
            value={modelRefToKey(activeProfile.roles.navigator)}
            onValueChange={(val) =>
              updateActiveProfileRole('navigator', keyToModelRef(val))
            }
            options={modelOptions}
            placeholder="请先在模型服务中启用模型"
          />
        </div>

        <div
          className="flex flex-col gap-2 rounded-xl p-2.5"
          style={{ backgroundColor: 'var(--m3-surface-low)' }}
        >
          <div className="flex items-center justify-between">
            <label className="text-[10.5px] font-semibold text-[var(--m3-text-2)]">
              任务规划器（Planner / update_plan）
            </label>
            <div className="flex items-center gap-2 text-[11px] text-[var(--m3-text-2)]">
              <span>Thinking 推理</span>
              <M3Switch
                ariaLabel="开启 Planner Thinking 推理"
                checked={activeProfile.roles.plannerThinking}
                onCheckedChange={setPlannerThinking}
              />
            </div>
          </div>
          <M3Select
            ariaLabel="Planner 模型"
            value={modelRefToKey(activeProfile.roles.planner)}
            onValueChange={(val) =>
              updateActiveProfileRole('planner', keyToModelRef(val))
            }
            options={modelOptions}
            placeholder="请先在模型服务中启用模型"
          />
        </div>

        <div>
          <label className="mb-1 block text-[10.5px] font-semibold text-[var(--m3-text-2)]">
            快速元素定位（small_fast / find 工具）
          </label>
          <M3Select
            ariaLabel="small_fast 模型"
            value={modelRefToKey(activeProfile.roles.smallFast)}
            onValueChange={(val) =>
              updateActiveProfileRole('smallFast', keyToModelRef(val))
            }
            options={modelOptions}
            placeholder="请先在模型服务中启用模型"
          />
          <div className="mt-1 text-[10.5px] text-[var(--m3-text-2)]">
            建议使用 Flash / Flash-Lite 解析 DOM 无障碍树，显著降低交互延迟与成本。
          </div>
        </div>
      </div>

      {/* 自动化审批与执行参数 */}
      <div
        className="flex flex-col gap-2.5 rounded-[14px] p-3.5"
        style={{ backgroundColor: 'var(--m3-surface)' }}
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="text-[12.5px] font-semibold text-[var(--m3-text)]">
              自动化审批与执行参数
            </div>
            <div className="text-[11px] text-[var(--m3-text-2)]">
              控制敏感交互执行前是否暂停等待人工确认。
            </div>
          </div>

          <div
            className="inline-flex gap-0.5 rounded-full p-0.5"
            style={{ backgroundColor: 'var(--m3-surface-high)' }}
          >
            <button
              type="button"
              onClick={() => setActiveProfilePermissionMode('ask')}
              className="cursor-pointer rounded-full border-0 px-3 py-1 text-[11px] font-medium"
              style={{
                backgroundColor:
                  activeProfile.permissionMode === 'ask'
                    ? 'var(--m3-bg)'
                    : 'transparent',
                color:
                  activeProfile.permissionMode === 'ask'
                    ? 'var(--m3-primary)'
                    : 'var(--m3-text-2)'
              }}
            >
              执行前询问
            </button>
            <button
              type="button"
              onClick={() => setActiveProfilePermissionMode('auto')}
              className="cursor-pointer rounded-full border-0 px-3 py-1 text-[11px] font-medium"
              style={{
                backgroundColor:
                  activeProfile.permissionMode === 'auto'
                    ? 'var(--m3-bg)'
                    : 'transparent',
                color:
                  activeProfile.permissionMode === 'auto'
                    ? 'var(--m3-primary)'
                    : 'var(--m3-text-2)'
              }}
            >
              自动托管
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          <div
            className="flex items-center justify-between rounded-[10px] px-3 py-2 text-[11.5px]"
            style={{ backgroundColor: 'var(--m3-bg)' }}
          >
            <span>读取无障碍树</span>
            <M3Switch
              ariaLabel="读取无障碍树自动放行"
              checked={activeProfile.autoApprove.readPage}
              onCheckedChange={(v) =>
                updateActiveProfileAutoApprove('readPage', v)
              }
            />
          </div>
          <div
            className="flex items-center justify-between rounded-[10px] px-3 py-2 text-[11.5px]"
            style={{ backgroundColor: 'var(--m3-bg)' }}
          >
            <span>点击与输入</span>
            <M3Switch
              ariaLabel="点击与输入自动放行"
              checked={activeProfile.autoApprove.clickAndInput}
              onCheckedChange={(v) =>
                updateActiveProfileAutoApprove('clickAndInput', v)
              }
            />
          </div>
          <div
            className="flex items-center justify-between rounded-[10px] px-3 py-2 text-[11.5px]"
            style={{ backgroundColor: 'var(--m3-bg)' }}
          >
            <span>表单提交</span>
            <M3Switch
              ariaLabel="表单提交自动放行"
              checked={activeProfile.autoApprove.formSubmit}
              onCheckedChange={(v) =>
                updateActiveProfileAutoApprove('formSubmit', v)
              }
            />
          </div>
          <div
            className="flex items-center justify-between rounded-[10px] px-3 py-2 text-[11.5px]"
            style={{ backgroundColor: 'var(--m3-bg)' }}
          >
            <span>JS 脚本执行</span>
            <M3Switch
              ariaLabel="JS 执行自动放行"
              checked={activeProfile.autoApprove.executeJs}
              onCheckedChange={(v) =>
                updateActiveProfileAutoApprove('executeJs', v)
              }
            />
          </div>
        </div>

        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
          <div>
            <label className="mb-1 block text-[10.5px] font-semibold text-[var(--m3-text-2)]">
              Temperature（{activeProfile.temperature}）
            </label>
            <input
              type="range"
              min={0}
              max={1}
              step={0.1}
              value={activeProfile.temperature}
              onChange={(e) =>
                updateActiveProfile({ temperature: Number(e.target.value) })
              }
              className="w-full accent-[var(--m3-primary)]"
            />
          </div>
          <div>
            <label className="mb-1 block text-[10.5px] font-semibold text-[var(--m3-text-2)]">
              最大步数上限
            </label>
            <input
              type="number"
              min={5}
              max={100}
              value={activeProfile.maxSteps}
              onChange={(e) =>
                updateActiveProfile({
                  maxSteps: Math.max(5, Math.min(100, Number(e.target.value) || 20))
                })
              }
              className="h-8 w-full rounded-[10px] border border-transparent px-2.5 text-[11.5px] outline-none focus:border-[var(--m3-primary)]"
              style={{
                backgroundColor: 'var(--m3-bg)',
                color: 'var(--m3-text)'
              }}
            />
          </div>
          <div>
            <label className="mb-1 block text-[10.5px] font-semibold text-[var(--m3-text-2)]">
              单步重试次数
            </label>
            <input
              type="number"
              min={0}
              max={5}
              value={activeProfile.maxRetries}
              onChange={(e) =>
                updateActiveProfile({
                  maxRetries: Math.max(0, Math.min(5, Number(e.target.value) || 0))
                })
              }
              className="h-8 w-full rounded-[10px] border border-transparent px-2.5 text-[11.5px] outline-none focus:border-[var(--m3-primary)]"
              style={{
                backgroundColor: 'var(--m3-bg)',
                color: 'var(--m3-text)'
              }}
            />
          </div>
        </div>
      </div>
    </div>
  );
}
