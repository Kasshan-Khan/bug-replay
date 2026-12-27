import { useEffect, useMemo, useRef, useState } from "react";
import { Player, type PlayerState } from "../../src/player/player";
import { formatTime, stepsOf } from "../../src/player/timeline";
import type { Report } from "../../src/shared/events";
import { api, ApiError, type ReportSummary } from "./api";

/** How much of the run-up to show when jumping to the error. */
const RUN_UP_MS = 3_000;

export function Replay({ report }: { report: ReportSummary }) {
  const [recording, setRecording] = useState<Report>();
  const [problem, setProblem] = useState<string>();
  const [state, setState] = useState<PlayerState>({ time: 0, duration: 0, playing: false });
  const [speed, setSpeed] = useState(1);
  const viewer = useRef<HTMLDivElement>(null);
  const player = useRef<Player>(undefined);

  useEffect(() => {
    let current = true;
    api<Report>(`/reports/${report.id}/recording`).then(
      (loaded) => current && setRecording(loaded),
      (error) => current && setProblem(error instanceof ApiError ? error.message : "The recording could not be loaded."),
    );
    return () => {
      current = false;
    };
  }, [report.id]);

  useEffect(() => {
    if (!recording) return;
    try {
      const created = new Player(viewer.current!, recording);
      player.current = created;
      created.onUpdate = setState;
      // Recording starts before the page has any content, so the very beginning is blank.
      created.seek(stepsOf(recording)[0]?.time ?? 0);
      return () => created.destroy();
    } catch (error) {
      console.error(error);
      viewer.current!.replaceChildren();
      setProblem("This recording is damaged and cannot be played.");
    }
  }, [recording]);

  useEffect(() => {
    if (player.current) player.current.speed = speed;
  }, [recording, speed]);

  const steps = useMemo(() => (recording ? stepsOf(recording) : []), [recording]);
  const currentStep = steps.findLastIndex((step) => step.time <= state.time);
  const errorTime = steps.find((step) => step.kind === "error")?.time ?? 0;

  const goTo = (time: number) => {
    player.current?.pause();
    player.current?.seek(time);
  };
  const playError = () => {
    player.current?.seek(errorTime - RUN_UP_MS);
    player.current?.play();
  };

  return (
    <div className="replay">
      <div className="viewer">
        <div className="screen" ref={viewer} />
        {(problem || !recording) && <p role="status">{problem ?? "Loading the recording…"}</p>}
      </div>
      <aside>
        <h2>Steps</h2>
        <ol className="steps">
          {steps.map((step, index) => (
            <li key={index}>
              <button
                className={step.kind}
                aria-current={index === currentStep ? "step" : undefined}
                onClick={() => goTo(step.time)}
              >
                <time>{formatTime(step.time)}</time>
                {step.text}
              </button>
            </li>
          ))}
        </ol>
        <h2>Stack trace</h2>
        <pre tabIndex={0}>{report.stack ?? "The browser did not provide one."}</pre>
        <h2>Page</h2>
        <p className="address">{report.url}</p>
      </aside>
      <footer>
        <button className="primary play" onClick={() => player.current?.toggle()} disabled={!state.duration}>
          {state.playing ? "Pause" : "Play"}
        </button>
        <span className="clock">
          {formatTime(state.time)} / {formatTime(state.duration)}
        </span>
        <div className="track">
          <div className="marks">
            {steps.map((step, index) => (
              <i
                key={index}
                className={step.kind}
                style={{ left: `${(step.time / Math.max(state.duration, 1)) * 100}%` }}
              />
            ))}
          </div>
          <input
            type="range"
            aria-label="Position in the recording"
            aria-valuetext={formatTime(state.time)}
            min={0}
            max={state.duration}
            step={10}
            value={state.time}
            onChange={(event) => goTo(Number(event.target.value))}
          />
        </div>
        <label>
          Speed
          <select value={speed} onChange={(event) => setSpeed(Number(event.target.value))}>
            {[0.5, 1, 2, 4].map((value) => (
              <option key={value} value={value}>
                {value}×
              </option>
            ))}
          </select>
        </label>
        <button onClick={playError} disabled={!state.duration}>
          Jump to error
        </button>
      </footer>
    </div>
  );
}
