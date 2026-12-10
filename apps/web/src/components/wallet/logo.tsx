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
        src="/icon.svg"
        width={size}
        height={size}
        alt={withText ? '' : 'Chamelo'}
        className="block shrink-0 object-contain"
      />
      {withText && (
        <span className="text-[17px] font-extrabold tracking-[-0.04em]">Chamelo</span>
      )}
    </span>
  );
}
