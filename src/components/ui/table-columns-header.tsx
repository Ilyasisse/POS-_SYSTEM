import { TableHead } from "@/components/ui/table";

export function TableColumnsHeader({ columns }: { columns: readonly string[] }) {
  return (
    <thead>
      <tr>
        {columns.map((column) => (
          <TableHead key={column}>{column}</TableHead>
        ))}
      </tr>
    </thead>
  );
}
