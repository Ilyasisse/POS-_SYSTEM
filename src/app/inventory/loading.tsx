import { Card } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";

import styles from "./loading.module.css";

export default function InventoryLoading() {
  return (
    <main className="bg-background min-h-[calc(100dvh-4rem)] px-3 py-3 lg:px-8 lg:py-6">
      <p role="status" className="sr-only">
        Loading supplies…
      </p>
      <div className="mx-auto max-w-7xl space-y-3 lg:space-y-4" aria-hidden="true">
        <Skeleton className={`${styles.wave} h-11 w-full lg:h-16`} />
        <div className="grid grid-cols-4 gap-1.5 lg:gap-3">
          {Array.from({ length: 4 }, (_, index) => (
            <Skeleton key={index} className={`${styles.wave} h-11 rounded-full`} />
          ))}
        </div>
        <div className="grid grid-cols-2 gap-2.5 lg:gap-3 2xl:grid-cols-3">
          {Array.from({ length: 6 }, (_, index) => (
            <Card
              key={index}
              className="min-w-0 gap-0 overflow-hidden rounded-xl py-0 lg:gap-3 lg:rounded-3xl lg:p-4"
            >
              <Skeleton className={`${styles.wave} aspect-4/3 rounded-none lg:hidden`} />
              <div className="hidden justify-between lg:flex">
                <Skeleton className={`${styles.wave} size-10 rounded-2xl`} />
                <Skeleton className={`${styles.wave} h-6 w-16 rounded-full`} />
              </div>
              <div className="grid gap-1 p-2 lg:gap-2 lg:p-0">
                <Skeleton className={`${styles.wave} h-5 w-3/4 lg:h-6`} />
                <Skeleton className={`${styles.wave} h-5 w-1/2`} />
              </div>
              <Skeleton className={`${styles.wave} hidden h-9 rounded-full lg:block`} />
            </Card>
          ))}
        </div>
      </div>
    </main>
  );
}
