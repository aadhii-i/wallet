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
    <picture className="block shrink-0">
      {animated && (
        <source media="(prefers-reduced-motion: no-preference)" srcSet="/images/chamelo-wink.gif" />
      )}
      <img
        src="/images/chamelo-static.webp"
        width={size}
        height={size}
        alt={alt}
        className="block h-auto max-w-full rounded-[18%]"
      />
    </picture>
  );
}

export function Logo({
  size = 28,
  withText = true,
  animated = true,
}: {
  size?: number;
  withText?: boolean;
  animated?: boolean;
}) {
  return (
    <span className="inline-flex items-center gap-2.5">
      <ChameloMark size={size} alt={withText ? '' : 'Chamelo'} animated={animated} />
      {withText && (
        <span className="text-[17px] font-extrabold tracking-[-0.04em]">Chamelo</span>
      )}
    </span>
  );
}
