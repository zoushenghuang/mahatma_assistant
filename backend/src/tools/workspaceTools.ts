import fs from 'node:fs/promises';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type { OpenAITool, ToolContext } from '../types';

const execFileAsync = promisify(execFile);
const MAX_FILE_BYTES = 512 * 1024;
const SKIP = new Set(['.git', 'node_modules', 'dist', 'build', '.next']);

export const workspaceTools: OpenAITool[] = [
  { type: 'function', function: { name: 'project_list_files', description: 'List files in the selected project directory. Use this to inspect project structure.', parameters: { type: 'object', properties: { path: { type: 'string', description: 'Relative directory path; empty means project root.' } }, required: [] } } },
  { type: 'function', function: { name: 'project_read_file', description: 'Read a UTF-8 text file from the selected project.', parameters: { type: 'object', properties: { path: { type: 'string', description: 'Relative file path.' } }, required: ['path'] } } },
  { type: 'function', function: { name: 'project_write_file', description: 'Create or replace a UTF-8 text file in the selected project. Use only when the task requires code changes.', parameters: { type: 'object', properties: { path: { type: 'string', description: 'Relative file path.' }, content: { type: 'string', description: 'Complete new file content.' } }, required: ['path', 'content'] } } },
  { type: 'function', function: { name: 'project_run_command', description: 'Run a project command such as npm test or npm run build with the selected project as working directory. Use when verification is useful.', parameters: { type: 'object', properties: { command: { type: 'string', description: 'Shell command to run.' } }, required: ['command'] } } },
];

function projectPath(ctx: ToolContext, relative: string): string {
  if (!ctx.workspaceRoot) throw new Error('Agent mode requires a selected project directory.');
  const root = path.resolve(ctx.workspaceRoot);
  const target = path.resolve(root, relative || '.');
  if (target !== root && !target.startsWith(`${root}${path.sep}`)) throw new Error('Path escapes the selected project directory.');
  return target;
}

async function assertInsideWorkspace(ctx: ToolContext, target: string, allowMissing = false): Promise<void> {
  const root = path.resolve(ctx.workspaceRoot!);
  let resolved: string;
  let cursor = target;
  for (;;) {
    try { resolved = await fs.realpath(cursor); break; }
    catch (error: any) {
      if (!allowMissing || error?.code !== 'ENOENT' || cursor === root || path.dirname(cursor) === cursor) throw error;
      cursor = path.dirname(cursor);
    }
  }
  if (resolved !== root && !resolved.startsWith(`${root}${path.sep}`)) throw new Error('Path escapes the selected project directory through a symlink.');
}

export const workspaceExecutors: Record<string, (args: any, ctx: ToolContext) => Promise<unknown>> = {
  project_list_files: async ({ path: relative = '' }, ctx) => {
    const dir = projectPath(ctx, String(relative));
    await assertInsideWorkspace(ctx, dir);
    const entries = await fs.readdir(dir, { withFileTypes: true });
    return entries.filter((entry) => !SKIP.has(entry.name)).map((entry) => ({ name: entry.name, type: entry.isDirectory() ? 'directory' : 'file' }));
  },
  project_read_file: async ({ path: relative }, ctx) => {
    const file = projectPath(ctx, String(relative ?? ''));
    await assertInsideWorkspace(ctx, file);
    const stat = await fs.stat(file);
    if (!stat.isFile() || stat.size > MAX_FILE_BYTES) throw new Error('File is not a regular text file or exceeds 512KB.');
    return await fs.readFile(file, 'utf8');
  },
  project_write_file: async ({ path: relative, content }, ctx) => {
    const file = projectPath(ctx, String(relative ?? ''));
    await assertInsideWorkspace(ctx, path.dirname(file), true);
    try { await assertInsideWorkspace(ctx, file); } catch (error: any) { if (error?.code !== 'ENOENT') throw error; }
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, String(content ?? ''), 'utf8');
    return { written: path.relative(ctx.workspaceRoot!, file) };
  },
  project_run_command: async ({ command }, ctx) => {
    if (!ctx.workspaceRoot) throw new Error('No project directory selected.');
    const result = await execFileAsync('/bin/bash', ['-lc', String(command)], { cwd: ctx.workspaceRoot, timeout: 120_000, maxBuffer: 2 * 1024 * 1024 });
    return { stdout: result.stdout.slice(-12000), stderr: result.stderr.slice(-12000), exitCode: 0 };
  },
};
