// Vite-only ambient declarations used by Phase 2 (import.meta.glob for
// character discovery, import.meta.env for the dev-only character panel).
// The project has no vite/client types in tsconfig; these declarations keep
// `tsc --noEmit` honest without pulling Vite types into the Node test path.
// At runtime under Vite these are provided by Vite itself.

interface ImportMeta {
  glob<T = unknown>(
    pattern: string,
    options?: { eager?: boolean; query?: string | Record<string, string>; import?: string },
  ): Record<string, T>;
  readonly env: { readonly DEV: boolean; readonly PROD: boolean };
}
