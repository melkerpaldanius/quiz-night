import { letterOf } from "./answers.ts";
import { averageTexts } from "./averages.ts";
import { combineOrders } from "./favorites.ts";
import { Picture } from "./Picture.tsx";
import type { Question, Result } from "./types.ts";
import "./favorites.css";

// The order of the room, best first. The number is the average place, so the
// room can see how close it was. A phone adds where its player put each option.
export function Favorites({
  q,
  results,
  mine,
}: {
  q: Question;
  results: Result[];
  mine?: Result;
}) {
  const count = q.options.length;
  const combined = combineOrders(count, results);
  if (!combined.length) return <p>No votes this time</p>;
  const averages = averageTexts(combined);
  const own = mine && [...mine.answer].map(Number);
  return (
    <>
      <h2 className="favorites-title">
        The room’s order <small>Average place</small>
      </h2>
      <ol className="favorites">
        {combined.map(({ index, place, shared, average }, i) => {
          const { image, text } = q.options[index];
          const share = (count - average) / (count - 1);
          return (
            <li className="live-bar" key={index}>
              <i style={{ width: 100 * share + "%" }} />
              <div className="favorite-place">
                <b>#{place}</b>
                {shared && <small>shared</small>}
              </div>
              {image && (
                <Picture
                  src={image}
                  alt={text ? "" : "Picture " + letterOf(index)}
                />
              )}
              <span>{text}</span>
              <div className="favorite-place">
                <b>{averages[i]}</b>
                {own && <small>Your #{own.indexOf(index) + 1}</small>}
              </div>
            </li>
          );
        })}
      </ol>
    </>
  );
}
