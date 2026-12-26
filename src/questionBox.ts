export const hostQuestionLength = 180;
const questionsPerPlayer = 3;
const questionsPerGame = 100;

export type HostQuestion = {
  id: number;
  text: string;
  approved: boolean;
  support: number;
  mine?: boolean;
  supported?: boolean;
};

export type QuestionBoxView = {
  open: boolean;
  remaining?: number;
  entries: HostQuestion[];
  featured?: HostQuestion;
};

type Entry<Player> = {
  id: number;
  text: string;
  author: Player;
  support: Set<Player>;
  status: "pending" | "approved" | "rejected";
};

type Box<Player> = {
  open: boolean;
  featured?: Entry<Player>;
  entries: Entry<Player>[];
};

function moderate<Player>(box: Box<Player>, action: unknown, id: unknown) {
  if (action === "open" || action === "close") {
    box.open = action === "open";
    if (!box.open) box.featured = undefined;
    return;
  }
  if (action === "hide") {
    box.featured = undefined;
    return;
  }
  const entry = box.entries.find((entry) => entry.id === id);
  if (!entry || entry.status === "rejected")
    return "That question is unavailable.";
  if (action === "approve") entry.status = "approved";
  else if (action === "reject") {
    entry.status = "rejected";
    if (box.featured === entry) box.featured = undefined;
  } else if (action === "show" && entry.status === "approved")
    box.featured = entry;
  else return "Choose an approved question.";
}

function view<Player>(
  { open, featured, entries }: Box<Player>,
  player?: Player,
): QuestionBoxView | undefined {
  if (!open && !entries.length) return;
  const visible = (entry: Entry<Player>): HostQuestion => ({
    id: entry.id,
    text: entry.text,
    approved: entry.status === "approved",
    support: entry.support.size,
    ...(player !== undefined && {
      mine: entry.author === player,
      supported: entry.support.has(player),
    }),
  });
  return {
    open,
    remaining:
      player === undefined
        ? undefined
        : questionsPerPlayer -
          entries.filter((entry) => entry.author === player).length,
    entries: entries
      .filter((entry) =>
        player === undefined
          ? entry.status !== "rejected"
          : entry.status === "approved",
      )
      .map(visible),
    featured: player === undefined && featured ? visible(featured) : undefined,
  };
}

export function questionBox<Player>() {
  const box: Box<Player> = { open: false, entries: [] };
  const { entries } = box;

  function submit(player: Player, input: unknown) {
    if (!box.open) return "The question box is closed.";
    if (typeof input !== "string" || input.length > hostQuestionLength)
      return "Enter a question of 1 to 180 characters.";
    const text = input.trim();
    if (!text) return "Enter a question of 1 to 180 characters.";
    const mine = entries.filter((entry) => entry.author === player);
    // If a reply was lost, asking exactly the same question costs no slot.
    if (mine.some((entry) => entry.text === text)) return;
    if (mine.length >= questionsPerPlayer)
      return "You have asked all your questions.";
    if (entries.length >= questionsPerGame) return "The question box is full.";
    entries.push({
      id: entries.length + 1,
      text,
      author: player,
      status: "pending",
      support: new Set(),
    });
  }

  function support(player: Player, id: unknown) {
    if (!box.open) return "The question box is closed.";
    const entry = entries.find((entry) => entry.id === id);
    if (!entry || entry.status !== "approved")
      return "That question is unavailable.";
    if (entry.author === player) return "That is your own question.";
    entry.support.add(player);
  }

  return {
    submit,
    support,
    moderate: (action: unknown, id: unknown) => moderate(box, action, id),
    view: (player?: Player) => view(box, player),
  };
}
