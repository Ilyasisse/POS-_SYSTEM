import { Skeleton } from "@/components/ui/skeleton";

import InventoryCardSkeletons from "./InventoryCardSkeletons";
import styles from "./loading.module.css";

export default function InventoryLoading() {
  return (
    <main className="bg-background min-h-[calc(100dvh-4rem)] px-3 py-3 lg:px-8 lg:py-6">
      <p role="status" className="sr-only">
        Loading supplies…
      </p>
      <div className="mx-auto max-w-xl space-y-3 lg:max-w-7xl lg:space-y-4" aria-hidden="true">
        <Skeleton className={`${styles.wave} h-11 w-full lg:h-16`} />
        <div className="grid grid-cols-4 gap-1.5 lg:gap-3">
          {Array.from({ length: 4 }, (_, index) => (
            <Skeleton key={index} className={`${styles.wave} h-11 rounded-full`} />
          ))}
        </div>
        <InventoryCardSkeletons />
      </div>
    </main>
  );
}
