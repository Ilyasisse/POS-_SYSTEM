import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

export default function ReceiptSearchForm({ q, allTime }: { q: string; allTime: boolean }) {
  return (
    <form className="flex flex-col gap-3 sm:flex-row">
      <Input
        name="q"
        defaultValue={q}
        inputMode="numeric"
        placeholder="Order number, for example #123"
        className="flex-1"
      />
      <select
        name="scope"
        defaultValue={allTime ? "all" : "today"}
        className="bg-background h-10 rounded-lg border px-3 text-sm"
      >
        <option value="today">Current business day</option>
        <option value="all">All time</option>
      </select>
      <Button type="submit">Search</Button>
    </form>
  );
}
