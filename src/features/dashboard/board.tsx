"use client";

import Link from "next/link";
import { useState, useSyncExternalStore, type DragEvent } from "react";
import type { BoardData } from "./candidates";
import { Avatar, Icon } from "./icons";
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

function Age({ days }: { days: number }) {
  return <small>{days} {days === 1 ? "day" : "days"} in stage</small>;
}

type BoardProps = {
  columns: { stage: Stage; rows: Row[] }[];
  size: number;
  allJobs: boolean;
  showStage: (stage: Stage) => void;
};

function StageBoard({ columns, size, allJobs, showStage }: BoardProps) {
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
    <div className={s.board} style={{ gridTemplateColumns: `repeat(${size}, minmax(0, 1fr))` }}>
      {columns.map(({ stage, rows }) => <section key={stage} className={s.lane} {...dropTarget(stage)}>
        <h2><i data-stage={stage} />{stages[stage]}<span>{rows.length}</span></h2>
        {!rows.length && <p className={s.vacant}>No candidates</p>}
        {rows.map(row => {
          const movable = boardMoves(row.status, row.stage).length > 0;
          return <div key={row.id} className={m.tile} draggable={movable} data-dragging={dragging?.id === row.id}
            onDragStart={event => {
              if (!movable) return event.preventDefault();
              event.dataTransfer.effectAllowed = "move";
              event.dataTransfer.setData("application/x-hiring-card", row.id);
              setDragging(row);
            }} onDragEnd={endDrag}>
            <Link draggable={false} prefetch={false} className={s.person} href={`/admin/candidates/${row.id}`}>
              <div className={s.inline}><Avatar id={row.id}/><div><strong>{row.full_name}</strong><Age days={row.days}/></div></div>
              {allJobs && <span className={s.subtitle}>{row.title}</span>}
              <Score row={row}/>
            </Link>
            {movable && <button className={m.handle} aria-label={`Move ${row.full_name}`}
              title="Drag or click to move" onClick={() => setMove({ row })}><Icon name="move" size={16}/></button>}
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
  const [focusStage, setFocusStage] = useState<Stage>("applied");
  const size = useSyncExternalStore(listen, columns, () => 4);
  const matches = rows.filter(row => row.full_name.toLowerCase().includes(query.trim().toLowerCase()));
  const buckets = stageKeys.map(stage => ({stage, rows: matches.filter(r => r.stage === stage)}));
  const filtered = !!(filters.stage || filters.from || filters.to || filters.status);
  const visible = query.trim() || filtered ? buckets.filter(bucket => bucket.rows.length) : buckets;
  const current = Math.max(0, Math.floor(visible.findIndex(bucket => bucket.stage === focusStage) / size));
  const start = current * size;

  return <>
    <div className={s.tools}>
      <label className={s.search}><Icon name="search" size={16}/>
        <input type="search" aria-label="Search candidates" placeholder="Search candidates" maxLength={150} value={query}
          onChange={e => { setQuery(e.target.value); setFocusStage("applied"); }} />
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
        <button aria-label="Previous stages" disabled={current === 0} onClick={() => setFocusStage(visible[start - size].stage)}><Icon name="left"/></button>
        <button aria-label="Next stages" disabled={start + size >= visible.length} onClick={() => setFocusStage(visible[start + size].stage)}><Icon name="right"/></button>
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
          <td>{stages[row.stage]}<Age days={row.days}/></td>
        </tr>)}</tbody>
      </table> : <StageBoard columns={visible.slice(start, start + size)} size={size}
        allJobs={!filters.role} showStage={setFocusStage}/>}
  </>;
}
