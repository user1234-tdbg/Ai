/**
 * Reliable copy, share, and text-selection utilities for desktop browsers,
 * mobile PWAs, and Android WebView / Capacitor APKs.
 */

export async function copyPromptText(text: string): Promise<boolean> {
  if (!text) return false;
  try {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fall back to execCommand for restricted WebViews / older browsers
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    ta.style.left = '-9999px';
    document.body.appendChild(ta);
    ta.select();
    ta.setSelectionRange(0, text.length);
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}

export async function sharePromptText(
  text: string,
  title = 'TDBG AI'
): Promise<'shared' | 'copied' | 'failed'> {
  if (!text) return 'failed';
  if (typeof navigator.share === 'function') {
    try {
      await navigator.share({ title, text });
      return 'shared';
    } catch (err) {
      if ((err as Error)?.name === 'AbortError') {
        return 'shared';
      }
      // Fall through to clipboard copy if share API is blocked in an iframe
    }
  }
  const copied = await copyPromptText(text);
  return copied ? 'copied' : 'failed';
}

export function selectElementText(el: HTMLElement | null): void {
  if (!el) return;
  try {
    const selection = window.getSelection();
    if (!selection) return;
    const range = document.createRange();
    range.selectNodeContents(el);
    selection.removeAllRanges();
    selection.addRange(range);
  } catch {
    // Ignore selection errors in restricted environments
  }
}
