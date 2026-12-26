import { useState } from "react";
import { letterOf, optionNames } from "./answers.ts";
import { averageTexts } from "./averages.ts";
import { Picture } from "./Picture.tsx";
import { combineRatings, countVotes, marks, rate } from "./ratings.ts";
import type { Answer, Question, Result } from "./types.ts";
import "./ratings.css";

// One row of buttons for each thing, in the order of the question.
export function RateEach({
  q,
  onVote,
}: {
  q: Question;
  onVote: (answer: Answer) => void;
}) {
  const [given, set] = useState(() => q.options.map(() => 0));
  const names = optionNames(q);
  return (
    <>
      {q.options.map(({ image, text }, i) => (
        <div className="rate-one" key={i}>
          <div className="rate-name">
            {image && <Picture src={image} alt={text ? "" : names[i]} />}
            {text && <span>{text}</span>}
          </div>
          <div className="vote-stars">
            {marks.map((mark) => (
              <button
                className="vote-tile"
                key={mark}
                aria-label={names[i] + ": " + mark}
                aria-pressed={given[i] === mark}
                onClick={() => set((before) => rate(before, i, mark))}
              >
                {mark}
              </button>
            ))}
          </div>
        </div>
      ))}
      <button
        className="vote-submit"
        disabled={!given.some(Boolean)}
        onClick={() => onVote(given)}
      >
        Submit
      </button>
    </>
  );
}

// The averages of the room, best first. A phone adds what its player gave.
export function Ratings({
  q,
  results,
  mine,
}: {
  q: Question;
  results: Result[];
  mine?: Result;
}) {
  if (!results.length) return <p>No votes this time</p>;
  const rated = combineRatings(q.options.length, results);
  const averages = averageTexts(rated);
  return (
    <>
      <h2 className="ratings-title">
        The room’s ratings <small>Average out of 5</small>
      </h2>
      <ol className="ratings">
        {rated.map(({ index, average, votes }, i) => {
          const { image, text } = q.options[index];
          const own = Number(mine?.answer[index]);
          return (
            <li className="live-bar" key={index}>
              <i style={{ width: 20 * average + "%" }} />
              {image && (
                <Picture
                  src={image}
                  alt={text ? "" : "Picture " + letterOf(index)}
                />
              )}
              <span>{text}</span>
              <div className="rating-average">
                {votes ? <b>{averages[i]}</b> : <small>No votes</small>}
                {votes > 0 && votes < results.length && (
                  <small>{countVotes(votes)}</small>
                )}
                {own > 0 && <small>You {own}</small>}
              </div>
            </li>
          );
        })}
      </ol>
    </>
  );
}
