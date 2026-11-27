export const CONTENT_SCRIPT_ALLOWED_MESSAGE_TYPES: ReadonlySet<string> = new Set([
  'USER_STOP_AGENT',
  'WORKFLOW_RECORD_STEP_CAPTURED'
]);

export interface RuntimeSenderLike {
  id?: string;
  url?: string;
}

export function isTrustedExtensionSender(
  sender: RuntimeSenderLike | undefined,
  runtimeId: string | undefined
): boolean {
  if (!runtimeId || !sender || sender.id !== runtimeId) {
    return false;
  }
  return (
    typeof sender.url === 'string' &&
    sender.url.startsWith(`chrome-extension://${runtimeId}/`)
  );
}

export function isAllowedContentScriptMessage(messageType: string): boolean {
  return CONTENT_SCRIPT_ALLOWED_MESSAGE_TYPES.has(messageType);
}

export function authorizeRuntimeMessage(
  sender: RuntimeSenderLike | undefined,
  messageType: string,
  runtimeId: string | undefined
): { allowed: boolean; isExtensionPage: boolean } {
  if (!runtimeId || !sender || sender.id !== runtimeId) {
    return { allowed: false, isExtensionPage: false };
  }
  if (isTrustedExtensionSender(sender, runtimeId)) {
    return { allowed: true, isExtensionPage: true };
  }
  if (isAllowedContentScriptMessage(messageType)) {
    return { allowed: true, isExtensionPage: false };
  }
  return { allowed: false, isExtensionPage: false };
}
