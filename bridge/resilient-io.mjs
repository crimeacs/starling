import { mkdirSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';

const retryMs = 60_000;
const lastWarningAt = new Map();

export function failureDetail(error) {
  if (error?.killed === true || error?.name === 'TimeoutError') return 'timed out';
  if (error?.name === 'AbortError') return 'aborted';
  if (Number.isInteger(error?.code)) return `exit ${error.code}`;
  if (/^[A-Z][A-Z0-9_]{1,31}$/.test(error?.code || '')) return error.code;
  if (/^SIG[A-Z0-9]+$/.test(error?.signal || '')) return `signal ${error.signal}`;
  if (error instanceof SyntaxError) return 'invalid JSON';
  return 'operation failed';
}

export function warnOperation(operation, error) {
  const now = Date.now();
  if (now - (lastWarningAt.get(operation) ?? -Infinity) < retryMs) return;
  lastWarningAt.set(operation, now);
  // Do not log subprocess output, command arguments, or filesystem paths.
  console.warn(`[bridge] ${operation}: ${failureDetail(error)}`);
}

export function createFilePublisher(operation) {
  let retryAt = 0;
  function ready() {
    return Date.now() >= retryAt;
  }

  function publish(files, directories = []) {
    if (!ready()) return false;
    const staged = [];
    try {
      for (const directory of directories) mkdirSync(directory, { recursive: true });
      // Stage every file before replacing any of them. A partial write leaves every reader
      // on the prior complete files.
      for (const [file, data] of files) {
        const temporary = `${file}.${process.pid}.tmp`;
        staged.push([temporary, file]);
        writeFileSync(temporary, data);
      }
      for (const [temporary, file] of staged) renameSync(temporary, file);
    } catch (error) {
      for (const [temporary] of staged) {
        try { unlinkSync(temporary); } catch {}
      }
      if (error?.code !== 'ENOSPC') throw error;
      retryAt = Date.now() + retryMs;
      warnOperation(operation, error);
      return false;
    }
    return true;
  }

  return { ready, publish };
}
