"use client";

import { Package } from "lucide-react";
import { useCallback, useState } from "react";
import { isSupplyPhotoKey, supplyPhotoUrl } from "@/lib/inventory/supply-photo";
import { cn } from "@/lib/utils";

export default function SupplyPhoto({
  supplyId,
  imageKey,
  className,
  eager = false,
  media,
}: {
  supplyId: string | null;
  imageKey: string | null;
  className?: string;
  eager?: boolean;
  media?: string;
}) {
  return (
    <span
      data-supply-photo
      className={cn("bg-muted relative block aspect-[4/3] overflow-hidden", className)}
    >
      <Photo key={imageKey} supplyId={supplyId} imageKey={imageKey} eager={eager} media={media} />
    </span>
  );
}

function Photo({
  supplyId,
  imageKey,
  eager,
  media,
}: {
  supplyId: string | null;
  imageKey: string | null;
  eager: boolean;
  media?: string;
}) {
  const [state, setState] = useState<"loading" | "ready" | "unavailable">("loading");
  const src =
    supplyId && isSupplyPhotoKey(imageKey) && state !== "unavailable"
      ? supplyPhotoUrl(supplyId, imageKey)
      : undefined;
  const checkCachedImage = useCallback((image: HTMLImageElement | null) => {
    if (image?.currentSrc && image.complete) {
      setState(image.naturalWidth ? "ready" : "unavailable");
    }
  }, []);
  // The browser sends the session cookie to the private photo route.
  const image = src && (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      ref={checkCachedImage}
      src={media ? undefined : src}
      alt=""
      loading={eager ? "eager" : "lazy"}
      decoding="async"
      className={cn("absolute inset-0 size-full object-cover", state !== "ready" && "opacity-0")}
      onLoad={() => setState("ready")}
      onError={() => setState("unavailable")}
    />
  );

  return (
    <>
      {state !== "ready" && (
        <span className="text-muted-foreground absolute inset-0 flex items-center justify-center">
          <Package aria-hidden="true" className="size-1/3 max-h-10 max-w-10" />
          {!src && <span className="sr-only">Photo unavailable</span>}
        </span>
      )}
      {media && src ? (
        <picture>
          <source media={media} srcSet={src} />
          {image}
        </picture>
      ) : (
        image
      )}
    </>
  );
}
