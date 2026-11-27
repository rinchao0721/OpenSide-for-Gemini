import {
  Children,
  isValidElement,
  memo,
  useEffect,
  useRef,
  useState,
  type ReactNode
} from 'react';
import ReactMarkdown, { type Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { Check, Copy } from 'lucide-react';
import { useT } from '../../i18n';

interface MarkdownContentProps {
  content: string;
}

const REMARK_PLUGINS = [remarkGfm];
const ALLOWED_PROTOCOLS = new Set(['http:', 'https:', 'mailto:']);

function isSafeUrl(rawUrl?: string): boolean {
  if (!rawUrl) return false;
  try {
    const parsed = new URL(rawUrl);
    return ALLOWED_PROTOCOLS.has(parsed.protocol);
  } catch {
    return false;
  }
}

function safeUrlTransform(url: string): string {
  return isSafeUrl(url) ? url : '';
}

function extractText(node: ReactNode): string {
  if (typeof node === 'string' || typeof node === 'number') {
    return String(node);
  }
  if (Array.isArray(node)) {
    return node.map(extractText).join('');
  }
  if (isValidElement<{ children?: ReactNode }>(node)) {
    return extractText(node.props.children);
  }
  return '';
}

function CodeBlock({ code }: { code: string }) {
  const { t } = useT();
  const [copied, setCopied] = useState(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current) {
        clearTimeout(timerRef.current);
      }
    };
  }, []);

  const handleCopy = async () => {
    try {
      if (!navigator.clipboard?.writeText) return;
      await navigator.clipboard.writeText(code);
      setCopied(true);
      if (timerRef.current) {
        clearTimeout(timerRef.current);
      }
      timerRef.current = setTimeout(() => {
        setCopied(false);
        timerRef.current = null;
      }, 1500);
    } catch {
      // 剪贴板写入失败时静默降级
    }
  };

  const label = copied
    ? t('sidepanel.timeline.copiedCode')
    : t('sidepanel.timeline.copyCode');

  return (
    <div
      className="relative my-2 max-w-full overflow-hidden rounded-[12px]"
      style={{ backgroundColor: 'var(--m3-surface)' }}
    >
      <button
        type="button"
        onClick={handleCopy}
        aria-label={label}
        title={label}
        className="absolute right-2 top-2 inline-flex h-6 w-6 cursor-pointer items-center justify-center rounded-[6px] border-0 bg-transparent text-[var(--m3-text-2)] transition-colors hover:bg-[var(--m3-surface-high)] hover:text-[var(--m3-text)]"
      >
        {copied ? (
          <Check size={14} className="text-[var(--m3-ok)]" />
        ) : (
          <Copy size={14} />
        )}
      </button>
      <pre className="m-0 max-w-full overflow-x-auto p-3 pr-10 font-mono text-[12px] leading-relaxed text-[var(--m3-text)]">
        <code>{code}</code>
      </pre>
    </div>
  );
}

const MARKDOWN_COMPONENTS: Components = {
  h1: ({ children }) => (
    <h1 className="mt-2.5 mb-1 text-[15px] font-bold leading-snug text-[var(--m3-text)] first:mt-0">
      {children}
    </h1>
  ),
  h2: ({ children }) => (
    <h2 className="mt-2 mb-1 text-[14px] font-bold leading-snug text-[var(--m3-text)] first:mt-0">
      {children}
    </h2>
  ),
  h3: ({ children }) => (
    <h3 className="mt-1.5 mb-0.5 text-[13px] font-bold leading-snug text-[var(--m3-text)] first:mt-0">
      {children}
    </h3>
  ),
  h4: ({ children }) => (
    <h4 className="mt-1.5 mb-0.5 text-[13px] font-bold leading-snug text-[var(--m3-text)] first:mt-0">
      {children}
    </h4>
  ),
  h5: ({ children }) => (
    <h5 className="mt-1.5 mb-0.5 text-[13px] font-bold leading-snug text-[var(--m3-text)] first:mt-0">
      {children}
    </h5>
  ),
  h6: ({ children }) => (
    <h6 className="mt-1.5 mb-0.5 text-[13px] font-bold leading-snug text-[var(--m3-text)] first:mt-0">
      {children}
    </h6>
  ),
  p: ({ children }) => (
    <p className="my-1.5 break-words first:mt-0 last:mb-0">{children}</p>
  ),
  a: ({ href, children }) => {
    if (!isSafeUrl(href)) {
      return <span className="break-words">{children}</span>;
    }
    return (
      <a
        href={href}
        target="_blank"
        rel="noopener noreferrer"
        className="break-all text-[var(--m3-primary)] underline underline-offset-2 hover:text-[var(--m3-primary-hover)]"
      >
        {children}
      </a>
    );
  },
  img: ({ alt, src }) => (
    <span className="break-words text-[var(--m3-text-2)]">
      {alt || src || ''}
    </span>
  ),
  code: ({ children }) => (
    <code
      className="rounded px-1 py-0.5 font-mono text-[12px] break-words text-[var(--m3-text)]"
      style={{ backgroundColor: 'var(--m3-surface-high)' }}
    >
      {children}
    </code>
  ),
  pre: ({ children }) => {
    const childArray = Children.toArray(children);
    const rawCode = childArray.map(extractText).join('').replace(/\n$/, '');
    return <CodeBlock code={rawCode} />;
  },
  ul: ({ children }) => (
    <ul className="my-1.5 list-disc space-y-0.5 pl-5 first:mt-0 last:mb-0">
      {children}
    </ul>
  ),
  ol: ({ children }) => (
    <ol className="my-1.5 list-decimal space-y-0.5 pl-5 first:mt-0 last:mb-0">
      {children}
    </ol>
  ),
  li: ({ children }) => <li className="break-words">{children}</li>,
  blockquote: ({ children }) => (
    <blockquote
      className="my-2 border-l-[3px] pl-3 text-[var(--m3-text-2)] first:mt-0 last:mb-0"
      style={{ borderColor: 'var(--m3-primary)' }}
    >
      {children}
    </blockquote>
  ),
  table: ({ children }) => (
    <div
      className="my-2 max-w-full overflow-x-auto rounded-[8px] border"
      style={{ borderColor: 'var(--m3-outline)' }}
    >
      <table className="w-full border-collapse text-left text-[12px]">
        {children}
      </table>
    </div>
  ),
  thead: ({ children }) => (
    <thead style={{ backgroundColor: 'var(--m3-surface-low)' }}>
      {children}
    </thead>
  ),
  th: ({ children }) => (
    <th
      className="border-b border-r px-2.5 py-1.5 font-semibold whitespace-nowrap text-[var(--m3-text)] last:border-r-0"
      style={{ borderColor: 'var(--m3-outline)' }}
    >
      {children}
    </th>
  ),
  td: ({ children }) => (
    <td
      className="border-b border-r px-2.5 py-1.5 text-[var(--m3-text)] last:border-r-0 [tbody>tr:last-child>&]:border-b-0"
      style={{ borderColor: 'var(--m3-outline)' }}
    >
      {children}
    </td>
  ),
  hr: () => (
    <hr
      className="my-3 border-0 border-t"
      style={{ borderColor: 'var(--m3-outline)' }}
    />
  )
};

export const MarkdownContent = memo(function MarkdownContent({
  content
}: MarkdownContentProps) {
  return (
    <div className="min-w-0 max-w-full break-words text-[13px] leading-[1.6] text-[var(--m3-text)]">
      <ReactMarkdown
        remarkPlugins={REMARK_PLUGINS}
        urlTransform={safeUrlTransform}
        components={MARKDOWN_COMPONENTS}
      >
        {content}
      </ReactMarkdown>
    </div>
  );
});
