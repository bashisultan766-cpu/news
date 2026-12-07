"use client";

/** Signature crimson-red MailCall Newspaper emblem (xs | sm | lg). */

type LogoSize = "xs" | "sm" | "lg";

const SIZE_CLASSES: Record<LogoSize, { box: string; svg: string; radius: string }> = {
  xs: { box: "h-4 w-4", svg: "h-2.5 w-2.5", radius: "rounded-[5px]" },
  sm: { box: "h-8 w-8", svg: "h-4 w-4", radius: "rounded-xl" },
  lg: { box: "h-14 w-14", svg: "h-7 w-7", radius: "rounded-2xl" },
};

export default function MailCallLogo({ size = "sm" }: { size?: LogoSize }) {
  const dim = SIZE_CLASSES[size];
  return (
    <span
      aria-hidden="true"
      className={`grid shrink-0 place-items-center border border-red-400/50 bg-gradient-to-br from-red-500 via-red-600 to-red-800 text-white shadow-[0_6px_22px_rgba(220,38,38,0.35)] ${dim.box} ${dim.radius}`}
    >
      <svg
        viewBox="0 0 24 24"
        fill="none"
        className={dim.svg}
        xmlns="http://www.w3.org/2000/svg"
      >
        <rect
          x="2.5"
          y="4.5"
          width="19"
          height="15"
          rx="2.5"
          stroke="currentColor"
          strokeWidth="2"
        />
        <path
          d="M3.5 6.5L12 13L20.5 6.5"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <path
          d="M7 15.5H17"
          stroke="currentColor"
          strokeWidth="1.6"
          strokeLinecap="round"
          strokeOpacity="0.85"
        />
      </svg>
    </span>
  );
}
