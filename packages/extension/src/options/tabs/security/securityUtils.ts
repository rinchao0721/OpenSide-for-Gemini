import type { RecordedWorkflowStep } from '@gemini-chrome/shared';
import type { TFunction } from '../../../i18n';

export const WEEKDAY_KEYS = [
  { value: 1, key: 'optionsMore.security.weekdays.mon' },
  { value: 2, key: 'optionsMore.security.weekdays.tue' },
  { value: 3, key: 'optionsMore.security.weekdays.wed' },
  { value: 4, key: 'optionsMore.security.weekdays.thu' },
  { value: 5, key: 'optionsMore.security.weekdays.fri' },
  { value: 6, key: 'optionsMore.security.weekdays.sat' },
  { value: 0, key: 'optionsMore.security.weekdays.sun' }
] as const;

export function summarizeRecordedStep(step: RecordedWorkflowStep, t: TFunction): string {
  switch (step.type) {
    case 'navigate':
      return t('optionsMore.security.steps.navigate', {
        url: step.url || t('optionsMore.security.steps.unknownPage')
      });
    case 'click':
      return t('optionsMore.security.steps.click', {
        target:
          step.label || step.selector || t('optionsMore.security.steps.defaultElement')
      });
    case 'input':
      return t('optionsMore.security.steps.input', {
        target:
          step.label || step.selector || t('optionsMore.security.steps.defaultInput'),
        value: step.redacted
          ? t('optionsMore.security.steps.redacted')
          : (step.value ?? '')
      });
    case 'keypress':
      return t('optionsMore.security.steps.keypress', {
        key: step.key || 'Enter'
      });
    case 'submit':
      return t('optionsMore.security.steps.submit', {
        selector: step.selector || ''
      }).trim();
    default:
      return step.type;
  }
}
