"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState, type RefObject, useSyncExternalStore, type DragEvent } from "react";
import type { BoardData } from "./candidates";
import { Avatar, Icon } from "./icons";
import { InterviewRows } from "./interview-rows";
import { FilterZone, LocalTime } from "./local-time";
import { MoveDialog } from "./move-dialog";
import { boardMoves } from "./overrides";
import m from "./moves.module.css";
import { scoreStatuses, stages, stageKeys, type Stage } from "./stages";
import s from "./workspace.module.css";

type Row = BoardData["rows"][number];
const stateLabels = { pending: "Pending", running: "Running", failed: "Failed" };

function Score({ row }: { row: Row }) {
  if (!scoreStatuses.includes(row.status)) return null;
  const state = row.screening_state;
  return <span className={s.score}>
    <Icon name="spark" size={14}/>AI score
    <strong>{state === "done" ? row.score ?? "Not scored" : stateLabels[state]}</strong>
    {state !== "done" && row.score !== null && <small>Previous score {row.score}</small>}
  </span>;
}

function listen(resize: () => void) {
  window.addEventListener("resize", resize);
  return () => window.removeEventListener("resize", resize);
}

function columns() {
  const width = window.innerWidth;
  return width < 490 ? 1 : width < 760 ? 2 : width < 1100 ? 3 : 4;
}

/** The time in Offer starts when the letter goes out. */
function Age({ row: { days, stage, status } }: { row: Pick<Row, "days" | "stage" | "status"> }) {
  if (stage === "offer" && status === "in_interview") return null;
  return <small className={s.age} title="Time in this stage"><Icon name="clock" size={13}/>
    <span className="sr-only">Time in this stage: </span>{days} {days === 1 ? "day" : "days"}</small>;
}

/** Who the offer waits for, before it goes to the candidate. */
function OfferBadge({ asked }: Pick<Row, "asked">) {
  const text = !asked ? "The offer letter has not been sent yet"
    : asked.sent ? `Emailed to ${asked.name}, who has to confirm the offer` : `The email to ${asked.name} may not have gone out. Open the profile to send it again`;
  return <span className={s.badge} role="img" title={text} aria-label={text}>
    <Icon name={asked ? "mail" : "post"} size={16}/><Icon name={asked && !asked.sent ? "x" : "hourglass"} size={13}/>
  </span>;
}

/** Keeps people who applied for the same role together. The role with the newest application comes first. */
function byRole(rows: Row[]) {
  const roles = new Map<string, Row[]>();
  for (const row of rows) roles.set(row.job_id, [...(roles.get(row.job_id) ?? []), row]);
  return [...roles.values()].flat();
}

type BoardProps = {
  columns: { stage: Stage; rows: Row[] }[];
  size: number;
  board: RefObject<HTMLDivElement | null>;
  onScroll: () => void;
  allJobs: boolean;
  showStage: (stage: Stage) => void;
};

function StageBoard({ columns, size, board, onScroll, allJobs, showStage }: BoardProps) {
  const [dragging, setDragging] = useState<Row | null>(null);
  const [hovered, setHovered] = useState<Stage | null>(null);
  const [move, setMove] = useState<{ row: Row; destination?: Stage } | null>(null);
  const [notice, setNotice] = useState("");
  const targets = dragging ? boardMoves(dragging.status, dragging.stage) : [];

  function endDrag() {
    setDragging(null);
    setHovered(null);
  }

  function dropTarget(stage: Stage) {
    if (!dragging || !targets.some(target => target.stage === stage)) return {};
    return {
      "data-drop": hovered === stage ? "over" : "ready",
      onDragOver(event: DragEvent) {
        event.preventDefault();
        event.dataTransfer.dropEffect = "move";
        setHovered(stage);
      },
      onDragLeave(event: DragEvent) {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setHovered(null);
      },
      onDrop(event: DragEvent) {
        event.preventDefault();
        setMove({ row: dragging, destination: stage });
        endDrag();
      },
    };
  }

  return <>
    {notice && <div role="status" className={m.notice}>
      <Icon name="check" size={16}/>{notice}
      <button aria-label="Dismiss update" onClick={() => setNotice("")}><Icon name="x" size={16}/></button>
    </div>}
    <div ref={board} className={s.board} onScroll={onScroll}
      role="region" aria-label="Hiring stages" tabIndex={0}
      style={{ gridAutoColumns: `calc((100% + var(--gap)) / ${size} - var(--gap))` }}>
      {columns.map(({ stage, rows }) => <section key={stage} className={s.lane} {...dropTarget(stage)}>
        <h2><i data-stage={stage} />{stages[stage]}<span>{rows.length}</span></h2>
        {!rows.length && <p className={s.vacant}>No candidates</p>}
        {(allJobs ? byRole(rows) : rows).map((row, index, shown) => {
          const newRole = allJobs && index > 0 && shown[index - 1].job_id !== row.job_id;
          const movable = boardMoves(row.status, row.stage).length > 0;
          const scored = scoreStatuses.includes(row.status) && row.screening_state === "done" && row.score !== null;
          return <div key={row.id} className={m.tile} data-new-role={newRole || undefined} data-scored={scored} draggable={movable} data-dragging={dragging?.id === row.id}
            onDragStart={event => {
              if (!movable) return event.preventDefault();
              event.dataTransfer.effectAllowed = "move";
              event.dataTransfer.setData("application/x-hiring-card", row.id);
              setDragging(row);
            }} onDragEnd={endDrag}>
            <Link draggable={false} prefetch={false} className={s.person} href={`/admin/candidates/${row.id}`}>
              <div className={s.inline}>
                <Avatar id={row.id}/>
                <div><strong>{row.full_name}</strong><Age row={row}/></div>
                {scored && <span className={s.badge} title="AI score">
                  <Icon name="spark" size={16}/><span className="sr-only">AI score </span><strong>{row.score}</strong>
                </span>}
                {row.cleared && <OfferBadge asked={row.asked}/>}
              </div>
              {allJobs && <span className={s.subtitle}>{row.title}</span>}
              {!scored && <Score row={row}/>}
              <InterviewRows interviews={row.interviews} candidate={{ id: row.id, name: row.full_name }}/>
            </Link>
            {movable && <button className={m.handle} aria-label={`Move ${row.full_name}`}
              onClick={() => setMove({ row })}>Move</button>}
          </div>;
        })}
      </section>)}
    </div>
    {dragging && <div className={m.targets}>
      <span>Move {dragging.full_name} to</span>
      {targets.map(({ stage }) => <div key={stage} {...dropTarget(stage)}>{stages[stage]}</div>)}
    </div>}
    {move && <MoveDialog {...move} onCancel={() => setMove(null)} onSaved={stage => {
      setNotice(`${move.row.full_name} moved to ${stages[stage]}.`);
      setMove(null);
      showStage(stage);
    }}/>}
  </>;
}

type Props = Omit<BoardData, "roles"> & { url: string };

export function CandidateBoard({ rows, filters, hasCandidates, url }: Props) {
  const [query, setQuery] = useState(filters.query);
  const [list, setList] = useState(filters.list);
  const [showFilters, setShowFilters] = useState(!!(filters.from || filters.to || filters.stage || filters.reversed));
  const board = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState({ start: 0, atStart: true, atEnd: false });
  const size = useSyncExternalStore(listen, columns, () => 4);
  const matches = rows.filter(row => row.full_name.toLowerCase().includes(query.trim().toLowerCase()));
  const buckets = stageKeys.map(stage => ({stage, rows: matches.filter(r => r.stage === stage)}));
  const filtered = !!(filters.stage || filters.from || filters.to);
  const visible = query.trim() || filtered ? buckets.filter(bucket => bucket.rows.length) : buckets;
  const last = Math.max(0, visible.length - size);
  const { start, atStart, atEnd } = position;

  const syncScroll = useCallback(() => {
    const el = board.current;
    if (!el) return;
    const range = el.scrollWidth - el.clientWidth;
    // Re-render only when the nearest stage or an arrow's enabled state changes.
    const left = el.scrollLeft;
    const atStart = left <= 0;
    const atEnd = left >= range;
    const start = range > 0 ? Math.round(Math.max(0, Math.min(1, left / range)) * last) : 0;
    setPosition(prev => prev.start === start && prev.atStart === atStart && prev.atEnd === atEnd
      ? prev : { start, atStart, atEnd });
  }, [last]);

  useEffect(() => {
    if (!board.current) return;
    const observer = new ResizeObserver(syncScroll);
    observer.observe(board.current);
    return () => observer.disconnect();
  }, [list, syncScroll]);

  function scrollToStage(index: number) {
    const el = board.current;
    if (!el || !last) return;
    el.scrollTo({ left: (el.scrollWidth - el.clientWidth) * Math.min(last, Math.max(0, index)) / last });
  }

  return <>
    <div className={s.tools}>
      <label className={s.search}><Icon name="search" size={16}/>
        <input type="search" aria-label="Search candidates" placeholder="Search candidates" maxLength={150} value={query}
          onChange={e => {
            setQuery(e.target.value);
            board.current?.scrollTo({ left: 0, behavior: "instant" });
          }} />
      </label>
      <button className={s.outline} onClick={() => setShowFilters(!showFilters)} aria-expanded={showFilters}>
        <Icon name="filter" size={16}/>Filters{filtered && " •"}
      </button>
      <div className={s.switcher}>
        <button aria-label="Board view" aria-pressed={!list} onClick={() => setList(false)}><Icon name="board" size={16}/></button>
        <button aria-label="List view" aria-pressed={list} onClick={() => setList(true)}><Icon name="list" size={16}/></button>
      </div>
      {!list && visible.length > size && <div className={s.pager}>
        <span aria-live="polite">Stages {start + 1}–{Math.min(start + size, visible.length)} of {visible.length}</span>
        <button aria-label="Previous stages" disabled={atStart} onClick={() => scrollToStage(start - size)}><Icon name="left"/></button>
        <button aria-label="Next stages" disabled={atEnd} onClick={() => scrollToStage(start + size)}><Icon name="right"/></button>
      </div>}
    </div>
    <form id="candidate-filters" method="get" action="/admin/candidates" hidden={!showFilters} className={s.filters}>
      {query && <input type="hidden" name="q" value={query}/>}
      {list && <input type="hidden" name="view" value="list"/>}
      {filters.role && <input type="hidden" name="role" value={filters.role}/>}
      <label>Stage<select name="stage" defaultValue={filters.stage ?? ""}>
        <option value="">All stages</option>
        {stageKeys.map(stage => <option key={stage} value={stage}>{stages[stage]}</option>)}
      </select></label>
      <label>Submitted from<input type="date" name="from" defaultValue={filters.from}/></label>
      <label>Through<input type="date" name="to" defaultValue={filters.to}/></label>
      <button className={s.blue}>Apply filters</button><a href={url}>Clear</a>
      <FilterZone zone={filters.zone} zoneLabel={filters.zoneLabel} hasDates={!!(filters.from || filters.to)}/>
    </form>
    {filters.reversed && <p role="alert" className={s.empty}>The start date was after the end date. Results include all dates.</p>}
    {!matches.length && <p className={s.empty}>{hasCandidates ? "Nothing matches these filters." : "No candidates yet."}</p>}
    {list ? matches.length > 0 && <table className={s.list}>
        <thead><tr><th>Name</th><th>Role</th><th>Submitted</th><th>Stage</th></tr></thead>
        <tbody>{matches.map(row => <tr key={row.id}>
          <td><Link href={`/admin/candidates/${row.id}`}>{row.full_name}</Link><Score row={row}/></td>
          <td>{row.title}</td><td><LocalTime at={row.submitted_at} dateOnly initialDate={row.initialDate}/></td>
          <td>{stages[row.stage]}<Age row={row}/></td>
        </tr>)}</tbody>
      </table> : <StageBoard columns={visible} size={size} board={board} onScroll={syncScroll}
        allJobs={!filters.role} showStage={stage => scrollToStage(visible.findIndex(bucket => bucket.stage === stage))}/>}
  </>;
}
