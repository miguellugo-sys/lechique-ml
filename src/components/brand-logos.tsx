"use client";

import { useState } from "react";

interface MonochromeLogoProps {
  sources: string[];
  alt: string;
  fallbackLabel: string;
  subtitle?: string;
}

function MonochromeLogo({
  sources,
  alt,
  fallbackLabel,
  subtitle,
}: MonochromeLogoProps) {
  const [sourceIndex, setSourceIndex] = useState(0);
  const currentSrc = sources[sourceIndex];

  if (!currentSrc) {
    return (
      <span className="inline-flex items-center gap-1.5 font-mono text-[11px] uppercase tracking-[0.2em] font-semibold text-black">
        <span>{fallbackLabel}</span>
        {subtitle && (
          <span className="text-neutral-500 font-normal">· {subtitle}</span>
        )}
      </span>
    );
  }

  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={currentSrc}
      alt={alt}
      onError={() => setSourceIndex((prev) => prev + 1)}
      className="h-6 w-auto max-w-[132px] object-contain grayscale contrast-125 select-none"
    />
  );
}

interface BrandLogosProps {
  contextLabel?: string;
}

export function BrandLogos({ contextLabel }: BrandLogosProps) {
  return (
    <div className="flex items-center gap-3.5 min-w-0">
      <MonochromeLogo
        sources={["/logos/lechique.png", "/logos/lechique.svg"]}
        alt="Le Chique"
        fallbackLabel="LE CHIQUE"
      />
      <span
        aria-hidden="true"
        className="h-4 w-px bg-neutral-300 shrink-0"
      />
      <MonochromeLogo
        sources={["/logos/michelin.png", "/logos/michelin.svg"]}
        alt="Guía Michelin"
        fallbackLabel="GUÍA MICHELIN"
      />
      {contextLabel && (
        <span className="hidden md:inline-block font-mono text-[10px] uppercase tracking-[0.18em] text-neutral-500 border-l border-neutral-300 pl-3.5 truncate">
          {contextLabel}
        </span>
      )}
    </div>
  );
}
