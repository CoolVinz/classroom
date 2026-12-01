import { Client, type Room } from "@colyseus/sdk";
import { useEffect, useRef, useState, type CSSProperties, type PointerEvent } from "react";
import { activityHeight, activityRaceFinishX, activityRaceStartX, activityWidth, choiceColors, choiceZones } from "../../gallery-server/src/live-activity-layout.mjs";
import { ApiError, api } from "./api";
import type { AvatarAppearance } from "./avatar-appearance";
import { AvatarSprite } from "./AvatarSprite";

type Player = AvatarAppearance & { x: number; y: number; selected: number; displayName: string; role: string };
type Box = { x: number; y: number };
type BoxClaim = { surprise?: string; entry?: boolean };
type ArenaState = { players: Map<string, Player>; boxes: Map<string, Box>; boxesReady: boolean; questionIndex: number; phase: string; gameKind: string; gameMode: string };
type ArenaChoice = { id: string; text: string; imageId: string | null };

function Avatar({ player, own }: { player: Player; own: boolean }) {
  return <AvatarSprite appearance={player} className={own ? "is-self" : ""}
    style={{ left: `${player.x / activityWidth * 100}%`, top: `${player.y / activityHeight * 100}%` }}
    label={player.displayName + (player.role === "teacher" ? " · ครู" : "")} />;
}

export function LiveActivityArena({ id, path, questionIndex, answering, teacher, choices, correctChoiceId, selected, walkPoll = false,
  gameKind = "", gameMode = "", gamePhase = "", gameResult = null, signalAt = null, deadline = null, serverOffset = 0, raceEligible = true,
  candidateDraw = false }: {
  id: string; path: string; questionIndex: number; answering: boolean; teacher: boolean; choices: ArenaChoice[];
  correctChoiceId?: string | null; selected: number | null; walkPoll?: boolean;
  gameKind?: string; gameMode?: string; gamePhase?: string; gameResult?: { result: BoxClaim & { falseStart?: boolean; finishMs?: number } } | null;
  signalAt?: string | null; deadline?: string | null; serverOffset?: number; raceEligible?: boolean; candidateDraw?: boolean;
}) {
  const connection = useRef<Room<ArenaState> | null>(null);
  const currentQuestion = useRef(questionIndex);
  currentQuestion.current = questionIndex;
  const [players, setPlayers] = useState<[string, Player][]>([]);
  const [ownId, setOwnId] = useState("");
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  const [roomIndex, setRoomIndex] = useState(-2);
  const axis = useRef({ x: 0, y: 0 });
  const touch = useRef<number | null>(null);
  const [thumb, setThumb] = useState({ x: 0, y: 0 });
  const [boxes, setBoxes] = useState<[string, Box][]>([]);
  const [boxesReady, setBoxesReady] = useState(false);
  const [boxWaitExpired, setBoxWaitExpired] = useState(false);
  const [boxClaim, setBoxClaim] = useState<BoxClaim | null>(null);
  const [gameNotice, setGameNotice] = useState("");
  const [gameClock, setGameClock] = useState(() => Date.now());
  const reactionAttempted = useRef(false);
  const [reactionSaved, setReactionSaved] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    let joined: Room<ArenaState> | null = null;
    let reconnect: ReturnType<typeof setTimeout> | undefined;
    setError(""); setPlayers([]); setOwnId(""); setRoomIndex(-2); setBoxes([]); setBoxesReady(false); setGameNotice(""); setReactionSaved(false); reactionAttempted.current = false;
    async function connect() {
      let admitted: Room<ArenaState> | null = null;
      try {
        const { ticket, url } = await api<{ ticket: string; url: string }>(path + "/ticket", { method: "POST", signal: controller.signal });
        admitted = await new Client(url).joinOrCreate<ArenaState>("live-activity", { activityId: id, ticket });
        if (controller.signal.aborted) { void admitted.leave(); return; }
        const room = admitted;
        joined = room;
        connection.current = room;
        setOwnId(room.sessionId); setError("");
        const read = (state: ArenaState) => {
          if (!state?.players || controller.signal.aborted) return;
          setRoomIndex(state.questionIndex);
          setPlayers(Array.from(state.players, ([key, player]) => [key, {
            ...((player as Player & { toJSON?: () => Player }).toJSON?.() ?? player),
          }]));
          setBoxes(state.boxes ? Array.from(state.boxes, ([key, box]) => [key, { ...((box as Box & { toJSON?: () => Box }).toJSON?.() ?? box) }]) : []);
          setBoxesReady(state.boxesReady === true);
        };
        read(room.state);
        room.onStateChange(read);
        room.onMessage("activity-error", (message: string) => {
          if (!controller.signal.aborted) { setError(message); reactionAttempted.current = false; setReactionSaved(false); }
        });
        room.onMessage("box-result", (result: BoxClaim) => {
          if (!controller.signal.aborted) setBoxClaim(result);
        });
        room.onMessage("race-result", (result: { finishMs?: number; falseStart?: boolean }) => {
          if (!controller.signal.aborted) setGameNotice(result.falseStart ? "ออกตัวก่อนสัญญาณ รอบนี้ไม่มีสิทธิ์ลุ้น"
            : `บันทึกเวลาเข้าเส้นชัย ${result.finishMs ?? 0} มิลลิวินาทีแล้ว`);
        });
        room.onMessage("reaction-result", (result: { falseStart?: boolean; unavailable?: boolean }) => {
          if (!controller.signal.aborted) {
            setReactionSaved(!result.unavailable);
            reactionAttempted.current = !result.unavailable;
            setGameNotice(result.unavailable ? "เข้ามาระหว่างการแข่งขัน ดูได้แต่เข้าร่วมรอบนี้ไม่ทัน"
              : result.falseStart ? "ออกตัวก่อนสัญญาณ รอบนี้ไม่มีสิทธิ์ลุ้น" : "บันทึกเวลาของคุณแล้ว");
          }
        });
        room.onLeave((code) => {
          if (controller.signal.aborted) return;
          connection.current = null;
          setOwnId(""); setPlayers([]); setRoomIndex(-2);
          if (code === 4403) return;
          setError("การเชื่อมต่อขาดหาย กำลังเชื่อมต่อใหม่…");
          reconnect = setTimeout(() => { void connect(); }, 1300);
        });
      } catch (reason) {
        if (controller.signal.aborted) return;
        const code = (reason as { code?: number })?.code;
        if (admitted) void admitted.leave();
        setError(code === 4009 ? "เปิดกิจกรรมในอีกแท็บอยู่ กรุณาปิดแท็บนั้นแล้วลองใหม่"
          : code === 4008 ? "ห้องกิจกรรมเต็มแล้ว"
          : reason instanceof ApiError ? reason.message : "เชื่อมต่อห้องกิจกรรมไม่ได้");
      }
    }
    void connect();
    return () => {
      controller.abort();
      clearTimeout(reconnect);
      connection.current = null;
      if (joined) void joined.leave();
    };
  }, [id, path, retry]);

  useEffect(() => {
    const keys = new Set<string>();
    const directions = ["w", "a", "s", "d", "arrowup", "arrowdown", "arrowleft", "arrowright"];
    const clear = () => { keys.clear(); axis.current = { x: 0, y: 0 }; touch.current = null; setThumb(axis.current); };
    const down = (event: KeyboardEvent) => {
      const key = event.key.toLowerCase();
      if (!(event.target instanceof HTMLElement) || event.target.closest("input,textarea,select,[contenteditable]")) return;
      if (key === " " && gameKind === "reaction-sprint" && gameMode !== "race" && !event.target.closest("button,a")) {
        event.preventDefault(); react(); return;
      }
      if (!directions.includes(key)) return;
      event.preventDefault();
      keys.add(key);
    };
    const up = (event: KeyboardEvent) => keys.delete(event.key.toLowerCase());
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    window.addEventListener("blur", clear);
    document.addEventListener("visibilitychange", clear);
    const timer = setInterval(() => {
      if (document.hidden) return;
      const room = connection.current;
      if (!room?.connection.isOpen || room.state.questionIndex !== currentQuestion.current) return;
      const dx = axis.current.x + Number(keys.has("d") || keys.has("arrowright")) - Number(keys.has("a") || keys.has("arrowleft"));
      const dy = axis.current.y + Number(keys.has("s") || keys.has("arrowdown")) - Number(keys.has("w") || keys.has("arrowup"));
      if (dx || dy) {
        const divisor = Math.max(1, Math.hypot(dx, dy));
        room.send("step", { questionIndex: currentQuestion.current, dx: dx / divisor, dy: dy / divisor });
      }
    }, 85);
    return () => {
      clearInterval(timer);
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up);
      window.removeEventListener("blur", clear);
      document.removeEventListener("visibilitychange", clear);
    };
  }, [gameKind, gameMode, raceEligible, teacher]);

  useEffect(() => {
    setBoxWaitExpired(false);
    if (gameKind !== "mystery-box" || gamePhase !== "discussion" || boxesReady) return;
    const timer = setTimeout(() => setBoxWaitExpired(true), 5000);
    return () => clearTimeout(timer);
  }, [gameKind, gamePhase, boxesReady, id, retry]);

  useEffect(() => {
    if (gameKind !== "reaction-sprint") return;
    const timer = setInterval(() => setGameClock(Date.now()), 100);
    return () => clearInterval(timer);
  }, [gameKind]);

  function updateStick(event: PointerEvent<HTMLDivElement>) {
    const box = event.currentTarget.getBoundingClientRect();
    const dx = (event.clientX - box.left - box.width / 2) / (box.width * 0.38);
    const dy = (event.clientY - box.top - box.height / 2) / (box.height * 0.38);
    const length = Math.max(1, Math.hypot(dx, dy));
    axis.current = { x: dx / length, y: dy / length };
    setThumb(axis.current);
  }

  function resetStick(event: PointerEvent<HTMLDivElement>) {
    if (touch.current !== event.pointerId) return;
    touch.current = null;
    axis.current = { x: 0, y: 0 };
    setThumb(axis.current);
  }

  function enter(choice: number | null) {
    const room = connection.current;
    if (room?.connection.isOpen && room.state.phase === "answering" && room.state.questionIndex === questionIndex) {
      setError("");
      room.send("area", { questionIndex, choice });
    }
  }

  function react() {
    const room = connection.current;
    if (!reactionAttempted.current && !teacher && raceEligible && room?.connection.isOpen && room.state.gameKind === "reaction-sprint"
      && room.state.gameMode !== "race" && room.state.phase === "answering") {
      reactionAttempted.current = true;
      setReactionSaved(true);
      setGameNotice("กำลังบันทึกผล…");
      room.send("reaction");
    }
  }

  function openBox(boxId: string) {
    const room = connection.current;
    if (!teacher && !savedBox && room?.connection.isOpen && room.state.gameKind === "mystery-box" && room.state.phase === "discussion") {
      setError("");
      room.send("open-box", { boxId });
    }
  }

  const own = roomIndex === questionIndex && answering ? players.find(([key]) => key === ownId)?.[1] : undefined;
  const currentPick = own ? own.selected < 0 ? null : own.selected : selected;
  const ownPlayer = players.find(([key]) => key === ownId)?.[1];
  const savedBox = gameResult?.result ?? boxClaim;
  const nearestBox = ownPlayer ? boxes.map(([id, box]) => ({ id, box, distance: Math.hypot(ownPlayer.x - box.x, ownPlayer.y - box.y) }))
    .filter((item) => item.distance <= 7).sort((a, b) => a.distance - b.distance)[0] : undefined;
  const untilGo = signalAt ? Date.parse(signalAt) - (gameClock + serverOffset) : null;
  const raceTimeLeft = deadline ? Math.max(0, Math.ceil((Date.parse(deadline) - gameClock - serverOffset) / 1000)) : null;
  const raceLive = gameKind === "reaction-sprint" && gamePhase === "answering";
  const activeRace = gameKind === "reaction-sprint" && gameMode === "race";
  const hasSprintSignal = gameKind === "reaction-sprint" && gameMode !== "race";
  return <section className="live-arena-panel" data-kind={gameKind} aria-label="ห้องกิจกรรมสองมิติ">
    <div className="live-arena-meta"><span aria-live="polite">{ownId ? `${players.length} คนในห้อง` : "กำลังเข้าห้องกิจกรรม…"}</span>
      <span className="live-keyboard">{activeRace ? "WASD / ลูกศร / จอยสติ๊ก · วิ่งไปทางขวา" : "WASD หรือปุ่มลูกศร"}</span></div>
    <div className={`live-arena${activeRace ? " is-race" : ""}${players.length > 18 ? " is-crowded" : ""}`}>
      {activeRace && <>
        <div className="live-race-line is-start" style={{ left: `${activityRaceStartX / activityWidth * 100}%` }}><span>เริ่ม</span></div>
        <div className="live-race-line is-finish" style={{ left: `${activityRaceFinishX / activityWidth * 100}%` }}><span>🏁 เส้นชัย</span></div>
      </>}
      {gameKind === "mystery-box" && boxes.map(([boxId, box]) => <button key={boxId} type="button" className="live-mystery-box"
        aria-label={candidateDraw ? "กล่องเข้าสุ่ม" : "กล่องเซอร์ไพรส์"} title={nearestBox?.id === boxId ? "แตะเพื่อเปิดกล่อง" : "เดินเข้าใกล้เพื่อเปิด"}
        style={{ left: `${box.x / activityWidth * 100}%`, top: `${box.y / activityHeight * 100}%` }}
        disabled={teacher || !ownId || Boolean(savedBox) || nearestBox?.id !== boxId} onClick={() => openBox(boxId)}>
        <i aria-hidden="true"/>
      </button>)}
      {choiceZones(choices.length).map((zone) => <div key={choices[zone.index].id} aria-hidden="true"
        className={`live-zone${correctChoiceId === choices[zone.index].id ? " is-correct" : ""}`}
        style={{ left: `${zone.x}%`, top: `${zone.y / activityHeight * 100}%`, width: `${zone.width}%`, height: `${zone.height / activityHeight * 100}%`,
          "--choice": choiceColors[zone.index] } as CSSProperties}>
        <b>{String.fromCharCode(65 + zone.index)}</b></div>)}
      {players.map(([key, player]) => <Avatar key={key} player={player} own={key === ownId} />)}
    </div>
    <div className="live-arena-controls">
      {ownId && <div className="live-joystick" role="group" aria-label="จอยสติ๊กสำหรับเดิน"
        onPointerDown={(event) => { if (touch.current !== null) return; event.preventDefault(); touch.current = event.pointerId; event.currentTarget.setPointerCapture(event.pointerId); updateStick(event); }}
        onPointerMove={(event) => { if (touch.current === event.pointerId) updateStick(event); }}
        onPointerUp={resetStick} onPointerCancel={resetStick} onLostPointerCapture={resetStick}>
        <i style={{ transform: `translate(${thumb.x * 22}px,${thumb.y * 22}px)` }}/></div>}
      {gameKind === "mystery-box" && gamePhase === "discussion" && !teacher && <div className="live-game-action">
        {savedBox ? <p role="status" className="live-box-reveal"><span aria-hidden="true">✦</span> {savedBox.entry
          ? "เข้าร่วมการสุ่มแล้ว · รอครูประกาศผล" : savedBox.surprise}</p>
          : nearestBox ? <button className="button button-primary" disabled={!ownId} onClick={() => openBox(nearestBox.id)}>
            {candidateDraw ? "เปิดกล่องเพื่อเข้าร่วม" : "เปิดกล่องเซอร์ไพรส์"}</button>
            : boxesReady && <p className="muted">เดินเข้าไปใกล้กล่องเพื่อเปิด · เปิดได้คนละหนึ่งกล่อง</p>}
      </div>}
      {gameKind === "mystery-box" && gamePhase === "discussion" && !boxesReady && <p className="notice" role="status">
        {boxWaitExpired ? <>ยังโหลดกล่องไม่ได้ <button type="button" className="text-button" onClick={() => setRetry((value) => value + 1)}>ลองเชื่อมต่ออีกครั้ง</button></>
          : "กำลังโหลดกล่องจากบริการกิจกรรม…"}
      </p>}
      {activeRace && <div className="live-game-action live-race-action" aria-live="polite">
        {gamePhase === "lobby" && <p>รอครูเริ่ม · เดินจากเส้นเริ่มไปยังเส้นชัย</p>}
        {raceLive && <>
          <strong className="live-sprint-signal">{untilGo !== null && untilGo > 0 ? `เตรียมตัว · ${Math.ceil(untilGo / 1000)}`
            : raceTimeLeft === 0 ? "หมดเวลา · กำลังโหลดผล" : "ไป! วิ่งไปที่เส้นชัย"}</strong>
          {untilGo !== null && untilGo <= 0 && raceTimeLeft !== null && <span className="live-race-timer" role="timer">เหลือ {raceTimeLeft} วินาที</span>}
          {!teacher && !raceEligible && <small>เข้ามาหลังเริ่มการแข่งขัน · ดูได้แต่ลงแข่งรอบนี้ไม่ทัน</small>}
          {!teacher && raceEligible && gameResult?.result.falseStart && <p role="status">ออกตัวก่อนสัญญาณ รอบนี้ไม่มีสิทธิ์ลุ้น</p>}
          {!teacher && raceEligible && typeof gameResult?.result.finishMs === "number" && <p role="status">เข้าเส้นชัยแล้ว · {gameResult.result.finishMs} มิลลิวินาที</p>}
          {gameNotice && !gameResult && <p role="status">{gameNotice}</p>}
        </>}
      </div>}
      {hasSprintSignal && <div className="live-game-action" aria-live="polite">
        {gamePhase === "lobby" && <p>รอครูเริ่มการแข่งขัน</p>}
        {raceLive && <>
          <strong className="live-sprint-signal">{untilGo !== null && untilGo > 0 ? `เตรียมตัว · ${Math.ceil(untilGo / 1000)}` : "ไป!"}</strong>
          {untilGo !== null && untilGo <= 0 && raceTimeLeft !== null && <small>เหลือ {raceTimeLeft} วินาที</small>}
          {!teacher && raceEligible && <button className="button button-primary" disabled={!ownId || Boolean(gameResult) || reactionSaved} onClick={react}>วิ่ง! (Space)</button>}
          {!raceEligible && !teacher ? <small>เข้ามาระหว่างการแข่งขัน ดูได้แต่เข้าร่วมรอบนี้ไม่ทัน</small>
            : <small>กดก่อนสัญญาณถือว่าออกตัวก่อน · เลือก {gamePhase === "answering" ? "คนแรกหรือคนสุดท้าย" : "ผู้ชนะ"}</small>}
        </>}
        {gameResult && <p role="status">{gameResult.result.falseStart ? "ออกตัวก่อนสัญญาณ รอบนี้ไม่มีสิทธิ์ลุ้น" : "บันทึกเวลาของคุณแล้ว"}</p>}
        {gameNotice && !gameResult && <p role="status">{gameNotice}</p>}
      </div>}
    </div>
    {choices.length > 0 && <div className="live-options">{choices.map((choice, index) => <button key={choice.id} type="button"
      disabled={teacher || !answering || !ownId || roomIndex !== questionIndex}
      aria-pressed={currentPick === index} onClick={() => enter(index)} className={correctChoiceId === choice.id ? "is-correct" : ""}
      style={{ "--choice": choiceColors[index] } as CSSProperties}>
      <b>{String.fromCharCode(65 + index)}</b>
      {choice.imageId && <img src={`/api${path}/images/${choice.imageId}`} alt={choice.text ? "" : `ภาพตัวเลือก ${index + 1}`}/>}
      {choice.text && <span>{choice.text}</span>}
      {correctChoiceId === choice.id && <span className="live-correct-label">✓ คำตอบที่ถูก</span>}
    </button>)}</div>}
    {!teacher && answering && <p className="muted" role="status">{currentPick === null ? "เดินหรือเลือกปุ่มเพื่อเข้าพื้นที่คำตอบ" : `อยู่ในพื้นที่ ${String.fromCharCode(65 + currentPick)} · เปลี่ยนได้จนกว่าจะล็อก`}</p>}
    {walkPoll && !teacher && answering && ownId && currentPick !== null && <button type="button" className="text-button" onClick={() => enter(null)}>ล้างโหวต</button>}
    {error && <p className="notice" role="alert">{error}{!ownId && <> <button className="text-button" onClick={() => setRetry((value) => value + 1)}>ลองเชื่อมต่ออีกครั้ง</button></>}</p>}
  </section>;
}
