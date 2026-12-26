import { ArrowLeft, ArrowRight } from "lucide-react";

// Turns the pages of a list that is too long for the screen.
export function Pages({
  of: things,
  page,
  setPage,
  first,
  last,
  total,
}: {
  of: string;
  page: number;
  setPage: (page: number) => void;
  first: number;
  last: number;
  total: number;
}) {
  return (
    <nav
      className="pages"
      aria-label={things[0].toUpperCase() + things.slice(1)}
    >
      <button
        className="secondary"
        aria-label={"Previous " + things}
        disabled={!page}
        onClick={() => setPage(page - 1)}
      >
        <ArrowLeft size={18} />
      </button>
      <span>
        {first}–{last} of {total}
      </span>
      <button
        className="secondary"
        aria-label={"Next " + things}
        disabled={last >= total}
        onClick={() => setPage(page + 1)}
      >
        <ArrowRight size={18} />
      </button>
    </nav>
  );
}
