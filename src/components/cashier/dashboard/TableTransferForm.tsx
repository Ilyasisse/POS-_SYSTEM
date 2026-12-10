import { transferOpenTableServiceFromCashier } from "@/app/cashier/actions";

export default function TableTransferForm({
  table,
  availableTables,
}: {
  table: { id: string; name: string };
  availableTables: { id: string; name: string }[];
}) {
  return (
    <form action={transferOpenTableServiceFromCashier} className="grid grid-cols-[1fr_auto] gap-2">
      <input type="hidden" name="sourceTableId" value={table.id} />
      <select
        name="targetTableId"
        required
        aria-label={`Move ${table.name} to an available table`}
        className="border-border bg-background h-11 min-w-0 rounded-xl border px-3 text-sm"
        defaultValue=""
      >
        <option value="" disabled>
          Move to table…
        </option>
        {availableTables.map((target) => (
          <option key={target.id} value={target.id}>
            {target.name}
          </option>
        ))}
      </select>
      <button
        type="submit"
        className="border-border bg-card hover:bg-muted h-11 rounded-xl border px-4 text-sm font-semibold"
      >
        Move
      </button>
    </form>
  );
}
