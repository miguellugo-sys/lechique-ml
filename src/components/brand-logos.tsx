"use client";

import { useState } from "react";

interface MonochromeLogoProps {
  sources: string[];
  alt: string;
  fallbackLabel: string;
  darkSurface?: boolean;
  heightClass?: string;
}

function MonochromeLogo({
  sources,
  alt,
  fallbackLabel,
  darkSurface = false,
  heightClass = "h-6",
}: MonochromeLogoProps) {
  const [sourceIndex, setSourceIndex] = useState(0);
  const currentSrc = sources[sourceIndex];

  if (!currentSrc) {
    return (
      <span
        className={`inline-flex items-center font-mono text-[11px] uppercase tracking-[0.2em] font-semibold ${
          darkSurface ? "text-white" : "text-black"
        }`}
      >
        {fallbackLabel}
      </span>
    );
  }

  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={currentSrc}
      alt={alt}
      onError={() => setSourceIndex((prev) => prev + 1)}
      className={`${heightClass} w-auto max-w-[132px] object-contain grayscale contrast-125 select-none ${
        darkSurface ? "brightness-0 invert" : ""
      }`}
    />
  );
}

interface BrandLogosProps {
  contextLabel?: string;
  variant?: "light" | "dark";
}

export function BrandLogos({
  contextLabel,
  variant = "light",
}: BrandLogosProps) {
  const darkSurface = variant === "dark";

  return (
    <div className="flex items-center gap-3 min-w-0">
      <MonochromeLogo
        sources={["/logos/lechique.png", "/logos/lechique.svg"]}
        alt="Le Chique"
        fallbackLabel="LE CHIQUE"
        darkSurface={darkSurface}
      />
      <span
        aria-hidden="true"
        className={`h-4 w-px shrink-0 ${
          darkSurface ? "bg-neutral-600" : "bg-neutral-300"
        }`}
      />
      <MonochromeLogo
        sources={["/logos/michelin.png", "/logos/michelin.svg"]}
        alt="Guía Michelin"
        fallbackLabel="GUÍA MICHELIN"
        darkSurface={darkSurface}
      />
      {contextLabel && (
        <span
          className={`hidden md:inline-block font-mono text-[10px] uppercase tracking-[0.18em] border-l pl-3 truncate ${
            darkSurface
              ? "text-neutral-300 border-neutral-600"
              : "text-neutral-500 border-neutral-300"
          }`}
        >
          {contextLabel}
        </span>
      )}
    </div>
  );
}
