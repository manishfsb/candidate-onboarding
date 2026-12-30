import styles from "./workspace.module.css";

const icons = {
  home: "M3 10 12 3 21 10v10H15v-7H9v7H3Z",
  user: "M16 8a4 4 0 1 1-8 0 4 4 0 1 1 8 0ZM4 21a8 7 0 0 1 16 0",
  users: "M13 8a4 4 0 1 1-8 0 4 4 0 1 1 8 0ZM2 20a7 6 0 0 1 14 0M16 4a4 4 0 0 1 0 8m2 3q4 1 4 5",
  bell: "M6 9a6 6 0 0 1 12 0c0 6 3 6 3 8H3c0-2 3-2 3-8M10 20q2 2 4 0",
  plus: "M5 12h14M12 5v14",
  create: "M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M8 12h8M12 8v8",
  chart: "M4 19v-6m6 6V5m6 14V9m5 10V3",
  settings: "m9 4 1-2h4l1 2 2 1 2-.3 2.5 3.7-1.5 2v3l1.5 2-2.5 4-2-.4-2 1-1 2h-4l-1-2-2-1-2 .4-2.5-4 1.5-2v-3l-1.5-2L5 4.7 7 5ZM15 12a3.5 3.5 0 1 1-7 0 3.5 3.5 0 1 1 7 0",
  search: "M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0Zm-2 5 6 6",
  sidebar: "M3 4h18v16H3ZM9 4v16m7-11-3 3 3 3",
  menu: "M3 5h18M3 12h18M3 19h18",
  x: "m5 5 14 14M19 5 5 19",
  flag: "M4 22V3m0 1h14l-3 5 3 5H4",
  passed: "M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M8 12l3 3 5-6",
  below: "M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M8 12h8",
  refresh: "M20 11a8 8 0 0 0-14-4L3 10m0-6v6h6M4 13a8 8 0 0 0 14 4l3-3m0 6v-6h-6",
  code: "m7 7-5 5 5 5M17 7l5 5-5 5M14 4l-4 16",
  layers: "m12 2 10 5-10 5L2 7ZM2 12l10 5 10-5M2 17l10 5 10-5",
  pen: "M4 16 17 3l4 4-13 13-5 1ZM14 6l4 4",
  growth: "M3 18l7-7 4 4 7-10m-7 0h7v7",
  chat: "M21 11a9 8 0 0 1-9 8l-4-.5L3 21l1.4-5.7A9 8 0 1 1 21 11ZM8 11h8",
  megaphone: "m4 9 15-6v17L4 14H2V9Zm1 6 2 6h3l-2-5M22 9v5",
  box: "m12 2 9 5v10l-9 5-9-5V7ZM3 7l9 5 9-5m-9 5v10M8 5l9 5",
  job: "M3 7h18v13H3ZM9 7V4h6v3M3 12q9 4 18 0m-9 1v2",
  calendar: "M4 5h16v16H4ZM8 3v4m8-4v4M4 10h16M9 15h2m3 0h1",
  arrow: "M4 12h16m-6-6 6 6-6 6",
  left: "m15 6-6 6 6 6",
  right: "m9 6 6 6-6 6",
  filter: "M3 7h5m4 0h9M3 17h10m4 0h4M8 5h4v4H8Zm5 10h4v4h-4Z",
  pin: "M20 10c0 6-8 12-8 12S4 16 4 10a8 8 0 1 1 16 0ZM15 10a3 3 0 1 1-6 0 3 3 0 1 1 6 0Z",
  post: "M5 3h9l5 5v13H5ZM14 3v6h5M9 13h6m-6 4h5",
  form: "m3 6 2 2 3-4m3 2h10M3 13l2 2 3-4m3 2h10M3 20h5m3 0h10",
  spark: "m10 4 2 6 6 2-6 2-2 6-2-6-6-2 6-2ZM19 2v6m-3-3h6m-3 12v4m-2-2h4",
  board: "M3 4h7v15H3Zm11 0h7v10h-7Z",
  list: "M3 5h1m4 0h13M3 12h1m4 0h13M3 19h1m4 0h13",
  clock: "M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M12 7v5l3 2",
  video: "M3 6h12v12H3Zm12 4 6-3v10l-6-3",
  education: "m2 9 10-5 10 5-10 5ZM6 11v6q6 5 12 0v-6m4-2v7",
  xLogo: "M4 3h4.5L20 21h-4.5ZM19.5 3l-6.8 7.7M11.2 13.2 4.5 21",
  github: "M9 22v-4c-3.5 1.2-4-1.5-5-2m11 6v-4a4 4 0 0 0-1-3c3.5-.4 6-2 6-6a5 5 0 0 0-1.4-3.5A5 5 0 0 0 18.5 2C17 2 15 3.3 15 3.3a12 12 0 0 0-6 0S7 2 5.5 2a5 5 0 0 0-.1 3.5A5 5 0 0 0 4 9c0 4 2.5 5.6 6 6a4 4 0 0 0-1 3",
  star: "m12 3 2.7 5.8 6.3.8-4.6 4.3 1.2 6.2-5.6-3.1-5.6 3.1 1.2-6.2L3 9.6l6.3-.8Z",
  fork: "M8 5a2 2 0 1 1-4 0 2 2 0 1 1 4 0ZM20 5a2 2 0 1 1-4 0 2 2 0 1 1 4 0ZM14 19a2 2 0 1 1-4 0 2 2 0 1 1 4 0ZM6 7v2q0 3 3 3h6q3 0 3-3V7m-6 5v5",
  merge: "M8 5a2 2 0 1 1-4 0 2 2 0 1 1 4 0ZM8 19a2 2 0 1 1-4 0 2 2 0 1 1 4 0ZM20 14a2 2 0 1 1-4 0 2 2 0 1 1 4 0ZM6 7v10M6 7q1 7 10 7",
  globe: "M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0ZM2 12h20M12 2q-9 10 0 20 9-10 0-20Z",
  logout: "M10 4H4v16h6M9 12h12M16 7l5 5-5 5",
  down: "m6 9 6 6 6-6",
  external: "M6 18 18 6M7 6h11v11",
  download: "M12 3v12m-5-5 5 5 5-5M4 20h16",
  check: "m4 12 5 5 11-11",
  link: "M10 14a4 4 0 0 0 6 0l3-3a4.2 4.2 0 0 0-6-6l-1 1M14 10a4 4 0 0 0-6 0l-3 3a4.2 4.2 0 0 0 6 6l1-1",
  mail: "M3 5h18v14H3ZM3 6l9 7 9-7",
  calendarAsk: "M4 5h16v16H4ZM8 3v4m8-4v4M4 10h16M10.4 13.8a1.7 1.7 0 1 1 2.5 1.5q-.9.4-.9 1.2M12 18.6v.01",
  videoOff: "M3 6h12v12H3Zm12 4 6-3v10l-6-3M2 2l20 20",
  hourglass: "M6 3h12M6 21h12M7 3v4l5 5 5-5V3M7 21v-4l5-5 5 5v4",
  thumbUp: "M7 11v9H3v-9ZM7 11l4-8q3 0 3 3v4h5q2 0 2 2l-2 6q-.5 2-2 2H7",
  thumbDown: "M17 13V4h4v9ZM17 13l-4 8q-3 0-3-3v-4H5q-2 0-2-2l2-6q.5-2 2-2h10",
  heart: "M12 20 4.5 12.5a4.8 4.8 0 0 1 7.5-6 4.8 4.8 0 0 1 7.5 6Z",
  info: "M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M12 11v5.5M12 7.5v.01",
  help: "M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M9.5 9.5a2.5 2.5 0 1 1 3.6 2.2q-1.1.6-1.1 1.8M12 17v.01",
  ban: "M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M5.7 5.7l12.6 12.6",
  phone: "M5 3h4l2 5-3 2q2 4 6 6l2-3 5 2v4q0 2-2 2C10 21 3 14 3 5q0-2 2-2Z",
};

export type IconName = keyof typeof icons;
export function Icon({ name, size = 18 }: { name: IconName; size?: number }) {
  return <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none"
    stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
    <path d={icons[name]} />
  </svg>;
}

const disciplines = {
  Engineering: "code", Product: "layers", Sales: "growth", Operations: "box",
  "Customer Success": "chat", Marketing: "megaphone", Design: "pen",
} as const;

export function JobIcon({ team }: { team: string }) {
  const name = Object.hasOwn(disciplines, team) ? disciplines[team as keyof typeof disciplines] : "job";
  return <span className={styles.symbol} data-icon={name}><Icon name={name} size={16} /></span>;
}

const colors = [
  ["#ffdfa1", "#ef714c"], ["#c6dcff", "#5489ef"], ["#fdd4e5", "#d16fbe"],
  ["#cfefda", "#51b48e"], ["#dacffc", "#9773eb"], ["#ffe8b7", "#f7a134"],
  ["#b5ebe4", "#2ab2ac"], ["#ffd3dc", "#f47591"],
];
const faces = [
  "M2 43Q1 24 9 17Q5 5 13 8L21 13Q30 1 33 9L32 17Q41 22 40 43Z",
  "M4 42V24C4 2 36 0 36 24V42Z",
  "M1 41V19Q1 9 10 11Q13 1 21 9Q31 3 34 13Q41 14 39 25V41Z",
  "M2 41Q1 18 6 12L15 14Q19 4 24 11L32 8Q39 17 38 41Z",
];

export function Avatar({ id }: { id: string }) {
  const n = parseInt(id.slice(-6), 16);
  const [bg, fg] = colors[n % colors.length];
  return <svg className={styles.avatar} aria-hidden="true" viewBox="0 0 40 40" style={{background: bg}}>
    <g transform={`rotate(${n % 2 ? -6 : 6} 20 20)`}>
      <path fill={fg} d={faces[n % faces.length]} />
      {n % 4 === 1 && <path d="M9 13Q17 3 27 8L31 14H6" fill="#254990" stroke="#254990" strokeWidth="2"/>}
      <g fill="#22243c"><ellipse cx="14" cy="21" rx="1.6" ry="2.4"/><ellipse cx="27" cy="21" rx="1.6" ry="2.4"/></g>
      {n % 3 === 0 && <g stroke="#282644" strokeWidth="1.3" fill="none">
        <circle cx="14" cy="21" r="5"/><circle cx="27" cy="21" r="5"/><path d="M19 21H22M9 20L5 19M32 20L36 19"/>
      </g>}
      <path d="M17 27Q20 32 24 27" fill="none" stroke="#25263a" strokeWidth="1.8" strokeLinecap="round"/>
      <path d="M1 43Q20 30 39 43Z" fill={n % 2 ? "#26355c" : "#fff3dd"}/>
    </g>
  </svg>;
}
