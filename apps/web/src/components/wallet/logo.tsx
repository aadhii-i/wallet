/** Supplied Chamelo artwork. Display branding only; stored wallet identities stay stable. */
export function Logo({
  size = 28,
  withText = true,
}: {
  size?: number;
  withText?: boolean;
}) {
  return (
    <span className="inline-flex items-center gap-2.5">
      <img
        src="/images/chamelo-logo.png"
        width={size}
        height={size}
        alt={withText ? '' : 'Chamelo'}
        className="block shrink-0 object-contain"
      />
      {withText && (
        <span className="text-[17px] font-bold tracking-tight">Chamelo</span>
      )}
    </span>
  );
}
