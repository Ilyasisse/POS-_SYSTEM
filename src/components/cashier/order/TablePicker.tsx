"use client";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { displayFont } from "@/components/customer/customer-order-styles";
type TableOption = { id: string; name: string };

export default function TablePicker({
  open,
  tables,
  onSelect,
}: {
  open: boolean;
  tables: TableOption[];
  onSelect: (id: string) => void;
}) {
  return (
    <Dialog open={open}>
      <DialogContent
        showCloseButton={false}
        className="border-border bg-card max-w-2xl rounded-[2rem] border p-6 sm:p-8"
      >
        <DialogHeader>
          <DialogTitle
            className="text-foreground text-center text-3xl sm:text-4xl"
            style={{ fontFamily: displayFont }}
          >
            Select an available table
          </DialogTitle>
          <DialogDescription className="text-center text-base">
            Choose the table before adding items. Occupied tables are hidden.
          </DialogDescription>
        </DialogHeader>
        {tables.length ? (
          <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-3">
            {tables.map((table) => (
              <Button
                key={table.id}
                type="button"
                variant="outline"
                onClick={() => onSelect(table.id)}
                className="border-border bg-card text-foreground hover:border-ring hover:bg-accent dark:bg-card dark:hover:bg-accent min-h-24 rounded-[1.5rem] border text-xl font-semibold shadow-sm"
              >
                {table.name}
              </Button>
            ))}
          </div>
        ) : (
          <div className="border-border text-muted-foreground mt-4 rounded-[1.5rem] border border-dashed p-8 text-center">
            Every active table is currently occupied.
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
