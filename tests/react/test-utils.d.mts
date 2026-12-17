export { render, fireEvent, screen, within, waitFor, act } from "@testing-library/react";
export function json(
  body: unknown,
  ok?: boolean,
): { ok: boolean; status: number; json(): Promise<unknown> };
export function loadReactModule(
  file: string,
  options?: Record<string, unknown>,
): {
  default: unknown;
  exposed: Record<string, unknown>;
  navigation: unknown[][];
  toasts: Array<{ tone?: string; description?: string }>;
  actions: Array<{ name: string; args: unknown[] }>;
  intervals: Array<{ callback(): void; delay: number; id: number }>;
  clearedIntervals: number[];
};
