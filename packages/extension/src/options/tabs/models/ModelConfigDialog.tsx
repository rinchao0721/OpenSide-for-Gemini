import { useEffect, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  HelpCircle,
  Plus,
  RotateCcw,
  Star,
  Trash2
} from 'lucide-react';
import {
  renderReasoningTemplate,
  resolveModelMeta,
  type ModelDescriptor,
  type ModelMeta,
  type ProviderProtocol,
  type ReasoningLevel
} from '@gemini-chrome/shared';
import { M3Dialog } from '../../../components/M3Dialog';
import { M3Switch } from '../../../components/M3Switch';
import { M3Tooltip } from '../../../components/M3Tooltip';
import type { TFunction } from '../../../i18n';

interface EditableLevelDraft {
  id: string;
  hasCustomParams: boolean;
  paramsText: string;
}

interface ModelConfigDialogProps {
  t: TFunction;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  protocol: ProviderProtocol;
  model: ModelDescriptor | null;
  onSave: (
    modelId: string,
    patch: { smartConfig: boolean; overrides?: ModelMeta }
  ) => void;
  onResetAuto: (modelId: string) => void;
}

function formatJsonObject(obj: Record<string, unknown> | undefined): string {
  return JSON.stringify(obj ?? {}, null, 2);
}

function parseJsonObject(raw: string): { ok: true; value: Record<string, unknown> } | { ok: false } {
  const trimmed = raw.trim();
  if (!trimmed) return { ok: true, value: {} };
  try {
    const parsed = JSON.parse(trimmed) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { ok: false };
    }
    return { ok: true, value: parsed as Record<string, unknown> };
  } catch {
    return { ok: false };
  }
}

export function ModelConfigDialog({
  t,
  open,
  onOpenChange,
  protocol,
  model,
  onSave,
  onResetAuto
}: ModelConfigDialogProps) {
  const isGeminiCli = protocol === 'gemini-cli';

  const [smartConfig, setSmartConfig] = useState(true);
  const [contextWindowStr, setContextWindowStr] = useState('');
  const [maxOutputStr, setMaxOutputStr] = useState('');
  const [vision, setVision] = useState(false);
  const [templateText, setTemplateText] = useState('');
  const [levels, setLevels] = useState<EditableLevelDraft[]>([]);
  const [defaultLevelId, setDefaultLevelId] = useState<string>('');
  const [newLevelId, setNewLevelId] = useState('');
  const [extraParamsText, setExtraParamsText] = useState('{}');
  const [errorText, setErrorText] = useState<string | null>(null);

  const autoResolved = model
    ? resolveModelMeta({ ...model, smartConfig: true })
    : null;

  const populateFromResolved = (meta: ReturnType<typeof resolveModelMeta>) => {
    setContextWindowStr(meta.contextWindow ? String(meta.contextWindow) : '');
    setMaxOutputStr(meta.maxOutputTokens ? String(meta.maxOutputTokens) : '');
    setVision(meta.vision);
    setTemplateText(meta.reasoningTemplate ? formatJsonObject(meta.reasoningTemplate) : '');
    setLevels(
      meta.reasoningLevels.map((lvl) => {
        const hasCustom = Boolean(lvl.params && Object.keys(lvl.params).length > 0);
        return {
          id: lvl.id,
          hasCustomParams: hasCustom,
          paramsText: hasCustom ? formatJsonObject(lvl.params) : '{}'
        };
      })
    );
    setDefaultLevelId(meta.defaultReasoningLevel ?? meta.reasoningLevels[0]?.id ?? '');
    setExtraParamsText(formatJsonObject(meta.extraParams));
  };

  useEffect(() => {
    if (!open || !model) return;
    const resolved = resolveModelMeta(model);
    setSmartConfig(resolved.smartConfig);
    populateFromResolved(resolved);
    setNewLevelId('');
    setErrorText(null);
  }, [open, model]);

  if (!model || !autoResolved) return null;

  const handleToggleSmartConfig = (nextSmart: boolean) => {
    setSmartConfig(nextSmart);
    setErrorText(null);
    if (nextSmart) {
      populateFromResolved(autoResolved);
    } else {
      // 关闭智能配置时用当前推断值预填（若已有 overrides 则用当前生效值）
      const current = resolveModelMeta({ ...model, smartConfig: false });
      populateFromResolved(current);
    }
  };

  const handleAddLevel = () => {
    const cleanId = newLevelId.trim();
    if (!cleanId) return;
    if (levels.some((l) => l.id === cleanId)) {
      setErrorText(t('options.models.editDialog.duplicateLevelId'));
      return;
    }
    setErrorText(null);
    // 新增档位默认使用共用模板，不写入空对象
    const nextLevels = [...levels, { id: cleanId, hasCustomParams: false, paramsText: '{}' }];
    setLevels(nextLevels);
    if (!defaultLevelId) {
      setDefaultLevelId(cleanId);
    }
    setNewLevelId('');
  };

  const handleMoveLevel = (index: number, delta: -1 | 1) => {
    const targetIdx = index + delta;
    if (targetIdx < 0 || targetIdx >= levels.length) return;
    const next = [...levels];
    const [item] = next.splice(index, 1);
    next.splice(targetIdx, 0, item);
    setLevels(next);
  };

  const handleRemoveLevel = (index: number) => {
    const removed = levels[index];
    const next = levels.filter((_, i) => i !== index);
    setLevels(next);
    if (removed && defaultLevelId === removed.id) {
      setDefaultLevelId(next[0]?.id ?? '');
    }
  };

  const handleSave = () => {
    setErrorText(null);
    if (smartConfig) {
      onSave(model.id, { smartConfig: true, overrides: model.overrides });
      onOpenChange(false);
      return;
    }

    let contextWindow: number | undefined;
    if (contextWindowStr.trim()) {
      const parsed = Number(contextWindowStr.trim());
      if (!Number.isInteger(parsed) || parsed <= 0) {
        setErrorText(
          t('options.models.editDialog.invalidPositiveInt', {
            field: t('options.models.editDialog.contextWindowLabel')
          })
        );
        return;
      }
      contextWindow = parsed;
    }

    let maxOutputTokens: number | undefined;
    if (maxOutputStr.trim()) {
      const parsed = Number(maxOutputStr.trim());
      if (!Number.isInteger(parsed) || parsed <= 0) {
        setErrorText(
          t('options.models.editDialog.invalidPositiveInt', {
            field: t('options.models.editDialog.maxOutputTokensLabel')
          })
        );
        return;
      }
      maxOutputTokens = parsed;
    }

    let parsedTemplate: Record<string, unknown> | undefined;
    let parsedLevels: ReasoningLevel[] | undefined;
    let parsedExtraParams: Record<string, unknown> | undefined;

    if (!isGeminiCli) {
      const tplRes = parseJsonObject(templateText);
      if (!tplRes.ok) {
        setErrorText(
          t('options.models.editDialog.invalidJsonObject', {
            field: t('options.models.editDialog.reasoningTemplateLabel')
          })
        );
        return;
      }
      parsedTemplate = Object.keys(tplRes.value).length > 0 ? tplRes.value : undefined;

      const extraRes = parseJsonObject(extraParamsText);
      if (!extraRes.ok) {
        setErrorText(
          t('options.models.editDialog.invalidJsonObject', {
            field: t('options.models.editDialog.extraParamsLabel')
          })
        );
        return;
      }
      parsedExtraParams = extraRes.value;

      const seenIds = new Set<string>();
      const builtLevels: ReasoningLevel[] = [];
      for (const draft of levels) {
        const cleanId = draft.id.trim();
        if (!cleanId || seenIds.has(cleanId)) {
          setErrorText(t('options.models.editDialog.duplicateLevelId'));
          return;
        }
        seenIds.add(cleanId);
        if (!draft.hasCustomParams) {
          builtLevels.push({ id: cleanId });
          continue;
        }
        const paramRes = parseJsonObject(draft.paramsText);
        if (!paramRes.ok) {
          setErrorText(
            t('options.models.editDialog.invalidJsonObject', {
              field: `${t('options.models.editDialog.levelParamsLabel')} (${cleanId})`
            })
          );
          return;
        }
        builtLevels.push(
          Object.keys(paramRes.value).length > 0
            ? { id: cleanId, params: paramRes.value }
            : { id: cleanId }
        );
      }
      parsedLevels = builtLevels;
    }

    const overrides: ModelMeta = {
      ...(contextWindow !== undefined ? { contextWindow } : {}),
      ...(maxOutputTokens !== undefined ? { maxOutputTokens } : {}),
      vision,
      ...(!isGeminiCli ? { reasoningTemplate: parsedTemplate } : {}),
      ...(!isGeminiCli && parsedLevels !== undefined
        ? {
            reasoningLevels: parsedLevels,
            defaultReasoningLevel:
              parsedLevels.some((l) => l.id === defaultLevelId)
                ? defaultLevelId
                : parsedLevels[0]?.id
          }
        : {}),
      ...(!isGeminiCli && parsedExtraParams !== undefined
        ? { extraParams: parsedExtraParams }
        : {})
    };

    onSave(model.id, { smartConfig: false, overrides });
    onOpenChange(false);
  };

  const handleReset = () => {
    onResetAuto(model.id);
    setSmartConfig(true);
    populateFromResolved(autoResolved);
    setErrorText(null);
  };

  const sourceText = t(`options.models.editDialog.sources.${autoResolved.source}`);
  const previewTemplateObj = (() => {
    const res = parseJsonObject(templateText);
    return res.ok && Object.keys(res.value).length > 0 ? res.value : undefined;
  })();

  return (
    <M3Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={t('options.models.editDialog.title')}
      maxWidthClass="max-w-[540px]"
    >
      <div className="flex flex-col gap-3">
        {/* 模型 ID（只读） */}
        <div>
          <label className="mb-1 block text-[11.5px] font-medium text-[var(--m3-text-2)]">
            {t('options.models.editDialog.modelIdLabel')}
          </label>
          <div
            className="rounded-[10px] px-3 py-2 font-mono text-[12px] text-[var(--m3-text)] select-all"
            style={{ backgroundColor: 'var(--m3-surface)' }}
          >
            {model.id}
          </div>
        </div>

        {/* 智能配置开关与推断来源 */}
        <div
          className="flex items-center justify-between gap-2 rounded-[12px] px-3 py-2.5"
          style={{ backgroundColor: 'var(--m3-surface-low)' }}
        >
          <div className="flex items-center gap-1.5">
            <span className="text-[12.5px] font-medium text-[var(--m3-text)]">
              {t('options.models.editDialog.smartConfigLabel')}
            </span>
            <M3Tooltip label={t('options.models.editDialog.smartConfigHint')}>
              <span className="inline-flex cursor-help text-[var(--m3-text-3)]">
                <HelpCircle size={13} />
              </span>
            </M3Tooltip>
            <span
              className="rounded-full px-2 py-0.5 text-[11px]"
              style={{
                backgroundColor: 'var(--m3-surface-high)',
                color: 'var(--m3-text-2)'
              }}
            >
              {t('options.models.editDialog.sourceLabel', { source: sourceText })}
            </span>
          </div>
          <M3Switch
            ariaLabel={t('options.models.editDialog.smartConfigLabel')}
            checked={smartConfig}
            onCheckedChange={handleToggleSmartConfig}
          />
        </div>

        {/* 基础能力与容量参数 */}
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
          <div>
            <label className="mb-1 block text-[11.5px] font-medium text-[var(--m3-text-2)]">
              {t('options.models.editDialog.contextWindowLabel')}
            </label>
            <input
              type="number"
              min={1}
              disabled={smartConfig}
              value={contextWindowStr}
              onChange={(e) => setContextWindowStr(e.target.value)}
              placeholder="-"
              className="h-9 w-full rounded-[10px] border border-transparent px-3 font-mono text-[12px] outline-none focus:border-[var(--m3-primary)] disabled:opacity-65"
              style={{
                backgroundColor: 'var(--m3-surface)',
                color: 'var(--m3-text)'
              }}
            />
          </div>
          <div>
            <label className="mb-1 block text-[11.5px] font-medium text-[var(--m3-text-2)]">
              {t('options.models.editDialog.maxOutputTokensLabel')}
            </label>
            <input
              type="number"
              min={1}
              disabled={smartConfig}
              value={maxOutputStr}
              onChange={(e) => setMaxOutputStr(e.target.value)}
              placeholder="-"
              className="h-9 w-full rounded-[10px] border border-transparent px-3 font-mono text-[12px] outline-none focus:border-[var(--m3-primary)] disabled:opacity-65"
              style={{
                backgroundColor: 'var(--m3-surface)',
                color: 'var(--m3-text)'
              }}
            />
          </div>
        </div>

        <div
          className="flex items-center justify-between rounded-[10px] px-3 py-2"
          style={{ backgroundColor: 'var(--m3-surface)' }}
        >
          <span className="text-[12px] font-medium text-[var(--m3-text)]">
            {t('options.models.editDialog.visionLabel')}
          </span>
          <M3Switch
            ariaLabel={t('options.models.editDialog.visionLabel')}
            checked={vision}
            disabled={smartConfig}
            onCheckedChange={setVision}
          />
        </div>

        {/* gemini-cli 不适用自定义推理映射与额外请求参数 */}
        {!isGeminiCli ? (
          <>
            <div>
              <label className="mb-1 block text-[11.5px] font-medium text-[var(--m3-text-2)]">
                {t('options.models.editDialog.reasoningTemplateLabel')}
              </label>
              <textarea
                rows={2}
                disabled={smartConfig}
                value={templateText}
                onChange={(e) => setTemplateText(e.target.value)}
                placeholder="{}"
                className="w-full resize-y rounded-[10px] border border-transparent p-2.5 font-mono text-[11.5px] outline-none focus:border-[var(--m3-primary)] disabled:opacity-65"
                style={{
                  backgroundColor: 'var(--m3-surface)',
                  color: 'var(--m3-text)'
                }}
              />
              <div className="mt-1 text-[11px] text-[var(--m3-text-3)]">
                {t('options.models.editDialog.reasoningTemplateHint')}
              </div>
            </div>

            <div className="flex flex-col gap-2">
              <div className="flex items-center justify-between gap-2">
                <label className="text-[11.5px] font-medium text-[var(--m3-text-2)]">
                  {t('options.models.editDialog.reasoningLevelsLabel')}
                </label>
                {!smartConfig ? (
                  <div className="flex items-center gap-1.5">
                    <input
                      type="text"
                      value={newLevelId}
                      onChange={(e) => setNewLevelId(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          handleAddLevel();
                        }
                      }}
                      placeholder={t('options.models.editDialog.newLevelPlaceholder')}
                      className="h-7 w-32 rounded-[8px] border border-transparent px-2 font-mono text-[11.5px] outline-none focus:border-[var(--m3-primary)]"
                      style={{
                        backgroundColor: 'var(--m3-surface)',
                        color: 'var(--m3-text)'
                      }}
                    />
                    <button
                      type="button"
                      onClick={handleAddLevel}
                      className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-full border-0 px-2.5 text-[11px] font-medium"
                      style={{
                        backgroundColor: 'var(--m3-primary-container)',
                        color: 'var(--m3-on-primary-container)'
                      }}
                    >
                      <Plus size={12} />
                      <span>{t('options.models.editDialog.addLevel')}</span>
                    </button>
                  </div>
                ) : null}
              </div>

              {levels.length === 0 ? (
                <div
                  className="rounded-[10px] px-3 py-2.5 text-[11.5px] text-[var(--m3-text-3)]"
                  style={{ backgroundColor: 'var(--m3-surface)' }}
                >
                  {t('options.models.editDialog.noReasoningLevels')}
                </div>
              ) : (
                <div className="flex flex-col gap-2">
                  {levels.map((lvl, idx) => {
                    const isDefault = defaultLevelId === lvl.id;
                    return (
                      <div
                        key={idx}
                        className="flex flex-col gap-1.5 rounded-[12px] p-2.5"
                        style={{ backgroundColor: 'var(--m3-surface-low)' }}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex min-w-0 flex-1 items-center gap-1.5">
                            <input
                              type="text"
                              disabled={smartConfig}
                              aria-label={t('options.models.editDialog.levelNameAria')}
                              value={lvl.id}
                              onChange={(e) => {
                                const nextId = e.target.value;
                                const oldId = lvl.id;
                                setLevels((prev) =>
                                  prev.map((item, i) =>
                                    i === idx ? { ...item, id: nextId } : item
                                  )
                                );
                                if (defaultLevelId === oldId) {
                                  setDefaultLevelId(nextId);
                                }
                              }}
                              className="h-7 min-w-0 flex-1 rounded-[8px] border border-transparent px-2 font-mono text-[11.5px] font-medium outline-none focus:border-[var(--m3-primary)] disabled:opacity-65"
                              style={{
                                backgroundColor: 'var(--m3-bg)',
                                color: 'var(--m3-text)'
                              }}
                            />
                            <button
                              type="button"
                              disabled={smartConfig}
                              onClick={() => setDefaultLevelId(lvl.id)}
                              aria-label={t('options.models.editDialog.setDefaultAria')}
                              className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-full border-0 px-2 text-[11px] font-medium disabled:cursor-default"
                              style={{
                                backgroundColor: isDefault
                                  ? 'var(--m3-primary-container)'
                                  : 'var(--m3-bg)',
                                color: isDefault
                                  ? 'var(--m3-on-primary-container)'
                                  : 'var(--m3-text-3)'
                              }}
                            >
                              <Star size={11} />
                              <span>{t('options.models.editDialog.defaultBadge')}</span>
                            </button>
                          </div>

                          {!smartConfig ? (
                            <div className="flex shrink-0 items-center gap-0.5">
                              <button
                                type="button"
                                disabled={idx === 0}
                                onClick={() => handleMoveLevel(idx, -1)}
                                aria-label={t('options.models.editDialog.moveUpAria')}
                                className="inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-full border-0 bg-transparent text-[var(--m3-text-2)] hover:bg-[var(--m3-surface-high)] disabled:opacity-35"
                              >
                                <ArrowUp size={13} />
                              </button>
                              <button
                                type="button"
                                disabled={idx === levels.length - 1}
                                onClick={() => handleMoveLevel(idx, 1)}
                                aria-label={t('options.models.editDialog.moveDownAria')}
                                className="inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-full border-0 bg-transparent text-[var(--m3-text-2)] hover:bg-[var(--m3-surface-high)] disabled:opacity-35"
                              >
                                <ArrowDown size={13} />
                              </button>
                              <button
                                type="button"
                                onClick={() => handleRemoveLevel(idx)}
                                aria-label={t('options.models.editDialog.removeLevelAria')}
                                className="inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-full border-0 bg-transparent text-[var(--m3-text-3)] hover:bg-[var(--m3-err-bg)] hover:text-[var(--m3-err)]"
                              >
                                <Trash2 size={13} />
                              </button>
                            </div>
                          ) : null}
                        </div>

                        <div className="flex items-center justify-between gap-2 text-[11px]">
                          <span className="text-[var(--m3-text-3)]">
                            {lvl.hasCustomParams
                              ? t('options.models.editDialog.levelParamsLabel')
                              : t('options.models.editDialog.usingTemplateLabel')}
                          </span>
                          {!smartConfig ? (
                            <button
                              type="button"
                              onClick={() => {
                                const rendered = renderReasoningTemplate(
                                  previewTemplateObj,
                                  lvl.id
                                );
                                setLevels((prev) =>
                                  prev.map((item, i) =>
                                    i === idx
                                      ? {
                                          ...item,
                                          hasCustomParams: !item.hasCustomParams,
                                          paramsText: !item.hasCustomParams
                                            ? formatJsonObject(rendered)
                                            : '{}'
                                        }
                                      : item
                                  )
                                );
                              }}
                              className="cursor-pointer rounded-full border-0 bg-transparent px-2 py-0.5 text-[11px] font-medium text-[var(--m3-primary)] hover:bg-[var(--m3-surface-high)]"
                            >
                              {lvl.hasCustomParams
                                ? t('options.models.editDialog.restoreTemplate')
                                : t('options.models.editDialog.customizeParams')}
                            </button>
                          ) : null}
                        </div>

                        {lvl.hasCustomParams ? (
                          <textarea
                            rows={2}
                            disabled={smartConfig}
                            aria-label={t('options.models.editDialog.levelParamsLabel')}
                            value={lvl.paramsText}
                            onChange={(e) => {
                              const nextText = e.target.value;
                              setLevels((prev) =>
                                prev.map((item, i) =>
                                  i === idx ? { ...item, paramsText: nextText } : item
                                )
                              );
                            }}
                            className="w-full resize-y rounded-[8px] border border-transparent p-2 font-mono text-[11px] outline-none focus:border-[var(--m3-primary)] disabled:opacity-65"
                            style={{
                              backgroundColor: 'var(--m3-bg)',
                              color: 'var(--m3-text)'
                            }}
                          />
                        ) : (
                          <pre
                            className="m-0 overflow-x-auto rounded-[8px] px-2.5 py-1.5 font-mono text-[11px] opacity-70"
                            style={{
                              backgroundColor: 'var(--m3-bg)',
                              color: 'var(--m3-text-2)'
                            }}
                          >
                            {formatJsonObject(
                              renderReasoningTemplate(previewTemplateObj, lvl.id)
                            )}
                          </pre>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            <div>
              <label className="mb-1 block text-[11.5px] font-medium text-[var(--m3-text-2)]">
                {t('options.models.editDialog.extraParamsLabel')}
              </label>
              <textarea
                rows={3}
                disabled={smartConfig}
                value={extraParamsText}
                onChange={(e) => setExtraParamsText(e.target.value)}
                className="w-full resize-y rounded-[10px] border border-transparent p-2.5 font-mono text-[11.5px] outline-none focus:border-[var(--m3-primary)] disabled:opacity-65"
                style={{
                  backgroundColor: 'var(--m3-surface)',
                  color: 'var(--m3-text)'
                }}
              />
            </div>
          </>
        ) : null}

        {errorText ? (
          <div
            className="rounded-[10px] px-3 py-2 text-[11.5px]"
            style={{
              backgroundColor: 'var(--m3-err-bg)',
              color: 'var(--m3-err)'
            }}
          >
            {errorText}
          </div>
        ) : null}

        <div className="mt-1 flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={handleReset}
            className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-full border-0 px-3.5 text-[12px] font-medium"
            style={{
              backgroundColor: 'var(--m3-surface-high)',
              color: 'var(--m3-text-2)'
            }}
          >
            <RotateCcw size={13} />
            <span>{t('options.models.editDialog.resetAuto')}</span>
          </button>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => onOpenChange(false)}
              className="h-9 cursor-pointer rounded-full border-0 px-4 text-[12.5px] font-medium"
              style={{
                backgroundColor: 'var(--m3-surface-high)',
                color: 'var(--m3-text-2)'
              }}
            >
              {t('common.action.cancel')}
            </button>
            <button
              type="button"
              onClick={handleSave}
              className="h-9 cursor-pointer rounded-full border-0 px-4 text-[12.5px] font-medium"
              style={{
                backgroundColor: 'var(--m3-primary)',
                color: 'var(--m3-on-primary)'
              }}
            >
              {t('common.action.save')}
            </button>
          </div>
        </div>
      </div>
    </M3Dialog>
  );
}
