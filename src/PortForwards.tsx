import { invoke } from "@tauri-apps/api/core";
import { useState } from "react";

interface Forward {
  id: number;
  direction: "local" | "remote";
  listenPort: number;
  destinationHost: string;
  destinationPort: number;
}

const field =
  "mt-1 block min-h-11 w-full rounded border border-zinc-700 bg-zinc-950 px-3";
const action =
  "min-h-11 rounded border border-zinc-700 px-3 disabled:opacity-50";

function validPort(text: string, min: number) {
  return (
    /^\d{1,5}$/u.test(text) && Number(text) >= min && Number(text) <= 65535
  );
}

function endpoint(host: string, port: number) {
  return (host.includes(":") ? `[${host}]` : host) + ":" + port;
}

export function PortForwards({ sessionId }: { sessionId: number }) {
  const [rules, setRules] = useState<Forward[] | null>(null);
  const [direction, setDirection] = useState<Forward["direction"]>("local");
  const remote = direction === "remote";
  const [listen, setListen] = useState("");
  const [host, setHost] = useState("127.0.0.1");
  const [port, setPort] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const valid = validPort(listen, 1024) && validPort(port, 1) && !!host.trim();

  async function run(operation: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await operation();
    } catch (reason) {
      setError(
        typeof reason === "string"
          ? reason
          : "Could not update port forwarding. Check the SSH connection.",
      );
    } finally {
      setBusy(false);
    }
  }

  function refresh() {
    void run(async () => {
      setRules(null);
      setRules(await invoke<Forward[]>("session_forward_list", { sessionId }));
    });
  }

  function start() {
    if (!rules || !valid) return;
    void run(async () => {
      const request: Omit<Forward, "id"> = {
        direction,
        listenPort: Number(listen),
        destinationHost: host.trim(),
        destinationPort: Number(port),
      };
      const rule = await invoke<Forward>("session_forward_start", {
        sessionId,
        request,
      });
      setRules([...rules, rule]);
      setListen("");
    });
  }

  function stop(id: number) {
    if (!rules) return;
    void run(async () => {
      try {
        await invoke("session_forward_stop", { sessionId, id });
      } catch (reason) {
        // A remote stop can revoke the route even if the SSH server never
        // acknowledges cancellation. Ask Rust which listeners remain.
        setRules(
          await invoke<Forward[]>("session_forward_list", { sessionId }).catch(
            () => null,
          ),
        );
        throw reason;
      }
      setRules(rules.filter((rule) => rule.id !== id));
    });
  }

  return (
    <details
      className="border-t border-zinc-800 py-2 text-sm"
      onToggle={(event) => {
        if (event.currentTarget.open) refresh();
      }}
    >
      <summary className="py-3">Port forwarding</summary>
      <p className="text-zinc-400">
        Forwards stay active until stopped or this SSH session ends.
      </p>
      <fieldset disabled={busy} className="mt-2 grid min-w-0 gap-3">
        {rules?.map((rule) => (
          <div
            key={rule.id}
            className="flex items-center justify-between gap-2"
          >
            <span className="min-w-0 break-all">
              {rule.direction === "local" ? "This device" : "SSH server"} ·
              127.0.0.1:{rule.listenPort}
              <br />→ {endpoint(
                rule.destinationHost,
                rule.destinationPort,
              )} via {rule.direction === "local" ? "SSH" : "this device"}
            </span>
            <button
              type="button"
              className={action}
              aria-label={`Stop ${rule.direction === "local" ? "device" : "server"} port ${rule.listenPort}`}
              onClick={() => stop(rule.id)}
            >
              Stop
            </button>
          </div>
        ))}
        {rules && (
          <>
            <label>
              Forwarding direction
              <select
                className={field}
                value={direction}
                onChange={(event) => {
                  setDirection(
                    event.target.value === "remote" ? "remote" : "local",
                  );
                  setHost("127.0.0.1");
                  setListen("");
                  setPort("");
                  setError("");
                }}
              >
                <option value="local">Local · listen on this device</option>
                <option value="remote">Remote · listen on SSH server</option>
              </select>
            </label>
            <label>
              {remote ? "Server port" : "Device port"}
              <input
                className={field}
                inputMode="numeric"
                placeholder="1024–65535"
                value={listen}
                onChange={(e) => setListen(e.target.value)}
              />
            </label>
            <label>
              Destination host from {remote ? "this device" : "SSH server"}
              <input
                className={field}
                autoComplete="off"
                autoCapitalize="none"
                spellCheck={false}
                maxLength={253}
                value={host}
                onChange={(e) => setHost(e.target.value)}
              />
            </label>
            <label>
              Destination port
              <input
                className={field}
                inputMode="numeric"
                placeholder="1–65535"
                value={port}
                onChange={(e) => setPort(e.target.value)}
              />
            </label>
            {remote ? (
              <p className="text-amber-400">
                The SSH server can reach this destination through your device.
                We request 127.0.0.1, but server settings can expose the port
                more widely. Use only a trusted server and service.
              </p>
            ) : (
              <p className="text-zinc-400">
                Other apps on this device can use the listener at 127.0.0.1. The
                SSH server connects to the destination on demand.
              </p>
            )}
            <button
              type="button"
              className={action}
              disabled={!valid}
              onClick={start}
            >
              {remote ? "Start remote forwarding" : "Start forwarding"}
            </button>
          </>
        )}
        {error && (
          <button type="button" className={action} onClick={refresh}>
            Refresh forwards
          </button>
        )}
      </fieldset>
      <p role="status" className="mt-2">
        {busy ? "Updating forwards…" : error}
      </p>
    </details>
  );
}
