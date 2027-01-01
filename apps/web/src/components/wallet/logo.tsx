export function ChameloMark({
  size,
  alt = '',
  animated = true,
}: {
  size: number;
  alt?: string;
  animated?: boolean;
}) {
  return (
    <picture className="relative block w-fit shrink-0" data-blink={animated}>
      <img
        src="/images/chamelo-portrait.webp"
        width={size}
        height={size}
        alt={alt}
        className="block h-auto max-w-full"
      />
    </picture>
  );
}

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
        src="/images/chamelo-mark.svg"
        width={size}
        height={size}
        alt={withText ? '' : 'Chamelo'}
        className="block shrink-0"
      />
      {withText && (
        <span className="text-[17px] font-extrabold tracking-[-0.04em]">Chamelo</span>
      )}
    </span>
  );
}
