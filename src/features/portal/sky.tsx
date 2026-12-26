/** Decorative artwork for the careers banner. */
export function Sky() {
  return (
    <svg aria-hidden="true" viewBox="0 0 490 264" className="absolute right-0 bottom-0 h-full w-auto">
      <defs>
        <pattern id="hatch" width="4" height="4" patternUnits="userSpaceOnUse" patternTransform="rotate(35)">
          <path d="M0 0V4" stroke="#243fac" strokeWidth="1.2" />
        </pattern>
        <path id="fir" d="M0 0 1 -48 10 -20 5 -23 13 -8 6 -11 15 0H-12L-5 -12 -10 -9 -3 -22 -7 -20 1 -48Z" />
      </defs>
      <circle cx="325" cy="137" r="88" fill="#ffda72" />
      <g fill="white">
        <path d="M0 112q4-12 23-10c-2-27 43-33 48-3q22-8 30 13Z" />
        <path d="M383 92q8-16 27-13c3-25 36-34 51-10q27-6 37 23Z" />
        <path d="M104 50q5-9 16-7c5-16 30-15 33 1q10-2 16 6Z" />
      </g>
      <g stroke="#253a80" fill="none" strokeWidth="1.7" strokeLinecap="round">
        <path d="M172 152q7-3 11 3 2-8 10-9m230-12q7-1 10 5 4-7 10-6m-39 15q5 0 8 4 2-6 9-6" />
        <path d="M1 218C22 146 149 144 123 198c-16 31-61-4-30-34 31-31 79-8 165-60" strokeDasharray="5 6" />
      </g>
      <path fill="#bdcffa" d="M0 264q77-58 132-49c75 11 110-37 179-51 55-11 120 13 183 50v50Z" />
      <path fill="#92b2ff" d="M24 264q93-44 150-42c58 2 86-36 137-58-44 35-27 38-83 100Z" />
      <path fill="#658ff5" d="M112 264c66-47 141-37 217-56 69-18 123-40 167-37v93Z" />
      <path fill="url(#hatch)" d="M121 264c120-56 228-15 371-90v90Z" />
      <path fill="#365ddb" d="M170 264c110-2 182-43 236-49 37-4 58-12 88-20v69Z" />
      <g fill="#182f76">
        <path d="M275 264q30-13 73-17c76-7 83-36 146-46v63Z" />
        <use href="#fir" transform="translate(365 251) scale(.64 .8)" />
        <use href="#fir" transform="translate(381 248) scale(.45 .54)" />
        <use href="#fir" transform="translate(405 240) scale(.83 1.13)" />
        <use href="#fir" transform="translate(426 231) scale(.64 .8)" />
        <use href="#fir" transform="translate(453 223) scale(1.2 1.6)" />
        <use href="#fir" transform="translate(479 219) scale(.77 1.1)" />
      </g>
      <g stroke="#13275c" strokeWidth="2.4" strokeLinejoin="round">
        <path fill="#fff" d="m189 76 201-44-91 121-32-45Z" />
        <path fill="#3056da" d="m248 96 142-64-112 83-28 20Z" />
        <path fill="#182f76" d="m250 135 15-34 14 14Z" />
        <path fill="#fdfefe" d="m265 101 125-69-67 123Z" />
        <path fill="#b4caff" d="m265 101 125-69-116 77Z" stroke="none" />
        <path d="m208 101-33 12m62-8-62 24m48-6-18 8" strokeLinecap="round" strokeWidth="1.6" />
      </g>
    </svg>
  );
}
