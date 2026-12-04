// The small "working on it" mark inside a button or beside a line of text. It takes the colour of
// the text it sits in; the faint ring is the track and the arc turns (transform only).
export default function Spinner({ size = 16, className = "" }: { size?: number; className?: string }) {
  return (
    <svg aria-hidden="true" width={size} height={size} className={`shrink-0 animate-spin motion-reduce:animate-none ${className}`} viewBox="0 0 16 16" fill="none">
      <circle cx="8" cy="8" r="6.25" stroke="currentColor" strokeOpacity="0.22" strokeWidth="1.75" />
      <path d="M14.25 8A6.25 6.25 0 0 0 8 1.75" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" />
    </svg>
  );
}
