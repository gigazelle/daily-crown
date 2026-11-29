// Reads settings for the setup scripts from the environment, falling back to .dev.vars.
import { existsSync, readFileSync } from "node:fs";

function readDevVars(): Record<string, string> {
  if (!existsSync(".dev.vars")) return {};
  const out: Record<string, string> = {};
  for (const line of readFileSync(".dev.vars", "utf8").split(/\r?\n/)) {
    const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/.exec(line);
    if (m) out[m[1]!] = m[2]!.replace(/^(['"])(.*)\1$/, "$2");
  }
  return out;
}

const devVars = readDevVars();

/** A setting, or undefined when it's missing or still the placeholder. */
export function optionalSetting(name: string): string | undefined {
  const value = process.env[name] ?? devVars[name];
  return value && value !== "set-me" ? value : undefined;
}

export function requireSetting(name: string): string {
  const value = optionalSetting(name);
  if (!value) {
    console.error(`Missing ${name}. Set it in the environment or in .dev.vars (see .dev.vars.example).`);
    process.exit(1);
  }
  return value;
}
