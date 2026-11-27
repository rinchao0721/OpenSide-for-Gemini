export const SENSITIVE_KEYWORD_RE =
  /(?:password|passwd|pwd|secret|token|api[-_]?key|access[-_]?key|private[-_]?key|credit[-_]?card|card[-_]?number|cardnumber|cvv|cvc|otp|one[-_]?time[-_]?code|ssn|\bpin\b|密码|口令|密钥|信用卡|验证码)/i;

export const SENSITIVE_AUTOCOMPLETE_RE =
  /(?:password|current-password|new-password|one-time-code|cc-)/i;

export interface SensitiveFieldAttrs {
  tagName: string;
  type?: string | null;
  autocomplete?: string | null;
  name?: string | null;
  id?: string | null;
  ariaLabel?: string | null;
  placeholder?: string | null;
  dataTestId?: string | null;
  contentEditable?: string | null;
}

export function isSensitiveFieldAttributes(attrs: SensitiveFieldAttrs): boolean {
  const tag = attrs.tagName.toLowerCase();
  const isFormControl =
    tag === 'input' ||
    tag === 'textarea' ||
    tag === 'select' ||
    attrs.contentEditable === 'true';
  if (!isFormControl) return false;

  const inputType = (attrs.type ?? '').toLowerCase();
  if (inputType === 'password' || inputType === 'hidden') {
    return true;
  }

  const autocomplete = (attrs.autocomplete ?? '').toLowerCase();
  if (autocomplete && SENSITIVE_AUTOCOMPLETE_RE.test(autocomplete)) {
    return true;
  }

  const hints = [
    attrs.name ?? '',
    attrs.id ?? '',
    attrs.ariaLabel ?? '',
    attrs.placeholder ?? '',
    attrs.dataTestId ?? ''
  ].join(' ');

  return SENSITIVE_KEYWORD_RE.test(hints);
}

export function isSensitiveElement(el: Element): boolean {
  return isSensitiveFieldAttributes({
    tagName: el.tagName,
    type: el.getAttribute('type'),
    autocomplete: el.getAttribute('autocomplete'),
    name: el.getAttribute('name'),
    id: el.getAttribute('id'),
    ariaLabel: el.getAttribute('aria-label'),
    placeholder: el.getAttribute('placeholder'),
    dataTestId: el.getAttribute('data-testid'),
    contentEditable: el.getAttribute('contenteditable')
  });
}
