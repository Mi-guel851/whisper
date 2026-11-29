import { kvGet, kvSet } from "../storage";
/** This gate protects every disk operation, including late async completions. */
let owner: string | null = null;
let requestedOwner: string | null = null;
let generation = 0;
const listeners = new Set<() => void>();
export const validOwner = (id: string | null | undefined): id is string =>
  typeof id === "string" &&
  /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id);
export function setLocalAccount(id: string | null) {
  requestedOwner = id;
  const next =
    validOwner(id) && kvGet(`local-revoked:${id}`) !== "1"
      ? id.toLowerCase()
      : null;
  if (next === owner) return;
  owner = next;
  generation++;
  for (const listener of listeners) listener();
}
export const localAccount = () => owner;
export const accountGeneration = () => generation;
export function assertLocalAccount(id: string, version = generation) {
  if (!validOwner(id) || id.toLowerCase() !== owner || version !== generation)
    throw new Error("Local account is no longer available.");
}
export function onLocalAccountChange(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function markLocalRevocation(id: string, revoked: boolean) {
  kvSet(`local-revoked:${id}`, revoked ? "1" : "0");
  if (revoked && owner === id) {
    owner = null;
    generation++;
    for (const listener of listeners) listener();
  } else if (!revoked && !owner && requestedOwner === id) setLocalAccount(id);
}
