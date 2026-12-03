"use client";

import { useState } from "react";

interface MonochromeLogoProps {
  sources: string[];
  alt: string;
  fallbackLabel: string;
  darkSurface?: boolean;
  preserveColor?: boolean;
  heightClass?: string;
}

function MonochromeLogo({
  sources,
  alt,
  fallbackLabel,
  darkSurface = false,
  preserveColor = false,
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

  const colorClasses = preserveColor
    ? ""
    : `grayscale contrast-125 ${darkSurface ? "brightness-0 invert" : ""}`;

  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={currentSrc}
      alt={alt}
      onError={() => setSourceIndex((prev) => prev + 1)}
      className={`${heightClass} w-auto max-w-[170px] object-contain select-none ${colorClasses}`}
    />
  );
}

interface BrandLogosProps {
  contextLabel?: string;
  variant?: "light" | "dark";
  size?: "default" | "sidebar";
}

export function BrandLogos({
  contextLabel,
  variant = "light",
  size = "default",
}: BrandLogosProps) {
  const darkSurface = variant === "dark";
  const lechiqueHeight =
    size === "sidebar" ? "h-12 md:h-14" : "h-7";
  const michelinHeight =
    size === "sidebar" ? "h-9 md:h-10" : "h-6";

  return (
    <div className="flex items-center justify-between gap-3 min-w-0">
      <MonochromeLogo
        sources={["/logos/lechique.png", "/logos/lechique.svg"]}
        alt="Le Chique"
        fallbackLabel="LE CHIQUE"
        darkSurface={darkSurface}
        heightClass={lechiqueHeight}
      />
      <span
        aria-hidden="true"
        className={`h-6 w-px shrink-0 ${
          darkSurface ? "bg-white/15" : "bg-neutral-300"
        }`}
      />
      <MonochromeLogo
        sources={["/logos/michelin.png", "/logos/michelin.svg"]}
        alt="Guía Michelin"
        fallbackLabel="GUÍA MICHELIN"
        darkSurface={darkSurface}
        preserveColor
        heightClass={michelinHeight}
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
