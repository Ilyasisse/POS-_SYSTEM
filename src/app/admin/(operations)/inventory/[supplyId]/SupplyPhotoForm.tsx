"use client";

import { useCallback, useRef, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card } from "@/components/ui/card";
import { useToast } from "@/components/ui/toast";
import SupplyPhoto from "@/components/inventory/SupplyPhoto";
import {
  maxSupplyPhotoBytes,
  supplyPhotoTypes,
  supplyPhotoUrl,
} from "@/lib/inventory/supply-photo";

export default function SupplyPhotoForm({
  supplyId,
  imageKey,
}: {
  supplyId: string;
  imageKey: string | null;
}) {
  const router = useRouter();
  const { toast } = useToast();
  const fileInput = useRef<HTMLInputElement>(null);
  const inFlight = useRef(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [preview, setPreview] = useState<File | null>(null);
  const previewImage = useCallback(
    (image: HTMLImageElement | null) => {
      if (!image || !preview) return;
      const source = URL.createObjectURL(preview);
      image.src = source;
      return () => URL.revokeObjectURL(source);
    },
    [preview],
  );

  async function updatePhoto(file?: File) {
    if (inFlight.current) return;
    setError("");
    if (file && file.size > maxSupplyPhotoBytes) {
      setError("Choose a photo no larger than 4 MB.");
      return;
    }

    inFlight.current = true;
    setPending(true);
    try {
      const response = await fetch(supplyPhotoUrl(supplyId), {
        method: file ? "PUT" : "DELETE",
        headers: {
          "If-Match": '"' + (imageKey ?? "none") + '"',
          ...(file && { "Content-Type": file.type }),
        },
        body: file,
      });
      if (!response.ok) {
        const result = await response.json().catch(() => null);
        setError(result?.error ?? "Could not save the supply photo.");
        return;
      }
      if (fileInput.current) fileInput.current.value = "";
      setPreview(null);
      toast({ tone: "success", description: file ? "Supply photo saved" : "Supply photo removed" });
      router.refresh();
    } catch {
      setError("Could not confirm the photo update. Refresh to check the current photo.");
    } finally {
      inFlight.current = false;
      setPending(false);
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const file = fileInput.current?.files?.[0];
    if (file) void updatePhoto(file);
  }

  return (
    <Card className="max-w-2xl p-5">
      <h2 className="font-semibold">Supply photo</h2>
      {preview ? (
        // A selected local file is previewed without sending it to the image optimizer.
        // eslint-disable-next-line @next/next/no-img-element
        <img
          ref={previewImage}
          width={192}
          height={144}
          alt="Preview before saving"
          className="aspect-[4/3] w-48 max-w-full rounded-xl object-cover"
        />
      ) : (
        <SupplyPhoto
          supplyId={supplyId}
          imageKey={imageKey}
          sizes="192px"
          className="w-48 max-w-full rounded-xl"
        />
      )}
      <form onSubmit={submit} className="grid gap-3">
        <label className="grid gap-1.5 text-sm font-medium">
          {imageKey ? "Choose replacement photo" : "Choose supply photo"}
          <Input
            ref={fileInput}
            type="file"
            disabled={pending}
            accept={supplyPhotoTypes.join(",")}
            onChange={(event) => {
              const file = event.target.files?.[0];
              const previewable =
                file &&
                file.size <= maxSupplyPhotoBytes &&
                supplyPhotoTypes.some((type) => type === file.type);
              setPreview(previewable ? file : null);
              setError("");
            }}
            required
          />
        </label>
        <p className="text-muted-foreground text-sm">JPEG, PNG, or WebP up to 4 MB.</p>
        {error && (
          <p role="alert" className="text-destructive text-sm">
            {error}
          </p>
        )}
        <div className="flex flex-wrap gap-2">
          <Button type="submit" disabled={pending}>
            {pending ? "Saving…" : "Save photo"}
          </Button>
          {imageKey && (
            <Button
              type="button"
              variant="outline"
              disabled={pending}
              onClick={() => void updatePhoto()}
            >
              Remove photo
            </Button>
          )}
        </div>
      </form>
    </Card>
  );
}
