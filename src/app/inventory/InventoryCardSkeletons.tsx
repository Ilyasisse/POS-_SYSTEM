import { Card } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";

import styles from "./loading.module.css";

export default function InventoryCardSkeletons() {
  return (
    <div aria-hidden="true" className="grid grid-cols-2 gap-2.5 lg:gap-3 2xl:grid-cols-3">
      {Array.from({ length: 6 }, (_, index) => (
        <Card
          key={index}
          className="min-w-0 gap-0 overflow-hidden rounded-xl py-0 lg:gap-3 lg:rounded-3xl lg:p-4"
        >
          <Skeleton className={`${styles.wave} aspect-[4/3] rounded-none lg:hidden`} />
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
  );
}
