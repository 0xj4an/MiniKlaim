"use client";

/** The round X used on every sheet and banner so any of them can be closed. */
export function CloseButton({
  onClick,
  label = "Close",
  className = "",
  ref,
}: {
  onClick: () => void;
  ref?: React.Ref<HTMLButtonElement>;
  label?: string;
  className?: string;
}) {
  return (
    <button
      ref={ref}
      type="button"
      onClick={onClick}
      aria-label={label}
      className={`flex h-8 w-8 items-center justify-center rounded-full bg-mk-well text-mk-sub transition-colors hover:bg-mk-well ${className}`}
    >
      <svg
        width="16"
        height="16"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        aria-hidden
      >
        <line x1="18" y1="6" x2="6" y2="18" />
        <line x1="6" y1="6" x2="18" y2="18" />
      </svg>
    </button>
  );
}
