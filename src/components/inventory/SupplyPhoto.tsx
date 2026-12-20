"use client";

import { Package } from "lucide-react";
import { useState } from "react";
import {
  isSupplyPhotoVersion,
  supplyPhotoUrl,
  supplyPhotoWidths,
} from "@/lib/inventory/supply-photo";
import { cn } from "@/lib/utils";

export default function SupplyPhoto({
  supplyId,
  imageKey,
  sizes,
  className,
  eager = false,
}: {
  supplyId: string | null;
  imageKey: string | null;
  sizes: string;
  className?: string;
  eager?: boolean;
}) {
  return (
    <div className={cn("bg-muted relative aspect-[4/3] overflow-hidden", className)}>
      <Photo key={imageKey} supplyId={supplyId} imageKey={imageKey} sizes={sizes} eager={eager} />
    </div>
  );
}

function Photo({
  supplyId,
  imageKey,
  sizes,
  eager,
}: {
  supplyId: string | null;
  imageKey: string | null;
  sizes: string;
  eager: boolean;
}) {
  const [failed, setFailed] = useState(false);
  if (!supplyId || !isSupplyPhotoVersion(imageKey) || failed) {
    return (
      <span className="text-muted-foreground absolute inset-0 flex items-center justify-center">
        <Package aria-hidden="true" className="size-1/3 max-h-10 max-w-10" />
        <span className="sr-only">Photo unavailable</span>
      </span>
    );
  }

  // These variants are already optimized. The browser sends the session cookie
  // directly to the authenticated route when selecting a responsive source.
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={supplyPhotoUrl(supplyId, imageKey, 384)}
      srcSet={supplyPhotoWidths
        .map((width) => supplyPhotoUrl(supplyId, imageKey, width) + " " + width + "w")
        .join(", ")}
      sizes={sizes}
      alt=""
      loading={eager ? "eager" : "lazy"}
      decoding="async"
      className="absolute inset-0 size-full object-cover"
      onError={() => setFailed(true)}
    />
  );
}
