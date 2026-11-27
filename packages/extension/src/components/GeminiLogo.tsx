import type { SVGProps } from 'react';

// 原创 Material Design 3 几何徽标：圆角浏览器框 + 实心侧边栏 + 镂空菱形导标 + 左侧双横线
export function GeminiLogo({
  size = 16,
  className = '',
  ...props
}: { size?: number } & SVGProps<SVGSVGElement>) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      className={className}
      aria-hidden="true"
      {...props}
    >
      <rect
        x="2"
        y="3"
        width="20"
        height="18"
        rx="3.5"
        fill="none"
        stroke="var(--m3-primary)"
        strokeWidth="1.8"
      />
      <path
        fill="var(--m3-primary)"
        fillRule="evenodd"
        d="M13 5C13 4.448 13.448 4 14 4H19C20.105 4 21 4.895 21 6V18C21 19.105 20.105 20 19 20H14C13.448 20 13 19.552 13 19V5ZM17 9.2L19.6 12L17 14.8L14.4 12Z"
      />
      <rect
        x="5"
        y="9"
        width="5.5"
        height="1.8"
        rx="0.9"
        fill="var(--m3-primary)"
      />
      <rect
        x="5"
        y="13.2"
        width="4"
        height="1.8"
        rx="0.9"
        fill="var(--m3-primary)"
      />
    </svg>
  );
}
