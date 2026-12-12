// Western comics (fork): the Comics source's place among the built-ins, as a slot the comics module fills
// (lib/comics/source.ts) -- loadBuiltins reads it on every reload without importing the comics module, which reaches
// the database at load and must stay out of what every pure module importing the registry pulls in.
import type { SourceAdapter } from './types';

let slot: SourceAdapter | null = null;

/** The Comics source while Admin -> Comics is on with a metadata account, else null. */
export const comicsBuiltin = (): SourceAdapter | null => slot;
export function setComicsBuiltin(a: SourceAdapter | null): void { slot = a; }
