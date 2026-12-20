/** Original ASCII art: the hood in the woods, lantern in hand, and someone watching from the trees. */
const ART = `
     ^                  .-%%-.                      ^
    ^^^               .%%%%%%%%.                   ^^^
   ^^^^^             %%%%%%%%%%%%                 ^^^^^
  ^^^^^^^           %%%%''''''%%%%               ^^^^^^^
 ^^^^^^^^^         %%%' .    . '%%%             ^^^^^^^^^
   ^^^^^          %%%%    __    %%%%              ^^^^^
  ^^^^^^^         %%%%%.      .%%%%%             ^^^^^^^
 ^^^^^^^^^        %%%%%%%%::%%%%%%%%            ^^^^^^^^^
^^^^^^^^^^^      %%%%%%%%%::%%%%%%%%%          ^^^^^^^^^^^
    |||         %%%%%%%%%%::%%%%%%%%%%             |||
    |||        %%%%%%%%%%%::%%%%%%%%%%%            |||
              %%%%%%%%%%%%::%%%%%%%%%%%%__
             %%%%%%%%%%%%%::%%%%%%%%%%%%%  \\
            %%%%%%%%%%%%%%::%%%%%%%%%%%%%%  .-.     @ @
           %%%%%%%%%%%%%%%::%%%%%%%%%%%%%%% |*|
          %%%%%%%%%%%%%%%%::%%%%%%%%%%%%%%%% '-'
  ,,,,  ,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,  ,,,`.slice(1);

/** Colour by glyph: the hood is red, the lantern glows, the eyes blink, the woods stay dim. */
function tone(run: string): string | null {
  const ch = run[0];
  if (ch === "%") return "text-blood";
  if (ch === "*") return "hood-lantern text-lantern";
  if (ch === "@") return "hood-eyes text-ember";
  if (ch === "^" || run === "|||") return "text-[#3d5446]";
  if (ch === ",") return "text-[#2f3d35]";
  return "text-bone/80";
}

export function HoodArt({ className = "" }: { className?: string }) {
  return (
    <pre
      role="img"
      aria-label="ASCII art of a girl in a red hood holding a lantern in a dark wood, with two eyes watching from the trees"
      className={`select-none font-mono leading-[1.15] ${className}`}
    >
      {ART.split("\n").map((line, i) => (
        <div key={i}>
          {line.split(/(%+|\^+|,+|\|+|\*|@|\s+)/).filter(Boolean).map((run, j) => {
            const cls = /^\s+$/.test(run) ? null : tone(run);
            return cls ? (
              <span key={j} className={cls}>
                {run}
              </span>
            ) : (
              run
            );
          })}
          {line === "" ? " " : null}
        </div>
      ))}
    </pre>
  );
}
