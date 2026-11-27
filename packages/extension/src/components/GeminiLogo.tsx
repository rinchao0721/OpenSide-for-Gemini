import type { SVGProps } from 'react';

// 滑出侧栏徽标：右侧开口的窗口框 + 从开口滑出的实心侧栏块
// 几何参数与 scripts/generate-icons.mjs 保持一致
export function GeminiLogo({
  size = 16,
  variant = 'mark',
  className = '',
  ...props
}: { size?: number; variant?: 'mark' | 'tile' } & SVGProps<SVGSVGElement>) {
  if (variant === 'tile') {
    return (
      <svg
        width={size}
        height={size}
        viewBox="0 0 24 24"
        className={className}
        aria-hidden="true"
        {...props}
      >
        <rect x="0" y="0" width="24" height="24" rx="6.75" fill="var(--m3-primary)" />
        <path
          d="M12.2 5.6H7.4A3.4 3.4 0 0 0 4 9v6a3.4 3.4 0 0 0 3.4 3.4h4.8"
          fill="none"
          stroke="var(--m3-on-primary)"
          strokeWidth="2"
          strokeLinecap="round"
        />
        <rect x="11" y="7.6" width="9" height="8.8" rx="2.6" fill="var(--m3-on-primary)" />
      </svg>
    );
  }

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      className={className}
      aria-hidden="true"
      {...props}
    >
      <path
        d="M12.5 4.2H6.6A4 4 0 0 0 2.6 8.2v7.6a4 4 0 0 0 4 4h5.9"
        fill="none"
        stroke="var(--m3-primary)"
        strokeWidth="2.2"
        strokeLinecap="round"
      />
      <rect x="11" y="6.6" width="10.6" height="10.8" rx="3" fill="var(--m3-primary)" />
    </svg>
  );
}
