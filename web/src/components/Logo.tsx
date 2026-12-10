/** Logo "Peta Afiliasi": tiga simpul yang saling terhubung di dalam bingkai membulat. */
export default function Logo({ size = 30 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" role="img" aria-label="Logo Peta Afiliasi" className="logo">
      <rect x="1" y="1" width="30" height="30" rx="8" fill="var(--brand)" />
      <path d="M10 21.5 16 10l6 11.5Z" fill="none" stroke="#fff" strokeOpacity="0.55" strokeWidth="1.6" strokeLinejoin="round" />
      <circle cx="16" cy="10" r="3.6" fill="#fff" />
      <circle cx="10" cy="21.5" r="3.1" fill="var(--gold)" stroke="#fff" strokeWidth="1.4" />
      <circle cx="22" cy="21.5" r="3.1" fill="#fff" />
    </svg>
  );
}
