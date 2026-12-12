export type LogSource =
  | { type: "file"; path: string }
  | { type: "journalctl"; unit: string }
  | { type: "docker"; container: string }
