"use client";

import { Package } from "lucide-react";
import { useCallback, useState } from "react";
import { isSupplyPhotoKey, supplyPhotoUrl } from "@/lib/inventory/supply-photo";
import { cn } from "@/lib/utils";

export default function SupplyPhoto({
  supplyId,
  imageKey,
  className,
  loadingClassName,
  eager = false,
}: {
  supplyId: string | null;
  imageKey: string | null;
  className?: string;
  loadingClassName?: string;
  eager?: boolean;
}) {
  return (
    <span
      data-supply-photo
      className={cn("bg-muted relative block aspect-[4/3] overflow-hidden", className)}
    >
      <Photo
        key={imageKey}
        supplyId={supplyId}
        imageKey={imageKey}
        eager={eager}
        loadingClassName={loadingClassName}
      />
    </span>
  );
}

function Photo({
  supplyId,
  imageKey,
  eager,
  loadingClassName,
}: {
  supplyId: string | null;
  imageKey: string | null;
  eager: boolean;
  loadingClassName?: string;
}) {
  const [state, setState] = useState<"loading" | "ready" | "unavailable">("loading");
  const showImage = supplyId && isSupplyPhotoKey(imageKey) && state !== "unavailable";
  const showShimmer = showImage && state === "loading" && loadingClassName;
  const checkCachedImage = useCallback((image: HTMLImageElement | null) => {
    if (image?.complete) setState(image.naturalWidth ? "ready" : "unavailable");
  }, []);

  return (
    <>
      {showShimmer ? (
        <span aria-hidden="true" className={cn("block size-full", loadingClassName)} />
      ) : state !== "ready" ? (
        <span className="text-muted-foreground absolute inset-0 flex items-center justify-center">
          <Package aria-hidden="true" className="size-1/3 max-h-10 max-w-10" />
          {!showImage && <span className="sr-only">Photo unavailable</span>}
        </span>
      ) : null}
      {/* The browser sends the session cookie to the private photo route. */}
      {showImage && (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          ref={checkCachedImage}
          src={supplyPhotoUrl(supplyId, imageKey)}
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
