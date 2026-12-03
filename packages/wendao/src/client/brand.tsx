export function WendaoIcon({ size = 27 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden="true" focusable="false">
      <rect width="32" height="32" rx="8" fill="#c8a96a" />
      <path
        transform="translate(4 4)"
        d="m7 4 10 16 M17 4 7 20 M5 7l3-3 M16 4l3 3 M5 17l3 3 M16 20l3-3"
        fill="none" stroke="#211b10" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round"
      />
    </svg>
  );
}
