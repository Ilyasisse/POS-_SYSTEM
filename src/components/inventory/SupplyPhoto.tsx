"use client";

import { Package } from "lucide-react";
import { useCallback, useState } from "react";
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
    <span
      data-supply-photo
      className={cn("bg-muted relative block aspect-[4/3] overflow-hidden", className)}
    >
      <Photo key={imageKey} supplyId={supplyId} imageKey={imageKey} sizes={sizes} eager={eager} />
    </span>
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
  const [state, setState] = useState<"loading" | "ready" | "unavailable">("loading");
  const showImage = supplyId && isSupplyPhotoVersion(imageKey) && state !== "unavailable";
  const checkCachedImage = useCallback((image: HTMLImageElement | null) => {
    if (image?.complete) setState(image.naturalWidth ? "ready" : "unavailable");
  }, []);

  return (
    <>
      {state !== "ready" && (
        <span className="text-muted-foreground absolute inset-0 flex items-center justify-center">
          <Package aria-hidden="true" className="size-1/3 max-h-10 max-w-10" />
          {!showImage && <span className="sr-only">Photo unavailable</span>}
        </span>
      )}
      {/* The browser sends the session cookie when selecting an already optimized variant. */}
      {showImage && (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          ref={checkCachedImage}
          src={supplyPhotoUrl(supplyId, imageKey, 384)}
          srcSet={supplyPhotoWidths
            .map((width) => supplyPhotoUrl(supplyId, imageKey, width) + " " + width + "w")
            .join(", ")}
          sizes={sizes}
          alt=""
          loading={eager ? "eager" : "lazy"}
          decoding="async"
          className={cn(
            "absolute inset-0 size-full object-cover",
            state !== "ready" && "opacity-0",
          )}
          onLoad={() => setState("ready")}
          onError={() => setState("unavailable")}
        />
      )}
    </>
  );
}
