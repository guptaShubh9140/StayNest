import { useSyncExternalStore } from "react";

const KEY = "staynest-shortlist-v1";
const EVENT = "staynest:shortlist";
const EMPTY = "[]";

function snapshot() {
  try {
    return localStorage.getItem(KEY) || EMPTY;
  } catch {
    return EMPTY;
  }
}

function parse(value) {
  try {
    const ids = JSON.parse(value);
    return Array.isArray(ids)
      ? [...new Set(ids.filter((id) => typeof id === "string" && /^[a-f0-9]{24}$/i.test(id)))]
      : [];
  } catch {
    return [];
  }
}

function subscribe(callback) {
  window.addEventListener("storage", callback);
  window.addEventListener(EVENT, callback);
  return () => {
    window.removeEventListener("storage", callback);
    window.removeEventListener(EVENT, callback);
  };
}

export function useShortlist() {
  return parse(useSyncExternalStore(subscribe, snapshot, () => EMPTY));
}

export function toggleShortlist(id) {
  const ids = parse(snapshot());
  const next = ids.includes(id) ? ids.filter((item) => item !== id) : [...ids, id];
  localStorage.setItem(KEY, JSON.stringify(next));
  window.dispatchEvent(new Event(EVENT));
}
